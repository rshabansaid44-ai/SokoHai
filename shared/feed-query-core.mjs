/* ============================================================================
   SOKOHAI — FEED QUERY CORE  [LEGACY DATA VISIBILITY 2026-12-25]
   ----------------------------------------------------------------------------
   TATIZO LILILOTHIBITISHWA (si dhana):
     Kila query ya feed ilikuwa na `orderBy("createdAt","desc")`.
     Firestore HAirejeshi document isiyo na field ya `orderBy` kabisa —
     hivyo rekodi za zamani (zilizoandikwa kabla ya `createdAt` kuwa lazima)
     ziliachwa nje ya feed, dashboard na search, huku zikibaki kwenye DB.
     Hii ndiyo sababu ya "data ipo kwenye DB lakini haionekani".

     Mstahili `tsOf` ndani ya `js/app/00-bootstrap.js` ulikuwa unajua tatizo
     hili (oni ya "Firestore orderBy hairejeshi rekodi zisizo na createdAt")
     lakini hakuna njia ya kuzifikia.

   SULUHISHO (nyongeza, si mbadala):
     1. Njia ya kudumu HAIBADILIKI — bado `orderBy("createdAt","desc")`,
        bado inatumia index zilizopo, bado ina cursor ya pagination.
     2. Njia ya zamani ("legacy sweep") inaongezeka: query yenye `where`
        ZILE ZILE lakini BILA `orderBy`. Bila `orderBy`, Firestore haitoi
        index composite (inatumia single-field index ya kiotomatiki) na
        inairudisha KILA document — pamoja na zisizo na `createdAt`.
     3. Matokeo huchanganywa na kuchujwa kwa ID, kisha kupangwa na
        `sortByCreatedSafe` (rekodi za zamani ziko mwisho, bila NaN).

   KUKOSEMA UKWELI (mudzu):
     Sweep ni KIUNDA — `LEGACY_SWEEP_LIMIT` documents kwa kila tab kwa kila
     sesheni, si collection nzima. Inaonyesha sampuli ya rekodi za zamani
     bila kuharibu gharama ya reads. Kuorodha ZAKATI ZOTE kunahitaji
     mojawapo kati ya:
       (a) backfill ya `createdAt` kwenye production — ANDIKA kwenye DB,
           inahitaji idhini yako + backup; au
       (b) migration script ya mara moja.
     Hakuna yoyote imefanywa hapa.

   Moduli hii ni SAFI: hakuna Firebase, hakuna DOM, hakuna `Date.now()`
   kwenye mipango ya query — inaweza kupimwa kando.
   ============================================================================ */

/** Idadi ya juu ya documents za sweep moja kwa kila tab kwa kila sesheni. */
export const LEGACY_SWEEP_LIMIT = 20;

/**
 * [LEGACY PAGINATION 2026-12-26] Idadi ya JUJU ya kurasa zinazosomwa kwa sweep.
 *
 * KABLA: sweep ilipiga `getDocs(qLegacy)` MARA MOJA na `limit(20)`, bila
 * `startAfter` wala kurudisha. Hivyo `LEGACY_SWEEP_LIMIT` ilikuwa KIKOMO HALISI
 * kwa kila mkusanyiko — rekodi ya 21 na zaidi haikuonekana, hata kama ilikuwa
 * ipo kwenye Firestore. Hii ndiyo sababu ya "data iko kwenye mfumo lakini
 * haionekani kwenye feed" kwa matangazo ya zamani.
 *
 * SASA: sweep inasoma kurasa kadhaa kwa `startAfter(lastDoc)` hadi:
 *   - ukurasa mdogo kuliko kikomo (hakuna zaidi), au
 *   - kikomo cha kurasa kinafikiwa (usalama dhidi ya gharama za kusubiri).
 * Kikomo hiki ni ya KUKOMA — si ya kusoma kila kitu. Kuorodhesha KILA rekodi
 * bado kunahitaji backfill ya `createdAt` kwenye production.
 */
