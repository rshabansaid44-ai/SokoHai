#!/usr/bin/env node
/* [LEGACY DATA 2026-12-25] tools/test_legacy_feed_visibility.mjs
 *
 * Rekodi za zamani zilikuwa zinapotee kutoka kwenye feed kwa sababu ya
 * `orderBy("createdAt","desc")`: Firestore huittoa document isiyo na field ya
 * `orderBy` kabisa. Testi hii inathibitisha suluhisho la nyongeza:
 *
 *   A. uchambuzi wa muda (Firestore Timestamp, {seconds}, ISO, namba, tupu)
 *   B. utambuzi wa rekodi ya zamani
 *   C. upangaji usio na NaN — mpya kwanza, zamani mwisho, thabiti
 *   D. muungano bila duplicate
 *   E. MPANGO wa vichujio unalingana na SHERIA ZA ZAMANI kwenye matriksi kamili
 *   F. mipaka ya sweep (mara moja kwa kila tab kwa kila sesheni)
 *   G. wiring ndani ya 00-bootstrap.js (qLegacy bila orderBy, muungano, upangaji)
 *   H. guard ya kurudi nyuma: njia ya kudumu bado ina orderBy createdAt DESC
 *
 *   node tools/test_legacy_feed_visibility.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  timestampOf, hasUsableCreatedAt, isLegacyRecord, sortByCreatedSafe, recordKey,
  mergeLegacyRecords, feedFilterPlan, sweepNeeded, markSwept, sweepCacheKey,
  LEGACY_SWEEP_LIMIT, FEED_PAGE_LIMIT, shouldSweepMore, LEGACY_SWEEP_MAX_PAGES,
  deliverySectionGroup
} from '../shared/feed-query-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ============================ A. uchambuzi wa muda ======================= */

const T = (ms) => ({ toMillis: () => ms, seconds: Math.floor(ms / 1000) });
ok('muda: Firestore Timestamp hupimwa', timestampOf(T(1700000000000)) === 1700000000000);
ok('muda: {seconds} hupimwa', timestampOf({ seconds: 1700 }) === 1700000);
ok('muda: namba halisi hupimwa', timestampOf(1700000000000) === 1700000000000);
ok('muda: maandishi ya ISO hupimwa', timestampOf('2026-12-25T00:00:00.000Z') === Date.parse('2026-12-25T00:00:00.000Z'));
ok('muda: sifuri / tupu => 0', timestampOf(null) === 0 && timestampOf(undefined) === 0 && timestampOf('') === 0 && timestampOf(0) === 0);
ok('muda: maandishi yasiyo ya tarehe => 0 (si NaN)', timestampOf('si tarehe') === 0 && !isNaN(timestampOf('si tarehe')));
ok('muda: sifuri hasi => 0', timestampOf(-5) === 0);
ok('muda: toMillis inayoshindwa => 0', timestampOf({ toMillis() { throw new Error('boom'); } }) === 0);
ok('muda: Infinity => 0', timestampOf(Infinity) === 0);

/* ======================= B. utambuzi wa rekodi ya zamani ================== */

ok('zamani: rekodi bila createdAt ni ya zamani', isLegacyRecord({ id: 'a' }) === true);
ok('zamani: rekodi yenye createdAt si ya zamani', isLegacyRecord({ id: 'a', createdAt: T(1) }) === false);
ok('zamani: createdAt isiyo ya kusomwa ni ya zamani', isLegacyRecord({ id: 'a', createdAt: 'si tarehe' }) === true);
ok('zamani: null/undefined si rekodi (hazitumiwi)', isLegacyRecord(null) === false && isLegacyRecord(undefined) === false);
ok('zamani: hasUsableCreatedAt ni kinyume cha isLegacyRecord',
  hasUsableCreatedAt({ createdAt: T(5) }) === true && hasUsableCreatedAt({}) === false);

/* ========================= C. upangaji usio na NaN ======================= */

