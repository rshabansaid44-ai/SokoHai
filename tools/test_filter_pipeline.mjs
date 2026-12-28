#!/usr/bin/env node
/* [FILTER PIPELINE 2026-12-25] tools/test_filter_pipeline.mjs
 *
 * `skh.filterProducts` ulikuwa umeandikwa lakini HAUKUTUMIWA na mtu yeyote
 * (grep: hakuna mwita nje ya 00-bootstrap.js), huku kila uso ukikiwa na
 * `.filter(...)` yake mwenyewe. Pia ulikuwa na hitilafu mbili halisi:
 *
 *   1. `Date.parse(createdAt)` HURUDISHA NaN kwa Firestore `Timestamp`
 *      (kitu cha kawaida kutoka Cloud Functions / rekodi za zamani).
 *      Kipimo cha sort klinarudisha NaN => mpangilio usio thabiti.
 *   2. Lilipitia `productEligible` TU, si `listingVisible`. Bidhaa yenye
 *      `publicationStatus:'removed'` ilipita (imepimwa: eligible=true,
 *      visible=false) — yaani pipeline ingetoa orodha tofauti na feed.
 *
 *   A. upangaji wa muda (Timestamp, {seconds}, ISO, zamani)
 *   B. lango la kuonekana (listingVisible + productEligible)
 *   C. vichujio vya muundo (kategoria, brand, bei, hali, nafasi)
 *   D. uthabiti na kutoku na side-effect
 *   E. catalogFilter — kiingilio kimoja cha kila uso
 *   F. wiring ndani ya app
 *   G. ulinganifu: pipeline na feed hukaa pamoja
 *
 *   node tools/test_filter_pipeline.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { filterProducts, productEligible } from '../js/app/39-product-core.js';
import { catalogFilter, timestampOf, sortByCreatedSafe } from '../shared/feed-query-core.mjs';
import { listingVisible } from '../shared/listing-visibility-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** Firestore Timestamp ya kufikiria — OBJEKTI, si maandishi. */
const TS = (ms) => ({
  seconds: Math.floor(ms / 1000),
  nanoseconds: 0,
  toMillis: () => ms,
  toDate: () => new Date(ms),
  toString: () => 'Timestamp(seconds=' + Math.floor(ms / 1000) + ', nanoseconds=0)'
});
const BASE = { title: 'Bidhaa', salesChannels: ['marketplace'], isOnline: true };
const P = (id, over) => Object.assign({ id, collectionName: 'products' }, BASE, over || {});

/* ======================= A. upangaji wa muda =========================== */

ok('muda: Date.parse(Timestamp) ni NaN (hii ndiyo hitilafu ya awali)',
  isNaN(Date.parse(TS(1700000000000))), String(Date.parse(TS(1700000000000))));
ok('muda: timestampOf(Timestamp) ni halisi',
  timestampOf(TS(1700000000000)) === 1700000000000);
ok('muda: timestampOf hushughulikia {seconds}, ISO na namba',
  timestampOf({ seconds: 1700 }) === 1700000 &&
  timestampOf('2026-12-25T00:00:00.000Z') === Date.parse('2026-12-25T00:00:00.000Z') &&
  timestampOf(1700000000000) === 1700000000000);

{
  const items = [
    P('zamani'),                                   // hakuna createdAt
    P('mpya', { createdAt: TS(1700000000000) }),   // Firestore Timestamp
    P('karibu', { createdAt: TS(1650000000000) }),
    P('la ISO', { createdAt: '2020-01-01T00:00:00.000Z' })
  ];
  const out = filterProducts(items, { sort: 'newest' });
  const order = out.map(x => x.id).join(',');
  ok('panga: Timestamp hutumika (si NaN) — mpya kwanza', order === 'mpya,karibu,la ISO,zamani', order);
  ok('panga: rekodi ya zamani HAIPOTEE, hupangwa mwisho', out[out.length - 1].id === 'zamani');
  ok('panga: hakuna rekodi iliyopotea', out.length === 4, String(out.length));
}

{
  // The relevance tie-break must not go NaN either.
  const items = [
    P('a', { title: 'Laptop Dell', createdAt: TS(1700000000000) }),
    P('b', { title: 'Laptop HP', createdAt: TS(1600000000000) }),
    P('c', { title: 'Simu', createdAt: TS(1500000000000) })
  ];
  const out = filterProducts(items, { query: 'laptop' });
  ok('panga: kivunja-sare cha alama hakutumii NaN',
    out.map(x => x.id).join(',') === 'a,b', out.map(x => x.id).join(','));
  ok('panga: rekodi isiyohusika hujitenga', !out.some(x => x.id === 'c'));
}