export const LEGACY_SWEEP_MAX_PAGES = 5;

/** Idadi ya documents kwenye ukurasa wa kudumu (sawa na iliyopo). */
export const FEED_PAGE_LIMIT = 20;

const ALL_MODES = 'all_modes';
const NO_CATEGORY = ['Zote', '', null, undefined];

/**
 * Mraba wa muda kutoka kwa thamani ya Firestore/ISO/number.
 * Sawa kabisa na `tsOf` ya `00-bootstrap.js` (0 = haipo / haiwezi kusomwa).
 * @param {*} v
 * @returns {number} milisekunde, au 0 kama haipo.
 */
export function timestampOf(v) {
  if (!v) return 0;
  if (typeof v === 'number' && isFinite(v)) return v > 0 ? v : 0;
  if (typeof v.toMillis === 'function') {
    try { const m = v.toMillis(); return isFinite(m) ? m : 0; } catch (e) { return 0; }
  }
  if (typeof v === 'object' && typeof v.seconds === 'number') {
    const m = v.seconds * 1000;
    return isFinite(m) ? m : 0;
  }
  const t = Date.parse(v);
  return isNaN(t) ? 0 : t;
}

/** @returns {boolean} true kama rekodi ina `createdAt` inayoweza kupangwa. */
export function hasUsableCreatedAt(item) {
  return timestampOf(item && item.createdAt) > 0;
}

/** @returns {boolean} true kama rekodi ni ya zamani (hakuna `createdAt` ya kutumika). */
export function isLegacyRecord(item) {
  return !!item && !hasUsableCreatedAt(item);
}

/**
 * Panga mpya kwanza. Rekodi za zamani (bila `createdAt`) zinakuja MWISHO,
 * lakini zinabaki kuonekana. Thabiti (stable) na bila NaN.
 * @param {Array} items
 * @returns {Array} mpango mpya — asili haibadiliki.
 */
export function sortByCreatedSafe(items) {
  const list = Array.isArray(items) ? items.slice() : [];
  // Nambari ya awali inahifadhi mpango wa mwisho kwa rekodi zenye saa sawa.
  const keyed = list.map((item, i) => ({ item, i, ts: timestampOf(item && item.createdAt) }));
  keyed.sort((a, b) => (b.ts - a.ts) || (a.i - b.i));
  return keyed.map(k => k.item);
}

/** Ufunguo wa kipekee: collection + id (hakuna duplicate). */
export function recordKey(item) {
  if (!item) return '';
  const id = item.id || item.docId || item.productId || '';
  return String(item.collectionName || item.collection || '') + '/' + String(id);
}

/**
 * Changanya matokeo ya kudumu na ya sweep.
 * - Rekodi za sweep zinazotajwa na kudumu HAZIRUDISHIWI (hakuna duplicate).
 * - Kama `legacyOnly` ni true, sweep huchujwa kuwa rekodi za zamani tu
 *   (kudumu tayari ina za kisasa, hivyo kurudia ni hasara ya UI).
 * @param {Array} primary matokeo ya query yenye `orderBy`.
 * @param {Array} sweep   matokeo ya query bila `orderBy`.
 * @param {{legacyOnly?: boolean}} [opts]
 * @returns {Array} orodha iliyopangwa, iliyo safi na duplicates.
 */
export function mergeLegacyRecords(primary, sweep, opts) {
  const o = opts || {};
  const base = Array.isArray(primary) ? primary.filter(Boolean) : [];
  const extra = Array.isArray(sweep) ? sweep.filter(Boolean) : [];
  const seen = Object.create(null);
  const out = [];
  const push = (item) => {
    const k = recordKey(item);
    if (k && k !== '/') { if (seen[k]) return; seen[k] = 1; }
    out.push(item);
  };
  base.forEach(push);
  extra.forEach((item) => {
    if (o.legacyOnly && !isLegacyRecord(item)) return;
    push(item);
  });
  return sortByCreatedSafe(out);
}