{
  const old = { id: 'zamani', title: 'Zamani' };
  const new1 = { id: 'mpya1', createdAt: T(2000) };
  const new2 = { id: 'mpya2', createdAt: T(1000) };
  const out = sortByCreatedSafe([old, new2, new1]);
  ok('panga: mpya kwanza', out[0].id === 'mpya1' && out[1].id === 'mpya2', out.map(x => x.id).join(','));
  ok('panga: rekodi ya zamani inakuja MWISHO (haipotei)', out[2].id === 'zamani', out.map(x => x.id).join(','));
  ok('panga: hakuna NaN kwenye mpangilio', out.every(x => x && x.id));
  ok('panga: orodha ya asili haibadiliki', [old, new2, new1].map(x => x.id).join(',') === 'zamani,mpya2,mpya1');
  ok('panga: thabiti kwa saa sawa', (() => {
    const a = { id: 'a', createdAt: T(5) }, b = { id: 'b', createdAt: T(5) }, c = { id: 'c', createdAt: T(5) };
    return sortByCreatedSafe([c, b, a]).map(x => x.id).join('') === 'cba';
  })());
  ok('panga: orodha tupu / si orodha => tupu',
    sortByCreatedSafe([]).length === 0 && sortByCreatedSafe(null).length === 0 && sortByCreatedSafe(undefined).length === 0);
  ok('panga: mchanganyiko wa aina za muda (Timestamp + ISO + {seconds})', (() => {
    const r = sortByCreatedSafe([
      { id: 'x', createdAt: T(3000) },
      { id: 'y', createdAt: { seconds: 2 } },
      { id: 'z', createdAt: '2026-12-25T00:00:00.000Z' },
      { id: 'w' }
    ]);
    return r[0].id === 'z' && r[r.length - 1].id === 'w';
  })(), '');
}

/* ========================== D. muungano bila duplicate =================== */

{
  const primary = [
    { id: 'p1', collectionName: 'products', createdAt: T(3000) },
    { id: 'p2', collectionName: 'products', createdAt: T(2000) }
  ];
  const legacy = [
    { id: 'p1', collectionName: 'products', createdAt: T(3000) },  // tayari ipo
    { id: 'L1', collectionName: 'products' },                       // ya zamani
    { id: 'L2', collectionName: 'services' }                        // ya zamani, collection nyingine
  ];
  const merged = mergeLegacyRecords(primary, legacy, { legacyOnly: true });
  ok('muungano: idadi sahihi (p1, p2, L1, L2)', merged.length === 4, String(merged.length));
  ok('muungano: hakuna duplicate ya p1', merged.filter(x => x.id === 'p1').length === 1);
  ok('muungano: rekodi ya zamani imeingia', merged.some(x => x.id === 'L1') && merged.some(x => x.id === 'L2'));
  ok('muungano: mpya kwanza, zamani mwisho', merged[0].id === 'p1' && merged[3].collectionName === 'services', merged.map(x => x.id).join(','));
  ok('muungano: legacyOnly:false hurudisha kila kitu', mergeLegacyRecords(primary, legacy, { legacyOnly: false }).length === 4);
  ok('muungano: kisasa kwenye sweep hakiingii ikiwa legacyOnly', (() => {
    const withNew = [{ id: 'N9', collectionName: 'products', createdAt: T(9000) }];
    return mergeLegacyRecords(primary, withNew, { legacyOnly: true }).length === 2;
  })());
  ok('muungano: orodha tupu / tupu hazijengi hitilafu',
    mergeLegacyRecords(null, null).length === 0 && mergeLegacyRecords([], []).length === 0);
  ok('muungano: recordKey hutenganisha collections',
    recordKey({ id: 'x', collectionName: 'products' }) !== recordKey({ id: 'x', collectionName: 'services' }));
  ok('muungano: recordKey hushughulikia docId/productId',
    recordKey({ docId: 'x', collection: 'services' }) === 'services/x' && recordKey({ productId: 'y', collectionName: 'products' }) === 'products/y');
}

/* ============ E. MPANGO unalingana na SHERIA ZA ZAMANI (matriksi) ======== */

/**
 * ORACLE: sheria za zamani zilichoandikwa kabla ya marekebisho, kwa mpangilio
 * ule ule wa kipaumbele. Imetolewa hapa kama uk okreepo wa kumpima mabadiliko.
 */
