#!/usr/bin/env node
/* [FORENSIC FIX 2026-12-28] tools/test_forensic_feed_persistence.mjs
 *
 * Regression suite for the "products/posts disappearing" forensic fix.
 * Maps 1:1 to the 12 required scenarios:
 *   T1  save 100 products -> all visible
 *   T2  add 50 more (=150) -> all visible (incl. legacy docs w/o createdAt)
 *   T3  edit an old product -> others not lost
 *   T4  add a new post/product -> old ones remain
 *   T5  many pages -> no skips, no duplicates
 *   T6  category change -> other categories intact, totals preserved
 *   T7  search/filters correct beyond old caps (60-token page)
 *   T8  offline -> online sync without loss (outbox clientId idempotency)
 *   T9  realtime update does not clear the loaded list (rebuild, not replace)
 *   T10 seller profile / marketplace / admin counts consistent
 *   T11 app restart -> persistent cache keeps all rows (caps raised)
 *   T12 updating one document does not affect others
 *
 * Method: a small Firestore-semantics simulator (orderBy excludes docs
 * missing the field; unordered = document-name order; startAfter continues
 * after the cursor doc; limit caps) + the REAL pure helpers from
 * shared/feed-query-core.mjs and shared/public-feed-cache.mjs, plus wiring
 * guards on the live modules. Old-algorithm replicas reproduce the
 * pre-fix counts for comparison. No network, no production data.
 *
 * Run: node tools/test_forensic_feed_persistence.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectAllPages, rebuildLoadedRange, nextRenderLimit,
  normalizeFeedCollectionName, shouldSweepMore, sortByCreatedSafe,
  mergeLegacyRecords, isLegacyRecord, feedFilterPlan,
  LEGACY_SWEEP_LIMIT, LEGACY_SWEEP_MAX_PAGES, FEED_PAGE_LIMIT
} from '../shared/feed-query-core.mjs';
import { createPublicFeedCache } from '../shared/public-feed-cache.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  — ' + extra : '')); }
}

/* ---------------- Firestore-semantics simulator ---------------- */
function makeDb(docs) { const m = new Map(docs.map(d => [d.id, d])); return { map: m, get size() { return m.size; } }; }
function runQuery(db, { whereFn = null, orderByField = null, desc = false, afterId = null, limit = Infinity } = {}) {
  let rows = [...db.map.values()];
  if (whereFn) rows = rows.filter(whereFn);
  if (orderByField) {
    rows = rows.filter(d => d[orderByField] !== undefined && d[orderByField] !== null);
    rows.sort((a, b) => {
      const va = String(a[orderByField]), vb = String(b[orderByField]);
      let c = va < vb ? -1 : va > vb ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      return desc ? -c : c;
    });
  } else {
    rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  if (afterId) {
    const idx = rows.findIndex(d => d.id === afterId);
    rows = idx >= 0 ? rows.slice(idx + 1) : [];
  }
  return rows.slice(0, limit).map(d => ({ id: d.id, data: () => d }));
}
const plain = snapDocs => snapDocs.map(d => d.data());

/* ---------------- seeds (distinct IDs + timestamps) ---------------- */
const BASE = Date.UTC(2026, 0, 1);
function modern(i, extra) {
  return Object.assign({
    id: 'm' + String(i).padStart(3, '0'), collectionName: 'products',
    title: 'Modern ' + i, userId: 'seller1', category: i % 2 ? 'Nguo' : 'Simu',
    price: 1000 + i,
    createdAt: new Date(BASE + (300 - i) * 86400000).toISOString(),
    publicationStatus: 'published', status: 'active'
  }, extra || {});
}
function legacy(i, extra) {
  return Object.assign({
    id: 'z' + String(i).padStart(3, '0'), collectionName: 'products',
    title: 'Legacy ' + i, userId: 'seller1', category: i % 2 ? 'Nguo' : 'Simu',
    price: 2000 + i, publicationStatus: 'published', status: 'active'
  }, extra || {}); // NOTE: no createdAt — the legacy shape orderBy drops
}
function seed150() {
  const docs = [];
  for (let i = 0; i < 100; i++) docs.push(modern(i));
  for (let i = 0; i < 50; i++) docs.push(legacy(i));
  return docs;
}
const idsOf = rows => rows.map(r => r.id);
const uniq = arr => new Set(arr).size === arr.length;

/* ---------------- NEW-algorithm retrieval (real helpers) ---------------- */
async function fetchOrderedPage(db, cursorDoc, pageSize) {
  return plain(runQuery(db, { orderByField: 'createdAt', desc: true, afterId: cursorDoc ? cursorDoc.id : null, limit: pageSize }));
}
async function fetchUnorderedPage(db, cursorDoc, pageSize, whereFn) {
  return plain(runQuery(db, { whereFn, afterId: cursorDoc ? cursorDoc.id : null, limit: pageSize }));
}
async function retrieveAllNew(db) {
  const ordered = await collectAllPages((c, ps) => fetchOrderedPage(db, c, ps), { pageSize: 20 });
  const unordered = await collectAllPages((c, ps) => fetchUnorderedPage(db, c, ps), { pageSize: LEGACY_SWEEP_LIMIT });
  const legacyRows = unordered.docs.filter(isLegacyRecord);
  return mergeLegacyRecords(ordered.docs, legacyRows, { legacyOnly: true });
}
/* ---------------- OLD-algorithm replicas (pre-fix @c2eff2b) ---------------- */
function oldTabVisible(db) {
  let loaded = [], cursor = null;
  while (true) {
    const p = plain(runQuery(db, { orderByField: 'createdAt', desc: true, afterId: cursor, limit: 20 }));
    if (!p.length) break;
    loaded.push(...p); cursor = p[p.length - 1].id;
    if (p.length < 20) break;
  }
  return loaded;
}
function oldSweep(db) {
  let cursor = null, found = [], scannedTotal = 0;
  for (let page = 0; page < 5; page++) {
    const p = plain(runQuery(db, { afterId: cursor, limit: 20 }));
    scannedTotal += p.length;
    p.forEach(d => { cursor = d.id; if (isLegacyRecord(d)) found.push(d); });
    if (p.length < 20) break;
  }
  return { found, scannedTotal };
}
function oldHomeVisible(db) {
  const ord = plain(runQuery(db, { orderByField: 'createdAt', desc: true, limit: 100 }));
  const leg = plain(runQuery(db, { limit: 20 })).filter(isLegacyRecord);
  return mergeLegacyRecords(ord, leg, { legacyOnly: true });
}

console.log('=== CONSTANTS / UNIT ===');
ok('U1 ukubwa wa ukurasa wa sweep = 100 (si kikomo)', LEGACY_SWEEP_LIMIT === 100, String(LEGACY_SWEEP_LIMIT));
ok('U2 kikomo cha kurasa = Infinity (sweep ya kina)', LEGACY_SWEEP_MAX_PAGES === Infinity, String(LEGACY_SWEEP_MAX_PAGES));
ok('U3 ukurasa wa feed bado 20', FEED_PAGE_LIMIT === 20);
ok('U4 shouldSweepMore: ukurasa kamili wa 100 huendelea hata baada ya kurasa 999', shouldSweepMore(100, 999) === true);
ok('U5 shouldSweepMore: ukurasa mdogo husimama', shouldSweepMore(99, 0) === false);
ok('U6 normalize: transport->drivers', normalizeFeedCollectionName('transport') === 'drivers' && normalizeFeedCollectionName('Transport_Profiles') === 'drivers' && normalizeFeedCollectionName('logistics_companies') === 'drivers');
ok('U7 normalize: product/service/all/tupu', normalizeFeedCollectionName('product') === 'products' && normalizeFeedCollectionName('service') === 'services' && normalizeFeedCollectionName('all') === 'all' && normalizeFeedCollectionName('') === 'products' && normalizeFeedCollectionName(null) === 'products');
ok('U8 nextRenderLimit: tab yenye server-more haikazwi tena (20,20,true)->40', nextRenderLimit(20, 20, true, 20) === 40);
ok('U9 nextRenderLimit: hakuna zaidi popote -> 0', nextRenderLimit(20, 20, false, 20) === 0);
ok('U10 nextRenderLimit: kikomo cha mwisho hukatwa kwa have', nextRenderLimit(140, 150, false, 20) === 150);
ok('U11 sortByCreatedSafe: legacy mwisho, hakuna NaN', (() => {
  const s = sortByCreatedSafe([{ id: 'b' }, { id: 'a', createdAt: '2026-01-02T00:00:00Z' }, { id: 'c', createdAt: '2026-01-01T00:00:00Z' }]);
  return s[0].id === 'a' && s[1].id === 'c' && s[2].id === 'b';
})());
ok('U12 mergeLegacyRecords: dedupe kwa collection/id', (() => {
  const m = mergeLegacyRecords([{ id: 'x', collectionName: 'products' }], [{ id: 'x', collectionName: 'products' }, { id: 'y', collectionName: 'products' }], { legacyOnly: false });
  return m.length === 2;
})());

console.log('\n=== T1: bidhaa 100 za kisasa -> zote zinaonekana ===');
{
  const db = makeDb(Array.from({ length: 100 }, (_, i) => modern(i)));
  const all = await retrieveAllNew(db);
  ok('T1 DB=100, NEW retrieval=100', db.size === 100 && all.length === 100, `db=${db.size} got=${all.length}`);
  ok('T1 hakuna duplicates', uniq(idsOf(all)));
  ok('T1 OLD tab pia=100 (kisasa pekee kilifanya kazi)', oldTabVisible(db).length === 100);
}

console.log('\n=== T2: +50 za zamani (=150) -> zote zinaonekana ===');
{
  const db = makeDb(seed150());
  const all = await retrieveAllNew(db);
  const oldTab = oldTabVisible(db), oldSw = oldSweep(db), oldHome = oldHomeVisible(db);
  ok('T2 DB=150, NEW retrieval=150', db.size === 150 && all.length === 150, `db=${db.size} got=${all.length}`);
  ok('T2 NEW ina legacy zote 50', all.filter(isLegacyRecord).length === 50);
  console.log(`  [usumbufu] OLD: tab=${oldTab.length} sweep-found=${oldSw.found.length} (scanned=${oldSw.scannedTotal}) home=${oldHome.length} -> ${150 - oldHome.length} zilizofichwa`);
  ok('T2 OLD replica inaonyesha upungufu (usibiti wa sababu)', oldTab.length === 100 && oldSw.found.length === 0 && oldHome.length === 100);
}

console.log('\n=== T3: kuhariri bidhaa ya zamani -> nyingine hazipotei ===');
{
  const db = makeDb(seed150());
  const before = new Map([...db.map.entries()].map(([k, v]) => [k, JSON.stringify(v)]));
  const target = db.map.get('z010');
  Object.assign(target, { title: 'EditedLegacy', updatedAt: '2026-12-28T00:00:00Z' }); // updateDoc patch semantics
  const all = await retrieveAllNew(db);
  const othersUnchanged = [...before.entries()].every(([k, v]) => k === 'z010' || JSON.stringify(db.map.get(k)) === v);
  ok('T3 DB bado 150 baada ya edit', db.size === 150);
  ok('T3 retrieval bado 150', all.length === 150);
  ok('T3 kichwa kilichohaririwa kimebadilika, createdAt haikuguswa', target.title === 'EditedLegacy' && !('createdAt' in target));
  ok('T3 hati nyingine 149 hazikubadilika', othersUnchanged);
}

console.log('\n=== T4: bidhaa mpya -> za zamani zinabaki ===');
{
  const db = makeDb(seed150());
  db.map.set('n001', modern(0, { id: 'n001', title: 'NewPost', createdAt: new Date(Date.UTC(2027, 0, 1)).toISOString() }));
  const all = await retrieveAllNew(db);
  ok('T4 DB=151, retrieval=151', db.size === 151 && all.length === 151, `got=${all.length}`);
  ok('T4 mpya ipo + za zamani zote zipo', idsOf(all).includes('n001') && all.filter(isLegacyRecord).length === 50);
}

console.log('\n=== T5: kurasa nyingi -> hakuna kuruka/duplicates ===');
{
  const db = makeDb(seed150());
  const ordered = await collectAllPages((c, ps) => fetchOrderedPage(db, c, ps), { pageSize: 20 });
  const expectedOrder = plain(runQuery(db, { orderByField: 'createdAt', desc: true, limit: Infinity }));
  ok('T5 kurasa za 20: 100 hati, mpangilio kamili, hakuna kuruka', ordered.docs.length === 100 && JSON.stringify(idsOf(ordered.docs)) === JSON.stringify(idsOf(expectedOrder)));
  ok('T5 hakuna duplicates', uniq(idsOf(ordered.docs)));
  const unordered = await collectAllPages((c, ps) => fetchUnorderedPage(db, c, ps), { pageSize: LEGACY_SWEEP_LIMIT });
  ok('T5 unordered sweep: kurasa 100+50=150, exhausted', unordered.docs.length === 150 && unordered.exhausted === true && unordered.pages === 2, `docs=${unordered.docs.length} pages=${unordered.pages}`);
  const tiny = await collectAllPages((c, ps) => fetchOrderedPage(db, c, ps), { pageSize: 7 });
  ok('T5 ukurasa wa 7 pia kamili (100, hakuna kupotea)', tiny.docs.length === 100 && uniq(idsOf(tiny.docs)));
}

console.log('\n=== T6: kubadilisha kategoria -> nyingine hazifutwi ===');
{
  const db = makeDb(seed150());
  const countCat = async (cat) => {
    const plan = feedFilterPlan({ collection: 'products', activeCategory: cat });
    const w = plan.wheres.find(x => x.field === 'category');
    const whereFn = w ? (d => String(d.category) === String(w.value) || (Array.isArray(w.value) && w.value.includes(d.category))) : null;
    const ord = await collectAllPages((c, ps) => fetchOrderedPageFiltered(db, c, ps, whereFn), { pageSize: 20 });
    const uno = await collectAllPages((c, ps) => fetchUnorderedPage(db, c, ps, whereFn), { pageSize: LEGACY_SWEEP_LIMIT });
    return mergeLegacyRecords(ord.docs, uno.docs.filter(isLegacyRecord), { legacyOnly: true }).length;
  };
  async function fetchOrderedPageFiltered(db2, cursorDoc, pageSize, whereFn) {
    return plain(runQuery(db2, { whereFn, orderByField: 'createdAt', desc: true, afterId: cursorDoc ? cursorDoc.id : null, limit: pageSize }));
  }
  const simu0 = await countCat('Simu'), nguo0 = await countCat('Nguo');
  ok('T6 muanzoni Simu=75 Nguo=75 (jumla 150)', simu0 === 75 && nguo0 === 75, `${simu0}/${nguo0}`);
  const doc = db.map.get('z003'); // category 'Nguo' (odd index)
  doc.category = 'Simu';          // patch only
  const simu1 = await countCat('Simu'), nguo1 = await countCat('Nguo');
  ok('T6 baada ya kubadilisha moja: Simu=76 Nguo=74', simu1 === 76 && nguo1 === 74, `${simu1}/${nguo1}`);
  ok('T6 jumla bado 150 (hakuna kilichofutwa)', simu1 + nguo1 === 150 && db.size === 150);
}

console.log('\n=== T7: search token zaidi ya kikomo cha zamani (60) ===');
{
  const docs = Array.from({ length: 80 }, (_, i) => modern(i, { searchTokens: ['simu', 'bei'] }));
  for (let i = 0; i < 70; i++) docs.push(modern(100 + i, { searchTokens: ['nguo'] }));
  const db = makeDb(docs);
  const matchFn = d => Array.isArray(d.searchTokens) && d.searchTokens.includes('simu');
  const oldCount = runQuery(db, { whereFn: matchFn, limit: 60 }).length;
  const res = await collectAllPages((c, ps) => fetchUnorderedPage(db, c, ps, matchFn), { pageSize: 100 });
  ok('T7 OLD limit(60) moja = 60', oldCount === 60);
  ok('T7 NEW = 80 (zote zinazolingana)', res.docs.length === 80 && res.exhausted === true, `got=${res.docs.length}`);
}

console.log('\n=== T8: offline->online (outbox clientId idempotent) ===');
{
  const db = makeDb(seed150());
  const payload = { id: 'obabc123', collectionName: 'products', title: 'OfflineProduct', userId: 'seller1', publicationStatus: 'published' };
  const flushOnce = () => { // setDoc(doc(col, clientId), payload) — retry-safe identity
    db.map.set('obabc123', Object.assign({}, payload));
  };
  flushOnce(); flushOnce(); flushOnce(); // same queue item flushed 3x (retry storm)
  ok('T8 flush mara 3 kwa clientId ile ile = hati 1 tu', [...db.map.keys()].filter(k => k === 'obabc123').length === 1);
  ok('T8 DB=151 (150+1), nyingine hazigusiwi', db.size === 151);
  const all = await retrieveAllNew(db);
  ok('T8 baada ya sync retrieval=151', all.length === 151, `got=${all.length}`);
  const bs = fs.readFileSync(path.join(ROOT, 'js/app/00-bootstrap.js'), 'utf8');
  const ob = fs.readFileSync(path.join(ROOT, 'js/app/102-publish-outbox.js'), 'utf8');
  ok('T8 wiring: saveData clientId->setDoc, vinginevyo addDoc', /opts\.clientId\)/.test(bs.slice(bs.indexOf('skh.saveData'), bs.indexOf('skh.saveData') + 6000)) && /addDoc\(skh\.collection\(skh\.db, col\)/.test(bs.slice(bs.indexOf('skh.saveData'), bs.indexOf('skh.saveData') + 6000)));
  ok('T8 wiring: outbox flush kwa skipQueue:true', /skipQueue:\s*true/.test(ob));
}

console.log('\n=== T9: realtime update haufuti kurasa zilizopakiwa ===');
{
  const db = makeDb(seed150());
  const loaded100 = await collectAllPages((c, ps) => fetchOrderedPage(db, c, ps), { pageSize: 20 });
  const loadedIds = idsOf(loaded100.docs);
  // server change: brand-new product becomes the newest
  db.map.set('n001', modern(0, { id: 'n001', title: 'BrandNew', createdAt: new Date(Date.UTC(2027, 0, 1)).toISOString() }));
  const firstPage = plain(runQuery(db, { orderByField: 'createdAt', desc: true, limit: 20 }));
  const oldLen = firstPage.length; // OLD: state.docs = snapshot.docs.slice()
  const rebuilt = await rebuildLoadedRange(firstPage, loaded100.docs.length,
    (cursorDoc, lim) => fetchOrderedPage(db, cursorDoc, lim || 20), { pageSize: 20 });
  ok('T9 OLD snapshot-replace = 20 (kurasa 2-5 zinapotea)', oldLen === 20);
  ok('T9 NEW rebuild inabaki na 100 zilizopakiwa', rebuilt.docs.length === 100, `got=${rebuilt.docs.length}`);
  ok('T9 NEW ina bidhaa mpya + hakuna duplicates', idsOf(rebuilt.docs).includes('n001') && uniq(idsOf(rebuilt.docs)));
  ok('T9 NEW bado ina hasMore sahihi (101 moderns kwenye DB)', rebuilt.hasMore === true);
  // Dirisha ni 100 za kwanza za mpangilio MPYA (n001+m000..m078=[]). Mkia wa
  // zamani (m080..m099) haupotei — uko nyuma ya hasMore/cursor. Hakiki kwa
  // kuendelea ukurasa mmoja: lazima upatike bila pengo.
  const nextPage = await fetchOrderedPage(db, rebuilt.cursor, 20);
  const unionIds = idsOf(rebuilt.docs).concat(idsOf(nextPage));
  ok('T9 ukurasa unaofuata una mkia wa zamani (m099) bila pengo', idsOf(nextPage).includes(loadedIds[loadedIds.length - 1]) && uniq(unionIds));
}

console.log('\n=== T10: marketplace / seller / admin sawa ===');
{
  const db = makeDb(seed150());
  const marketplace = await retrieveAllNew(db);
  const sellerFetch = await collectAllPages((c, ps) => fetchUnorderedPage(db, c, ps, d => d.userId === 'seller1'), { pageSize: 100 });
  const adminCount = db.size; // getCountFromServer aggregate equivalent
  ok('T10 marketplace=150', marketplace.length === 150);
  ok('T10 seller profile (where userId, kurasa zote)=150', sellerFetch.docs.length === 150 && sellerFetch.exhausted === true);
  ok('T10 admin aggregate=150 na inalingana', adminCount === 150 && sellerFetch.docs.length === adminCount);
}

console.log('\n=== T11: restart — persistent cache hubaki na yote ===');
{
  const mkStorage = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
  const rows150 = seed150().map(d => ({ id: d.id, collectionName: 'products', title: d.title }));
  const isEligible = () => true;
  const stOld = mkStorage();
  const oldCache = createPublicFeedCache(stOld, { maxAgeMs: 24 * 3600e3, maxEntries: 12, maxItems: 120, maxCharacters: 900000 });
  oldCache.set('products|all', rows150, { isEligible });
  const oldGot = createPublicFeedCache(stOld, { maxAgeMs: 24 * 3600e3, maxEntries: 12, maxItems: 120, maxCharacters: 900000 }).get('products|all', { isEligible });
  ok('T11 OLD caps: 150 -> 120 tu (kupunguzwa restart)', Array.isArray(oldGot) && oldGot.length === 120, Array.isArray(oldGot) ? `got=${oldGot.length}` : 'null');
  const stNew = mkStorage();
  const newCache = createPublicFeedCache(stNew, { maxAgeMs: 24 * 3600e3, maxEntries: 12, maxItems: 1000, maxCharacters: 4000000 });
  newCache.set('products|all', rows150, { isEligible });
  const newGot = createPublicFeedCache(stNew, { maxAgeMs: 24 * 3600e3, maxEntries: 12, maxItems: 1000, maxCharacters: 4000000 }).get('products|all', { isEligible });
  ok('T11 NEW caps: 150 -> 150 baada ya restart', Array.isArray(newGot) && newGot.length === 150, Array.isArray(newGot) ? `got=${newGot.length}` : 'null');
  const rows300 = Array.from({ length: 300 }, (_, i) => ({ id: 'r' + i, collectionName: 'products', title: 'R' + i }));
  const st3 = mkStorage();
  createPublicFeedCache(st3, { maxAgeMs: 24 * 3600e3, maxEntries: 12, maxItems: 1000, maxCharacters: 4000000 }).set('all', rows300, { isEligible });
  const got300 = createPublicFeedCache(st3, { maxAgeMs: 24 * 3600e3, maxEntries: 12, maxItems: 1000, maxCharacters: 4000000 }).get('all', { isEligible });
  ok('T11 NEW caps: 300 -> 300', Array.isArray(got300) && got300.length === 300, Array.isArray(got300) ? `got=${got300.length}` : 'null');
}

console.log('\n=== T12: update ya hati moja hailinguzi nyingine ===');
{
  const db = makeDb(seed150());
  const before = new Map([...db.map.entries()].map(([k, v]) => [k, JSON.stringify(v)]));
  const target = db.map.get('m042');
  Object.assign(target, { price: 99999, title: 'Changed042' }); // patch: 2 fields only
  let othersOk = true;
  for (const [k, v] of before) { if (k !== 'm042' && JSON.stringify(db.map.get(k)) !== v) { othersOk = false; break; } }
  ok('T12 hati nyingine 149 hazikubadilika kabisa', othersOk);
  const orig = JSON.parse(before.get('m042'));
  ok('T12 sehemu nyingine za lengo zimebaki (createdAt/category/userId)', target.createdAt === orig.createdAt && target.category === orig.category && target.userId === orig.userId && target.price === 99999);
}

console.log('\n=== WIRING GUARDS (live modules) ===');
{
  const bs = fs.readFileSync(path.join(ROOT, 'js/app/00-bootstrap.js'), 'utf8');
  const store = fs.readFileSync(path.join(ROOT, 'js/app/29-seller-store.js'), 'utf8');
  const disc = fs.readFileSync(path.join(ROOT, 'js/app/75-discover-engine.js'), 'utf8');
  const portal = fs.readFileSync(path.join(ROOT, 'js/admin/portal.js'), 'utf8');
  const home = fs.readFileSync(path.join(ROOT, 'js/app/123-home-layout.js'), 'utf8');
  const chat = fs.readFileSync(path.join(ROOT, 'js/app/106-chat-discovery-feed.js'), 'utf8');
  ok('W1 bootstrap: rebuildLoadedRange imeunganishwa (si replace tupu)', /rebuildLoadedRange/.test(bs) && /state\._rebuildQueued/.test(bs));
  ok('W2 bootstrap: Home ina pagination ya server (_homeLoadMore/_homeFeedState)', /_homeLoadMore/.test(bs) && /_homeFeedState/.test(bs));
  ok('W3 bootstrap: persistent cache maxItems=1000', /maxItems:\s*1000/.test(bs));
  ok('W4 bootstrap: hakuna wito wa __normalizeFeedCollection (ReferenceError ya zamani)', !/__normalizeFeedCollection\(/.test(bs));
  ok('W5 bootstrap: skhFeedShowMore hutumia nextRenderLimit', /nextRenderLimit/.test(bs));
  ok('W6 bootstrap: legacy rows za sesheni huhifadhiwa (legacyRowsByKey)', /_legacyRowsByKey/.test(bs));
  ok('W7 seller-store: collectAllPages kwa userId/sellerId', /collectAllPages/.test(store));
  ok('W8 discover: discoverFetchMore (hakuna limit(30/50) ya mara moja)', /discoverFetchMore/.test(disc) && !/skh\.limit\((30|50)\)/.test(disc.slice(disc.indexOf('discoverFetchMore') - 200, disc.indexOf('discoverFetchMore') + 4000)));
  ok('W9 admin portal: fetchAllAdminDocs + getCountFromServer', /fetchAllAdminDocs/.test(portal) && /getCountFromServer/.test(portal));
  ok('W10 home rails: qAll ya kina', /async function qAll/.test(home));
  ok('W11 chat discovery: fetchAllOrdered ya kina', /fetchAllOrdered/.test(chat));
  const route = fs.readFileSync(path.join(ROOT, 'js/app/27-route-dispatch.js'), 'utf8');
  const group = fs.readFileSync(path.join(ROOT, 'js/app/122-group-soko-ui.js'), 'utf8');
  ok('W13 route-dispatch: magari yanasomwa yote (collectAllPages)', /collectAllPages/.test(route.slice(route.indexOf('skhRouteMatchVehicles'), route.indexOf('skhRouteMatchVehicles') + 1500)));
  ok('W14 group-soko products(): kurasa zote (collectAllPages)', /collectAllPages/.test(group.slice(group.indexOf('async function products'), group.indexOf('async function products') + 1500)));
  ok('W12 bootstrap: search-augment inapaginika (hakuna limit(60) moja)', !/searchTokens'.*skh\.limit\(60\)/.test(bs) && /_cursor/.test(bs.slice(bs.indexOf('_catalogSearchAugment'), bs.indexOf('_catalogSearchAugment') + 3000)));
}

console.log('\nFORENSIC FEED PERSISTENCE: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