/**
 * Mpango wa vichujio vya feed — SAFI, unaweza kupimwa.
 * Unaiga SHERIA HALISI za `loadMainFeed` (mpangilio wa kipaumbele vivyo hivyo):
 *   1. mode ya bidhaa  -> where saleMode ==
 *   2. drivers + sehemu -> where supportedServices array-contains
 *   3. kategoria        -> where category == / in
 *   4. la sivyo         -> hakuna where
 * @param {{collection?:string, activeCategory?:string, categoryValues?:string[],
 *          activeDeliverySection?:string, activeMarketMode?:string}} input
 * @returns {{collection:string, wheres:Array, ordered:boolean, limit:number, legacyLimit:number}}
 */
export function feedFilterPlan(input) {
  const i = input || {};
  const collection = String(i.collection || 'products');
  const mode = i.activeMarketMode;
  const section = i.activeDeliverySection;
  const cat = i.activeCategory;
  // KUMBUKU: sheria ya awali ilisoma `categoryFilterValues(...).values` KWA
  // BIDHAA PEKEE; huduma/usafiri zilitumia `[activeCategory]` (sare moja => `==`).
  // Mpango unashika hiyo — usitoe `in` kwa collection isiyokuwa bidhaa.
  const catValues = (collection === 'products' && Array.isArray(i.categoryValues))
    ? i.categoryValues.filter(Boolean) : [];

  const isModeFilter = !!(mode && mode !== ALL_MODES && collection === 'products');
  // KUMBUKU: sheria ya zamani ilikuwa `else if (collectionToFetch === 'drivers')`
  // — yaani USAFIRI HAUPATIKANI kwa kategoria kamwe, hata kama `activeCategory`
  // imewekwa. Mpango huu unashika ile sheria ile (si "uboreshaji" wa fikra).
  const isDrivers = collection === 'drivers';
  const isCategoryFilter = !isModeFilter
    && !isDrivers
    && !!cat && NO_CATEGORY.indexOf(cat) === -1;
  const isSectionFilter = isDrivers && !!section && section !== 'all';

  const wheres = [];
  if (isModeFilter) wheres.push({ field: 'saleMode', op: '==', value: mode });
  else if (isSectionFilter) wheres.push({ field: 'supportedServices', op: 'array-contains', value: section });
  else if (isCategoryFilter) {
    if (catValues.length > 1) wheres.push({ field: 'category', op: 'in', value: catValues });
    else wheres.push({ field: 'category', op: '==', value: cat });
  }

  return {
    collection,
    wheres,
    // Njia ya kudumu: mpya kwanza, inatumia index zilizopo.
    ordered: true,
    limit: FEED_PAGE_LIMIT,
    // Njia ya zamani: `where` ZILE ZILE, BILA `orderBy` — ndiyo inapata
    // rekodi zisizo na `createdAt`. Bila `orderBy` hakuna index composite
    // inayohitajika (single-field index ya kiotomatiki inatosha).
    legacyOrdered: false,
    legacyLimit: LEGACY_SWEEP_LIMIT,
  };
}

/**
 * Je, sweep inahitajika? Inafanya kazi mara moja kwa kila funguo la tab
 * kwa kila sesheni — si kwa kila paint, ili gharama ya reads ibaki ndogo.
 * @param {string} cacheKey funguo la tab (mf. "products|Zote|all_modes").
 * @param {Set|Object} done  funguo zilizoshasafiriwa.
 * @returns {boolean}
 */
export function sweepNeeded(cacheKey, done) {
  const k = String(cacheKey || '');
  if (!k) return false;
  if (!done) return true;
  if (typeof done.has === 'function') return !done.has(k);
  return !done[k];
}