function legacyOracle(input) {
  const collection = input.collection;
  const currentActiveMode = input.activeMarketMode;
  const isModeFilter = (currentActiveMode && currentActiveMode !== 'all_modes' && collection === 'products');
  const isCategoryFilter = (!isModeFilter && input.activeCategory && input.activeCategory !== 'Zote' && input.activeCategory !== '');
  if (isModeFilter) return [{ field: 'saleMode', op: '==', value: currentActiveMode }];
  if (collection === 'drivers') {
    if (input.activeDeliverySection && input.activeDeliverySection !== 'all') {
      /* [TAB/SECTION ALIGNMENT 2026-12-28 + INDEX] Sheria MPYA iliyokusudiwa:
         sehemu ZOTE za usafiri huchujwa upande wa mteja (clientSection),
         kamwe si array-contains ya server. Sababu mbili, zote zimepimwa
         production (2026-12-28):
         (1) majina mengi yaliyohifadhiwa (Parcel/Parcels) hayawezi
             kuchanganywa na array-contains moja; chip ya zamani ilituma
             'Product' — thamani isiyopo kwenye DB hata kidogo;
         (2) index ya supportedServices+createdAt iko kwenye
             firestore.indexes.json lakini HAIJADEPLOYWA — query ya server
             ya sehemu yoyote (hata Cargo) inafeli failed-precondition,
             hivyo chip ya Cargo ilikuwa tupu siku zote. */
      return [];
    }
    return [];
  }
  if (isCategoryFilter) {
    const cv = (collection === 'products') ? (input.categoryValues || []) : [input.activeCategory];
    return cv.length > 1
      ? [{ field: 'category', op: 'in', value: cv }]
      : [{ field: 'category', op: '==', value: input.activeCategory }];
  }
  return [];
}

{
  const collections = ['products', 'services', 'drivers'];
  const categories = ['Zote', '', null, 'Simu', 'Nyumbani'];
  const modes = ['all_modes', 'mnada', 'auctions', 'bids', null];
  const sections = ['all', 'Passenger', 'Cargo', null];
  const valueSets = [null, [], ['Simu'], ['Simu', 'Telefoni']];
  let checked = 0, mismatched = 0;
  for (const c of collections) {
    for (const cat of categories) {
      for (const m of modes) {
        for (const s of sections) {
          for (const cv of valueSets) {
            const input = { collection: c, activeCategory: cat, activeMarketMode: m, activeDeliverySection: s, categoryValues: cv };
            const want = JSON.stringify(legacyOracle(input));
            const got = JSON.stringify(feedFilterPlan(input).wheres);
            checked++;
            if (want !== got) { mismatched++; if (mismatched <= 3) console.log('      MISMATCH ' + JSON.stringify(input) + '\n        want ' + want + '\n        got  ' + got); }
          }
        }
      }
    }
  }
  ok('mpango: unalingana na sheria za zamani kwenye matriksi yote (' + checked + ' jozi)', mismatched === 0, mismatched + ' tofauti');
  ok('mpango: matriksi ni kubwa ya kutosha', checked >= 1000, String(checked));

  const p = feedFilterPlan({ collection: 'products', activeMarketMode: 'mnada', activeCategory: 'Simu' });
  ok('mpango: njia ya kudumu bado ina orderBy', p.ordered === true);
  ok('mpango: njia ya zamani Haina orderBy (ndiyo inapata za zamani)', p.legacyOrdered === false);
  ok('mpango: ukurasa wa kudumu ni 20 (sawa na lilivyokuwa)', p.limit === FEED_PAGE_LIMIT && p.limit === 20);
  // [FORENSIC FIX 2026-12-28] Ukubwa wa ukurasa wa sweep umebadilika 20 -> 100
  // na kikomo cha kurasa 5 kimeondolewa (Infinity): sweep ni ya kina.
  // Hii ilikuwa sababu ya rekodi za zamani kupotea kwenye UI.
  ok('mpango: kiungo cha sweep ni kisichobadilika', p.legacyLimit === LEGACY_SWEEP_LIMIT && p.legacyLimit === 100);
  ok('mpango: saleMode ni ya BIDHAA pekee', (() => {
    const a = feedFilterPlan({ collection: 'services', activeMarketMode: 'mnada', activeCategory: 'Zote' });
    const b = feedFilterPlan({ collection: 'drivers', activeMarketMode: 'mnada', activeCategory: 'Zote' });
    return a.wheres.length === 0 && b.wheres.length === 0;
  })());
  ok('mpango: usafiri hutumia sehemu (clientSection), si category', (() => {
    const d = feedFilterPlan({ collection: 'drivers', activeDeliverySection: 'Cargo', activeCategory: 'Simu' });
    return d.wheres.length === 0 && !!d.clientSection && d.clientSection.group === 'cargo';
  })());
  ok('mpango: kategoria ya bidhaa inatumia `in` kwa lebo za zamani', (() => {
    const d = feedFilterPlan({ collection: 'products', activeCategory: 'Simu', categoryValues: ['Simu', 'Telefoni'] });
    return d.wheres[0].op === 'in' && JSON.stringify(d.wheres[0].value) === JSON.stringify(['Simu', 'Telefoni']);
  })());
  ok('mpango: kategoria moja inatumia `==` (index ndogo)', (() => {
    const d = feedFilterPlan({ collection: 'products', activeCategory: 'Simu', categoryValues: ['Simu'] });
    return d.wheres[0].op === '==' && d.wheres[0].value === 'Simu';
  })());
  ok('mpango: "Zote" na tupu hazitengenezi where', (() => {
    return feedFilterPlan({ collection: 'products', activeCategory: 'Zote' }).wheres.length === 0
      && feedFilterPlan({ collection: 'products', activeCategory: '' }).wheres.length === 0
      && feedFilterPlan({ collection: 'products' }).wheres.length === 0;
  })());
  ok('mpango: hakuna tafsiri ya vigezo => hakuna hitilafu', feedFilterPlan(null).collection === 'products');
  // [TAB/SECTION ALIGNMENT 2026-12-28] Majina halisi ya sehemu za usafiri:
  ok('mpango: Parcel haina where ya server (majina mengi DB) bali clientSection', (() => {
    const d = feedFilterPlan({ collection: 'drivers', activeDeliverySection: 'Parcel' });
    return d.wheres.length === 0 && !!d.clientSection && d.clientSection.group === 'parcel'
      && d.clientSection.values.indexOf('Parcels') !== -1 && d.clientSection.values.indexOf('Parcel') !== -1;
  })());
  ok('mpango: jina la zamani la chip "Product" linalingana na kundi la parcel', (() => {
    const d = feedFilterPlan({ collection: 'drivers', activeDeliverySection: 'Product' });
    return d.wheres.length === 0 && !!d.clientSection && d.clientSection.group === 'parcel';
  })());
  ok('mpango: Passenger ni clientSection (jina la kategoria "Usafiri wa Watu")', (() => {
    const d = feedFilterPlan({ collection: 'drivers', activeDeliverySection: 'Passenger' });
    return d.wheres.length === 0 && !!d.clientSection && d.clientSection.group === 'passenger'
      && d.clientSection.categoryValues.indexOf('Usafiri wa Watu') !== -1;
  })());
  ok('mpango: Cargo pia ni clientSection (index ya supportedServices haijadeploywa)', (() => {
    const d = feedFilterPlan({ collection: 'drivers', activeDeliverySection: 'Cargo' });
    return d.wheres.length === 0 && !!d.clientSection && d.clientSection.group === 'cargo'
      && d.clientSection.values.indexOf('Cargo') !== -1;
  })());
  ok('mpango: CAT-44 OTHER ni kichujio cha mteja (bidhaa bila category)', (() => {
    const d = feedFilterPlan({ collection: 'products', activeCategory: 'CAT-44', categoryValues: ['CAT-44', 'OTHER / HAIPO HAPA'] });
    return d.wheres.length === 0 && d.clientCategory === true;
  })());
  ok('mpango: kategoria ya kawaida HAIWAKI clientCategory', (() => {
    const d = feedFilterPlan({ collection: 'products', activeCategory: 'Simu', categoryValues: ['Simu', 'CAT-12'] });
    return d.clientCategory === false && d.wheres.length === 1;
  })());
}