{
  // Determinism: the same input must always produce the same order.
  const items = [];
  for (let i = 0; i < 40; i++) items.push(P('p' + i, { title: 'Bidhaa ' + i, price: (i * 7) % 13, createdAt: TS(1700000000000 - i * 1000) }));
  const a = filterProducts(items, { sort: 'newest' }).map(x => x.id).join(',');
  const b = filterProducts(items, { sort: 'newest' }).map(x => x.id).join(',');
  ok('panga: ni ya kukaribiana (deterministic)', a === b);
  ok('panga: 40 rekodi zote zinapatikana', a.split(',').length === 40);
}

/* ==================== B. lango la kuonekana =========================== */

{
  const removed = P('r', { publicationStatus: 'removed' });
  ok('lango: productEligible INAKUBALI publicationStatus:removed (hii ndiyo mapungufu)',
    productEligible(removed) === true);
  ok('lango: listingVisible INAKATAA publicationStatus:removed',
    listingVisible(removed) === false);
  ok('lango: filterProducts SASA hukataa (pipeline ilinyweza feed)',
    !filterProducts([removed], {}).some(x => x.id === 'r'));

  const cases = [
    ['adminHidden', P('a', { adminHidden: true })],
    ['deletedAt', P('b', { deletedAt: '2026-01-01' })],
    ['suspendedAt', P('c', { suspendedAt: '2026-01-01' })],
    ['permanentlyDeleted', P('d', { permanentlyDeleted: true })],
    ['moderationStatus removed', P('e', { moderationStatus: 'removed' })],
    ['archived', P('f', { archived: true })],
    ['draft', P('g', { publicationStatus: 'draft' })],
    ['hidden availability', P('h', { availabilityStatus: 'hidden' })],
    ['offline', P('i', { isOnline: false })],
    ['pos-only channel', P('j', { salesChannels: ['pos'] })]
  ];
  for (const [name, item] of cases) {
    ok('lango: hukataa ' + name, filterProducts([item], {}).length === 0);
  }
  ok('lango: rekodi ya kawaida huruhusiwa', filterProducts([P('ok')], {}).length === 1);
  ok('lango: array si rekodi (hakingiiwi)', filterProducts([[], P('ok')], {}).length === 1);
  ok('lango: null/undefined havasababishi hitilafu', filterProducts([null, undefined, P('ok')], {}).length === 1);
}

/* ==================== C. vichujio vya muundo ========================== */

{
  const items = [
    P('p1', { title: 'iPhone 15', category: 'Simu', brand: 'Apple', price: 2000000, condition: 'new', location: 'Dar es Salaam', productType: 'physical' }),
    P('p2', { title: 'Galaxy S24', category: 'Simu', brand: 'Samsung', price: 1500000, condition: 'used', location: 'Arusha', productType: 'physical' }),
    P('p3', { title: 'Kabati', category: 'Furniture', brand: 'Local', price: 300000, condition: 'new', location: 'Dar es Salaam', productType: 'physical' }),
    P('p4', { title: 'Usajili', category: 'Digital', brand: 'Apple', price: 50000, condition: 'new', location: 'Online', productType: 'digital', availabilityStatus: 'out_of_stock' })
  ];
  ok('vichujio: kategoria', filterProducts(items, { category: 'Simu' }).map(x => x.id).join(',') === 'p1,p2');
  ok('vichujio: kategoria ni case-insensitive', filterProducts(items, { category: 'simu' }).length === 2);
  ok('vichujio: brand', filterProducts(items, { brand: 'Apple' }).map(x => x.id).join(',') === 'p1,p4');
  ok('vichujio: bei ya chini', filterProducts(items, { minPrice: 1000000 }).length === 2);
  ok('vichujio: bei ya juu', filterProducts(items, { maxPrice: 400000 }).length === 2);
  ok('vichujio: kipindi cha bei', filterProducts(items, { minPrice: 300000, maxPrice: 1500000 }).length === 2);
  ok('vichujio: hali', filterProducts(items, { condition: 'used' }).map(x => x.id).join(',') === 'p2');
  ok('vichujio: nafasi (sehemu ya maandishi)', filterProducts(items, { location: 'dar' }).length === 2);
  ok('vichujio: aina ya bidhaa', filterProducts(items, { productType: 'digital' }).map(x => x.id).join(',') === 'p4');
  ok('vichujio: upatikanaji', filterProducts(items, { availability: 'out_of_stock' }).map(x => x.id).join(',') === 'p4');
  ok('vichujio: mchanganyiko (kategoria + bei)', filterProducts(items, { category: 'Simu', minPrice: 1600000 }).map(x => x.id).join(',') === 'p1');
  ok('vichujio: hakuna matokeo => tupu', filterProducts(items, { category: 'Simu', minPrice: 9000000 }).length === 0);
  ok('vichujio: bei_asc', filterProducts(items, { sort: 'price_asc' }).map(x => x.id).join(',') === 'p4,p3,p2,p1');
  ok('vichujio: bei_desc', filterProducts(items, { sort: 'price_desc' }).map(x => x.id).join(',') === 'p1,p2,p3,p4');
  ok('vichujio: swali halina matokeo => tupu', filterProducts(items, { query: 'xyzzy' }).length === 0);
  ok('vichujio: swali la neno moja', filterProducts(items, { query: 'iphone' }).map(x => x.id).join(',') === 'p1');
}