/** Sajili kuwa sweep ya funguo hii imeshafanyika. */
export function markSwept(cacheKey, done) {
  const k = String(cacheKey || '');
  if (!k) return done;
  if (done && typeof done.add === 'function') done.add(k);
  else if (done) done[k] = 1;
  return done;
}

/**
 * Je, sweep inapaswa kuendelea na ukurasa mwingine?
 *
 * @param {number} docsRead  idadi ya hati zilizopatikana kwenye ukurasa huu
 * @param {number} pageIndex 0-msingi
 * @param {{limit?:number, maxPages?:number}} [opts]
 * @returns {boolean}
 */
export function shouldSweepMore(docsRead, pageIndex, opts) {
  const o = opts || {};
  const limit = Number(o.limit) > 0 ? Math.floor(Number(o.limit)) : LEGACY_SWEEP_LIMIT;
  const maxPages = Number(o.maxPages) > 0 ? Math.floor(Number(o.maxPages)) : LEGACY_SWEEP_MAX_PAGES;
  const page = Number.isFinite(Number(pageIndex)) ? Math.floor(Number(pageIndex)) : 0;
  if (page + 1 >= maxPages) return false;   // kikomo cha kurasa kimefikiwa
  if (!(Number(docsRead) >= limit)) return false;  // ukurasa mdogo = hakuna zaidi
  return true;
}

/**
 * Ufunguo wa kumbukumbu kwa sweep (kila tab ≠ kumbukumbu yake).
 * @param {string} collection
 * @param {{category?:string, mode?:string, section?:string}} f
 */
export function sweepCacheKey(collection, f) {
  const x = f || {};
  return [collection || '', x.category || 'Zote', x.mode || 'all_modes', x.section || 'all'].join('|');
}

/* ---------------------------------------------------------------------------
   KIINGILIO CHA PEKEE CHA KICHUJIO   [FILTER PIPELINE 2026-12-25]

   Awali `filterProducts` ulikuwa umeandikwa lakini HAUKUTUMIWA na mtu yeyote
   (imekaguliwa kwa grep: hakuna mwita nje ya 00-bootstrap.js), huku kila uso
   ukikiwa na `.filter(...)` yake mwenyewe. Matokeo: search, kategoria,
   dashboard na marketplace yalikuwa yakiamua kwa vyovyake.

   Kumbuka: `productFilter` hupitishwa kutoka nje (si kuimportwa) ili
   kuepuka mzunguko wa kuingiza — `39-product-core.js` tayari inaingiza
   moduli hii.
   --------------------------------------------------------------------------- */

/**
 * Chagua orodha ambayo uso huu unaweza kuiona, kwa vichujio vilivyotolewa.
 * @param {Array} items
 * @param {object} [opts]
 * @param {boolean} [opts.structured] true = bidhaa hupitia kichujio cha kina
 * @param {{visible?:Function, productFilter?:Function}} [deps]
 * @returns {Array} orodha mpya (asili haibadiliki).
 */
export function catalogFilter(items, opts, deps) {
  const o = opts || {};
  const d = deps || {};
  const list = Array.isArray(items) ? items : [];
  const visible = typeof d.visible === 'function' ? d.visible : null;

  // Lango MOJA kwa kila kitu — bidhaa, huduma na usafiri.
  const gated = visible ? list.filter(x => visible(x)) : list.slice();
  if (!o.structured) return gated;

  const productFilter = typeof d.productFilter === 'function' ? d.productFilter : null;
  if (!productFilter) return gated;

  const isProduct = (x) => String((x && (x.collectionName || x.collection)) || 'products').toLowerCase() === 'products';
  const products = gated.filter(isProduct);
  const rest = gated.filter((x) => !isProduct(x));
  // Bidhaa pekee ndizo zina kanuni za kina (kategoria, brand, bei, hali).
  // Huduma na usafiri zinabaki kwenye lango la kuonekana — mpangilio wao
  // hautabadilishwa hapa.
  return productFilter(products, o).concat(rest);
}