/* ======================= F. mipaka ya sweep ============================= */

{
  const set = new Set();
  ok('sweep: funguo tupu haifanyi kitu', sweepNeeded('', set) === false && sweepNeeded(null, set) === false);
  ok('sweep: inahitajika kwanza', sweepNeeded('k1', set) === true);
  markSwept('k1', set);
  ok('sweep: haifanyiki tena kwa funguo ile ile', sweepNeeded('k1', set) === false);
  ok('sweep: funguo nyingine bado inahitajika', sweepNeeded('k2', set) === true);
  markSwept('k2', set);
  ok('sweep: hushughulikia pia kitu cha kawaida (fallback)',
    (() => { const o = Object.create(null); markSwept('k3', o); return sweepNeeded('k3', o) === false && sweepNeeded('k4', o) === true; })());
  ok('sweep: hushughulikia funguo zisizowekwa', sweepNeeded('k9', null) === true);
  ok('sweep: ufunguo wa kumbukumbu hutofautisha tab',
    sweepCacheKey('products', { category: 'Simu' }) !== sweepCacheKey('products', { category: 'Nyumbani' })
    && sweepCacheKey('products') !== sweepCacheKey('services'));
  ok('sweep: ufunguo wa kumbukumbu una default zilizo wazi',
    sweepCacheKey('products') === 'products|Zote|all_modes|all', sweepCacheKey('products'));
}