/* ================= D. uthabiti na kutoku na side-effect =============== */

{
  const items = [P('a', { price: 5 }), P('b', { price: 1 }), P('c', { price: 9 })];
  const before = items.map(x => x.id).join(',');
  filterProducts(items, { sort: 'price_asc' });
  ok('uthabiti: orodha ya asili HAIBADILISHIKI', items.map(x => x.id).join(',') === before);
  const frozen = Object.freeze([P('x', { price: 1 })]);
  ok('uthabiti: inafanya kazi pia kwa orodha iliyofungwa', filterProducts(frozen, {}).length === 1);
  ok('uthabiti: vigezo visivyotarajiwa havasababishi hitilafu',
    filterProducts(null, {}).length === 0 && filterProducts(undefined, null).length === 0);
  ok('uthabiti: sortByCreatedSafe haibadilishi asili', (() => {
    const a = [{ id: 'x' }, { id: 'y', createdAt: '2020-01-01' }];
    sortByCreatedSafe(a);
    return a.map(z => z.id).join(',') === 'x,y';
  })());
}

/* ================= E. catalogFilter — kiingilio kimoja ================ */

{
  const pool = [
    P('p1', { category: 'Simu', price: 100 }),
    P('p2', { category: 'Furniture', price: 900 }),
    P('pr', { adminHidden: true }),
    { id: 's1', collectionName: 'services', title: 'Fundi', providerId: 'U' },
    { id: 's2', collectionName: 'services', title: 'Fundi', providerId: 'U', adminHidden: true },
    { id: 'd1', collectionName: 'drivers', title: 'Dereva', driverId: 'U' },
    { id: 'd2', collectionName: 'drivers', title: 'Dereva', driverId: 'U', suspendedAt: '2026-01-01' }
  ];
  const deps = { visible: listingVisible, productFilter: filterProducts };

  const gateOnly = catalogFilter(pool, {}, deps);
  ok('catalogFilter: lango pekee hurudisha bidhaa+huduma+usafiri zinazokubaliwa',
    gateOnly.map(x => x.id).join(',') === 'p1,p2,s1,d1', gateOnly.map(x => x.id).join(','));
  ok('catalogFilter: lango pekee HAICHUJI kwa kategoria (sawa na awali)',
    gateOnly.filter(x => x.collectionName === 'products').length === 2);

  const structured = catalogFilter(pool, { structured: true, category: 'Simu' }, deps);
  ok('catalogFilter: muundo huchuja bidhaa kwa kategoria',
    structured.some(x => x.id === 'p1') && !structured.some(x => x.id === 'p2'),
    structured.map(x => x.id).join(','));
  ok('catalogFilter: huduma/usafiri haziondolewi na kichujio cha bidhaa',
    structured.some(x => x.id === 's1') && structured.some(x => x.id === 'd1'),
    structured.map(x => x.id).join(','));
  ok('catalogFilter: rekodi zilizokataliwa HAZIRUDI hata kwa muundo',
    !['pr', 's2', 'd2'].some(id => structured.some(x => x.id === id)));

  const priced = catalogFilter(pool, { structured: true, maxPrice: 500 }, deps);
  ok('catalogFilter: bei ya juu inatumika kwa bidhaa',
    priced.some(x => x.id === 'p1') && !priced.some(x => x.id === 'p2'));

  ok('catalogFilter: bila deps ya kuona, hurudisha kila kitu',
    catalogFilter(pool, {}, {}).length === pool.length);
  ok('catalogFilter: bila productFilter, hurudisha lango pekee',
    catalogFilter(pool, { structured: true, category: 'Simu' }, { visible: listingVisible }).length === gateOnly.length);
  ok('catalogFilter: orodha tupu / tupu',
    catalogFilter(null, {}, deps).length === 0 && catalogFilter([], {}, deps).length === 0);
  ok('catalogFilter: haibadilishi orodha ya asili',
    pool.length === 7 && pool[0].id === 'p1');
}