/* ========================== G. wiring katika app ======================== */

{
  const bs = read('js/app/00-bootstrap.js');
  ok('wiring: moduli ya feed-query imeingizwa',
    /from '\.\.\/\.\.\/shared\/feed-query-core\.mjs'/.test(bs));
  ok('wiring: skh.feedFilterPlan imeelezwa', /skh\.feedFilterPlan = fqFeedFilterPlan/.test(bs));
  ok('wiring: skh.mergeLegacyRecords imeelezwa', /skh.mergeLegacyRecords = fqMergeLegacy/.test(bs));
  ok('wiring: skh.sortByCreatedSafe imeelezwa', /skh.sortByCreatedSafe = fqSortByCreated/.test(bs));
  ok('wiring: skh.isLegacyRecord imeelezwa', /skh.isLegacyRecord = fqIsLegacy/.test(bs));
  ok('wiring: kumbukumbu ya sweep imeanzishwa', /skh\._legacySwept = /.test(bs));

  ok('wiring: qLegacy imetengenezwa', /qLegacy = _buildQuery\(false,/.test(bs));
  ok('wiring: qLegacy HAIweki orderBy (ndiyo msingi wa suluhisho)',
    /const _buildQuery = \(ordered, limit\) => \{[\s\S]{0,400}?if \(ordered\) parts\.push\(skh\.orderBy\('createdAt', 'desc'\)\);/.test(bs));
  ok('wiring: qNormal bado ina orderBy', /qNormal = _buildQuery\(true, null\)/.test(bs));
  ok('wiring: vichujio hutoka kwenye mpango (si maandishi ya mikono tena)',
    /\(_plan\.wheres \|\| \[\]\)\.forEach\(w => parts\.push\(skh\.where\(w\.field, w\.op, w\.value\)\)\)/.test(bs));

  ok('wiring: paint huunganisha rekodi za zamani',
    /if \(state\.legacy\.length && typeof skh\.mergeLegacyRecords === 'function'\)/.test(bs));
  ok('wiring: state ina nafasi ya legacy', /legacy: \[\] \};/.test(bs));
  ok('wiring: paint hutumia upangaji usio na NaN',
    /typeof skh\.sortByCreatedSafe === 'function'\) \? skh\.sortByCreatedSafe\(rows\)/.test(bs));
  // [FORENSIC FIX 2026-12-28] Sweep inarudia matokeo kutoka kumbukumbu ya
  // sesheni (legacyRowsByKey) wakati tayari imeshasafiriwa, badala ya
  // kurudi bila chochote. Kila tab bado husafiriwa mara moja kwa sesheni.
  ok('wiring: sweep ni ya mara moja kwa kila tab', /function legacySweep\(\) \{[\s\S]{0,8000}?\}\)\(\);/.test(bs) && /sweepNeeded\(sweepKey, skh\._legacySwept\)/.test(bs) && /_legacyRowsByKey/.test(bs));
  ok('wiring: sweep huchuja kuwa rekodi za zamani tu', /if \(!skh\.isLegacyRecord\(d\)\) return;/.test(bs));
  ok('wiring: sweep hutekeleza lango la kuonekana',
    /if \(typeof skh\.listingVisible === 'function' && !skh\.listingVisible\(d\)\) return;/.test(bs));
  ok('wiring: kosa la sweep halivunji feed', /catch\(\(\) => \{ \/\* sweep ni nyongeza/.test(bs));

  ok('wiring: Home (all) pia ina safu ya zamani',
    /const _sweepKey = skh\.sweepCacheKey\('all'\)/.test(bs));
  ok('wiring: Home hutumia upangaji usio na NaN',
    /typeof skh\.sortByCreatedSafe === 'function'\) \? skh\.sortByCreatedSafe\(combinedData\)/.test(bs));
}

/* ================== H. guard ya kurudi nyuma ya pagination ============== */

{
  const bs = read('js/app/00-bootstrap.js');
  ok('guard: ukurasa wa kwanza bado una limit(20)',
    /window\.unsubscribeFeed = skh\.onSnapshot\(skh\.query\(qNormal, skh\.limit\(20\)\)/.test(bs));
  ok('guard: kurasa zinazofuata bado hutumia cursor',
    /skh\.getDocs\(skh\.query\(qNormal, skh\.startAfter\(cursor\), skh\.limit\(20\)\)\)/.test(bs));
  ok('guard: hasMore bado inapimwa kwa 20', /state\.hasMore = docs\.length === 20/.test(bs));
  ok('guard: cursor bado hunasishwa kwa doc ya mwisho',
    /state\.cursor = docs\[docs\.length - 1\]/.test(bs));
  ok('guard: orderBy createdAt desc bado ipo kwenye njia ya kudumu',
    /if \(ordered\) parts\.push\(skh\.orderBy\('createdAt', 'desc'\)\)/.test(bs));
}

/* ============ N. LEGACY PAGINATION 2026-12-26 ============================= */

{
  const bsP = fs.readFileSync(path.join(ROOT, 'js/app/00-bootstrap.js'), 'utf8');
  // KABLA: sweep ilikuwa swali MOJA na limit(20) — kikomo halisi.
  // SASA: shouldSweepMore huamua kama ukurasa mwingine unahitajika.
  // [FORENSIC FIX 2026-12-28] Kikomo cha kurasa 5 kilikuwa kikomo HALISI cha
  // hati 100 -- rekodi ya zamani iliyo nje ya hizo haikuonekana kamwe.
  // SASA hakuna kikomo cha kurasa (Infinity): sweep inaisha tu ukurasa
  // unapokuwa mdogo kuliko ukubwa wa ukurasa.
  ok('pagination: kikomo cha kurasa kimeondolewa (sweep ya kina)',
    LEGACY_SWEEP_MAX_PAGES === Infinity, String(LEGACY_SWEEP_MAX_PAGES));

  ok('pagination: ukurasa wa kikomo kamili -> endelea',
    shouldSweepMore(20, 0, { limit: 20, maxPages: 5 }) === true);
  ok('pagination: ukurasa mdogo -> acha (hakuna zaidi)',
    shouldSweepMore(7, 0, { limit: 20, maxPages: 5 }) === false);
  ok('pagination: ukurasa tupu -> acha',
    shouldSweepMore(0, 0, { limit: 20, maxPages: 5 }) === false);
  ok('pagination: kikomo cha kurasa kimefikiwa -> acha',
    shouldSweepMore(20, 4, { limit: 20, maxPages: 5 }) === false);
  ok('pagination: bado kuna nafasi kabla ya kikomo -> endelea',
    shouldSweepMore(20, 3, { limit: 20, maxPages: 5 }) === true);
  // [FORENSIC FIX 2026-12-28] Default limit sasa ni 100 (LEGACY_SWEEP_LIMIT)
  // na default maxPages ni Infinity -- kwa hiyo page ya 20 (ukurasa mdogo)
  // inasimama, na ukurasa kamili wa 100 huendelea bila kikomo cha kurasa.
  ok('pagination: vigezo visivyotolewa hutumia vizio halisi vya kawaida',
    shouldSweepMore(20, 0) === false && shouldSweepMore(100, 99) === true);
  ok('pagination: idadi isiyo ya namba haisababishi hitilafu',
    shouldSweepMore('x', 'y', {}) === false);
  ok('pagination: kurasa zaidi ya kikomo hazisomwi',
    shouldSweepMore(20, 99, { limit: 20, maxPages: 5 }) === false);

  // U wiring: sweep lazima tumie startAfter na kurudisha.
  ok('wiring: sweep inatumia startAfter (pagination, si swali moja)',
    /skh\.startAfter\(after\)/.test(bsP));
  // [FORENSIC FIX 2026-12-28] Kati ya `next` na recursion sasa kuna
  // uonyeshaji wa kila ukurasa (state.legacy = rows.slice()) -- dirisha la
  // regex limepanuliwa kutoka 600 hadi 1500.
  ok('wiring: sweep inarudisha kwa kurasa kadhaa',
    /const next = \(\) => \{[\s\S]{0,1500}?next\(\);/.test(bsP));
  ok('wiring: sweep hutumia shouldSweepMore (kikomo cha kurasa)',
    /skh\.shouldSweepMore\(n, page, \{[\s\S]{0,200}?maxPages: skh\.LEGACY_SWEEP_MAX_PAGES/.test(bsP));
  ok('wiring: sweep huzuia kurudia (dedupe kwa collection/id)',
    /const k = collectionToFetch \+ '\/' \+ doc\.id;\s*\n\s*if \(seen\[k\]\) return;/.test(bsP));
  ok('wiring: kosa la sweep HALIVUNJI feed',
    /catch\(\(\) => \{ \/\* sweep ni nyongeza/.test(bsP));
}

console.log(`\nLEGACY FEED VISIBILITY: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