/* ========================= F. wiring ndani ya app ===================== */

{
  const core = read('js/app/39-product-core.js');
  const bs = read('js/app/00-bootstrap.js');
  const search = read('js/23-smart-search.js');

  ok('wiring: filterProducts inaingiza timestampOf (si Date.parse)',
    /import \{ timestampOf, sortByCreatedSafe \} from '\.\.\/\.\.\/shared\/feed-query-core\.mjs';/.test(core));
  ok('wiring: filterProducts inaingiza listingVisible',
    /import \{ listingVisible as sharedListingVisible \} from '\.\.\/\.\.\/shared\/listing-visibility-core\.mjs';/.test(core));
  ok('wiring: HAKUNA Date.parse tena kwenye filterProducts',
    !/Date\.parse\([a-z]\.createdAt/.test(core));
  ok('wiring: filterProducts hutumia lango la kipekee',
    /sharedListingVisible\(p\)&&productEligible\(p\)/.test(core));
  ok('wiring: skh.catalogFilter imeelezwa', /skh\.catalogFilter = function catalogFilter/.test(bs));
  ok('wiring: catalogFilter hutumia moduli safi (si mantiki ya mikono)',
    /return fqCatalogFilter\(items, opts, \{/.test(bs));
  // [2026-12-25 FIX] Toleo la zamani lilitumia `{}` — ambalo linarudisha
  // `opts.structured` kuwa `false`, hivyo `filterProducts` haingiliwi na search
  // ilipitia `listingVisible` PEKEE. Sasa ni `{structured:true}` ili search
  // ifanye kazi sawa na feed/dashboard (njia moja, lango kamili).
  ok('wiring: search hutumia kiingilio kimoja',
    /skh\.catalogFilter\(searchPool\(\), \{ structured: true \}\)/.test(search));
  ok('wiring: search bado ina fallback ya zamani kama moduli haipo',
    /: searchPool\(\)\.filter\(function \(it\) \{/.test(search));
}

/* ============ G. ulinganifu: pipeline na feed hukaa pamoja ============ */

{
  const pool = [
    P('ok1'), P('ok2'),
    P('hid', { adminHidden: true }),
    P('rem', { publicationStatus: 'removed' }),
    { id: 's1', collectionName: 'services', providerId: 'U' },
    { id: 'd1', collectionName: 'drivers', driverId: 'U' },
    { id: 'd2', collectionName: 'drivers', driverId: 'U', adminHidden: true }
  ];
  // The feed's gate, applied independently.
  const feedIds = pool.filter(x => listingVisible(x)).map(x => x.id).sort().join(',');
  const pipelineIds = catalogFilter(pool, {}, { visible: listingVisible, productFilter: filterProducts })
    .map(x => x.id).sort().join(',');
  ok('ulinganifu: pipeline na feed hurudisha ID ZILE ZILE', feedIds === pipelineIds, feedIds + ' vs ' + pipelineIds);

  // Every product the pipeline keeps must pass the feed gate.
  const kept = catalogFilter(pool, { structured: true }, { visible: listingVisible, productFilter: filterProducts })
    .filter(x => x.collectionName === 'products');
  ok('ulinganifu: kila bidhaa inayobaki imepita lango la feed',
    kept.every(x => listingVisible(x)));
  ok('ulinganifu: hakuna rekodi iliyowekwa tena',
    kept.length === new Set(kept.map(x => x.id)).size);
}

console.log(`\nFILTER PIPELINE: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
