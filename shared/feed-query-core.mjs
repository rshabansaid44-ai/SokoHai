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

   KUKOSEMA UKWELI (mudzu) [imesasishwa 2026-12-28]:
     Sweep SASA ni ya kina kwa vichujio vilivyochaguliwa (exhaustive):
     kurasa za `LEGACY_SWEEP_LIMIT` kwa `startAfter` hadi collection
     inapoisha, mara moja kwa kila tab kwa kila sesheni. Hii inasoma kila
     document inayolingana na vichujio mara moja — gharama ya ziada
     dhidi ya uhakika kwamba hakuna rekodi ya zamani iliyofichwa.
     Chaguo la kudumu la baadaye (linahitaji idhini ya mmiliki + backup,
     halikufanywa hapa): backfill ya `createdAt` kwenye production
     ambayo itairejesha njia ya `orderBy` peke yake bila sweep.

   Moduli hii ni SAFI: hakuna Firebase, hakuna DOM, hakuna `Date.now()`
   kwenye mipango ya query — inaweza kupimwa kando.
   ============================================================================ */

/**
 * [FORENSIC FIX 2026-12-28] Ukubwa wa ukurasa wa sweep (SI kikomo cha jumla).
 * KABLA ya marekebisho haya sweep ilikuwa na kikomo HALISI: kurasa 5 × 20
 * = documents 100 za kwanza kwa mpangilio wa jina la hati zilichunguzwa,
 * na rekodi ya zamani iliyo nje ya hizo 100 haikuonekana kamwe — hata kama
 * ilikuwa kwenye Firestore. SASA sweep ni ya kina (exhaustive): inasoma
 * kurasa kwa `startAfter(lastDoc)` hadi ukurasa mdogo kuliko ukubwa wa
 * ukurasa (yaani collection imeisha kwa vichujio hivyo). Gharama: chujio
 * lililochaguliwa husomwa mara moja kwa kila tab kwa kila sesheni, na
 * matokeo huhifadhiwa kwenye kumbukumbu ya sesheni (`_legacyRowsByKey`
 * kwenye 00-bootstrap.js) ili kurudi kwenye tab kusirejee reads.
 * Backfill ya `createdAt` kwenye production (inahitaji idhini ya mmiliki)
 * itaifanya sweep hii hitajiki tena siku za usoni — si sehemu ya fix hii.
 */
export const LEGACY_SWEEP_LIMIT = 100;

/**
 * [FORENSIC FIX 2026-12-28] Kikomo cha kurasa za sweep: HAKUNA kikomo
 * (Infinity). KABLA: 5 — ndicho kilichokuwa kikomo halisi cha documents
 * 100 zilizochunguzwa. Thamoni huhifadhiwa kwa uoanifu wa nyuma
 * (`shouldSweepMore(..., { maxPages })` bado inafanya kazi), lakini
 * mipangilio ya sasa haitumi kikomo cha kurasa.
 */
export const LEGACY_SWEEP_MAX_PAGES = Infinity;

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
/**
 * [TAB/SECTION NAME ALIGNMENT 2026-12-28] Majina halisi ya sehemu za USAFIRI
 * yaliyohifadhiwa kwenye `supportedServices` ya madereva wa production
 * (census ya 2026-12-28): "Passenger", "Parcel", "Parcels", "Cargo".
 * Wakati chip ya zamani ya tab ya Usafiri ilituma 'Product' — thamani
 * isiyopo kwenye DB hata kidogo, hivyo chip hiyo ilikuwa tupu kila mara.
 * Fomu ya dereva sasa huandika Passenger | Parcel | Cargo; "Parcels"
 * (wingi) ni andiko la zamani lililopo kwenye madereva waliopo, na
 * "Usafiri wa Watu" ni jina la kategoria ya dereva mmoja aliyeandika
 * kategoria badala ya supportedServices.
 *
 * Firestore `array-contains` haiwezi kuchanganya Parcel+Parcels kwenye
 * query moja, kwa hiyo kundi lenye majina mengi (au lenye jina la
 * kategoria) huchujwa UPEDE WA MTEJA (clientSection kwenye mpango),
 * si kwa `where` ya server. Cargo (jina moja, lililopo) hubaki server-side.
 */
export const DELIVERY_SECTION_GROUPS = Object.freeze({
  passenger: Object.freeze({
    values: Object.freeze(['Passenger']),
    categoryValues: Object.freeze(['Usafiri wa Watu'])
  }),
  parcel: Object.freeze({
    values: Object.freeze(['Parcel', 'Parcels', 'Product']),
    categoryValues: Object.freeze([])
  }),
  cargo: Object.freeze({
    values: Object.freeze(['Cargo']),
    categoryValues: Object.freeze([])
  }),
  emergency: Object.freeze({
    values: Object.freeze(['Emergency', 'Express']),
    categoryValues: Object.freeze([])
  })
});

const normSectionName = (v) => String(v == null ? '' : v).trim().toLowerCase();

/**
 * Kundi la sehemu ya usafiri kwa jina lolote lililopo: jina la chip
 * ('Parcel'), jina la zamani ('Product'), andiko la DB ('Parcels'),
 * au jina la kategoria ('Usafiri wa Watu').
 * @returns {null|{key:string, values:string[], categoryValues:string[]}}
 */
export function deliverySectionGroup(section) {
  const s = normSectionName(section);
  if (!s || s === 'all') return null;
  for (const key of Object.keys(DELIVERY_SECTION_GROUPS)) {
    const g = DELIVERY_SECTION_GROUPS[key];
    if (s === key) return { key, values: g.values.slice(), categoryValues: g.categoryValues.slice() };
    if (g.values.some((v) => normSectionName(v) === s)) return { key, values: g.values.slice(), categoryValues: g.categoryValues.slice() };
    if (g.categoryValues.some((v) => normSectionName(v) === s)) return { key, values: g.values.slice(), categoryValues: g.categoryValues.slice() };
  }
  return null;
}

/**
 * Je, dereva huyu anaingia kwenye sehemu hii ya usafiri? Majina yote
 * yaliyohifadhiwa ya kundi hulingana (Parcel = Parcels = Product ya
 * zamani), na jina la kategoria la kundi nalo hulingana. Kwa sehemu
 * isiyojulikana: usawa kamili wa zamani kwenye supportedServices.
 */
export function itemMatchesDeliverySection(item, section) {
  if (!item || typeof item !== 'object') return false;
  const group = deliverySectionGroup(section);
  const ss = Array.isArray(item.supportedServices) ? item.supportedServices.map(normSectionName) : [];
  if (!group) return ss.indexOf(normSectionName(section)) !== -1;
  const vals = group.values.map(normSectionName);
  if (ss.some((v) => vals.indexOf(v) !== -1)) return true;
  const cat = normSectionName(item.category || '');
  return !!cat && group.categoryValues.map(normSectionName).indexOf(cat) !== -1;
}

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
  // [TAB/SECTION ALIGNMENT 2026-12-28] Vichujio ambavyo haviwezi kufanywa
  // server-side kwa sababu ya majina halisi yaliyohifadhiwa (tazama
  // DELIVERY_SECTION_GROUPS hapo juu) — loader hupakia kurasa bila `where`
  // hiyo na kuchuja upande wa mteja, ukiendeleza kurasa hadi idadi
  // iliyochujwa itoshe. Bila hizi, chip hizo zilikuwa tupu kila mara.
  let clientSection = null;
  let clientCategory = false;
  if (isModeFilter) wheres.push({ field: 'saleMode', op: '==', value: mode });
  else if (isSectionFilter) {
    /* [INDEX YA DRIVERS 2026-12-28] KABLA Cargo (jina moja) ilibaki
       server-side: array-contains + orderBy createdAt. Imethibitishwa
       kwenye production (getDocs moja kwa moja): index ya
       supportedServices+createdAt iko kwenye firestore.indexes.json
       lakini HAIJADEPLOYWA — query hiyo inarudisha failed-precondition
       kila mara, na chip ya Cargo ilikuwa tupu siku zote. SASA sehemu
       ZOTE za usafiri huchujwa upande wa mteja juu ya ukurasa wa kawaida
       (orderBy pekee — index ya msingi inatosha, hakuna composite
       inayohitajika); loader inaendeleza kurasa (auto-more) hadi idadi
       iliyochujwa itoshe renderLimit au server iishe. Ukusanyaji wa
       madereva ni mdogo (9), na hata ukikua, ukurasa wa kwanza wa
       mchanganyiko ni ule ule span unaopakiwa Zote. */
    const group = deliverySectionGroup(section);
    clientSection = {
      group: group ? group.key : normSectionName(section),
      section: section,
      values: group ? group.values : [section],
      categoryValues: group ? group.categoryValues : []
    };
  }
  else if (isCategoryFilter) {
    if (catValues.indexOf('CAT-44') !== -1) {
      // CAT-44 = OTHER/HAIPO HAPA. Bidhaa zisizo na `category` kabisa
      // hazirudishiwi na `where category in [...]` (Firestore hairudishi
      // hati zisizo na field) — huchujwa upande wa mteja, ambapo
      // categoryMatches inatambua CAT-44 pamoja na category tupu.
      clientCategory = true;
    }
    else if (catValues.length > 1) wheres.push({ field: 'category', op: 'in', value: catValues });
    else wheres.push({ field: 'category', op: '==', value: cat });
  }

  return {
    collection,
    wheres,
    clientSection,
    clientCategory,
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

/* ---------------------------------------------------------------------------
   [FORENSIC FIX 2026-12-28] PAGINATION HELPERS

   Zilikuwepo sababu tatu tofauti za "bidhaa za zamani zinapotea, mpya
   zinaonekana — na kinyume chake" kwenye c2eff2b:

   1. `onSnapshot` ya ukurasa wa kwanza ilikuwa inabadilisha `state.docs`
      (kurasa zote zilizopakiwa) kuwa ukurasa wa kwanza wa hati 20 pekee.
      Kila update ya realtime ilifuta kurasa 2+ kutoka UI.
      -> `rebuildLoadedRange` hujenga upya masafa yale yale yaliyopakiwa
         (idadi ile ile) kutoka ukurasa mpya wa kwanza, kwa cursor.
   2. `skhFeedShowMore` ilikuwa inakaza `currentLimit` hadi idadi
      iliyopakiwa tayari (`Math.min(cur+20, have)`), na ilitumia
      `__normalizeFeedCollection` isiyowahi kufafanuliwa (ReferenceError
      iliyomezwa kimya na try/catch). Scroll haikuwahi kuongeza ukurasa.
      -> `normalizeFeedCollectionName` + `nextRenderLimit`.
   3. Sweep ya rekodi za zamani ilikuwa na kikomo cha kurasa 5 (hati 100).
      -> sasa ya kina; `collectAllPages` ni kipaginaji kimoja kinachotumiwa
         na sweep, search-augment, seller profile na admin records.
   --------------------------------------------------------------------------- */

/**
 * Jina la collection la kawaida kwa kulinganisha feed.
 * 'transport'/'transport_profiles'/'logistics_companies' ni 'drivers'
 * kwenye feed; 'product'->'products', 'service'->'services'.
 * @param {*} v
 * @returns {string}
 */
export function normalizeFeedCollectionName(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (s === 'transport' || s === 'drivers' || s === 'transport_profiles' || s === 'logistics_companies') return 'drivers';
  if (s === 'services' || s === 'service') return 'services';
  if (s === 'products' || s === 'product') return 'products';
  if (s === 'all') return 'all';
  return s || 'products';
}

/**
 * Kikomo cha render kinachofuata kwa "onyesha zaidi"/lazy-scroll.
 * KABLA: `Math.min(cur+20, have)` — ikiwa `have` ilikuwa idadi iliyopakiwa
 * tayari (mf. 20) na server ina zaidi, kikomo kilibaki 20, `loadMainFeed`
 * haikukuta `currentLimit > renderLimit`, na badala yake ilijenga upya
 * state ya tab kutoka ukurasa wa kwanza — kurasa zilizopakiwa zilitoweka.
 * SASA: hatua huongezeka kila mara isipokuwa wakati hakuna zaidi popote
 * (si kwenye server wala kwenye cache).
 * @param {number} currentLimit
 * @param {number} haveCount idadi iliyopakiwa kwenye cache ya sasa
 * @param {boolean} hasMore server bado ina kurasa zaidi
 * @param {number} [step]
 * @returns {number} kikomo kipya (au 0 ikiwa hakuna cha kuongeza)
 */
export function nextRenderLimit(currentLimit, haveCount, hasMore, step) {
  const cur = Number.isFinite(Number(currentLimit)) && Number(currentLimit) > 0 ? Math.floor(Number(currentLimit)) : FEED_PAGE_LIMIT;
  const have = Number.isFinite(Number(haveCount)) && Number(haveCount) > 0 ? Math.floor(Number(haveCount)) : 0;
  const st = Number.isFinite(Number(step)) && Number(step) > 0 ? Math.floor(Number(step)) : FEED_PAGE_LIMIT;
  if (!hasMore && have && cur >= have) return 0;
  const next = cur + st;
  if (!hasMore && have) return Math.min(next, have);
  return next;
}

/**
 * Soma kurasa ZOTE kwa cursor hadi ukurasa mdogo kuliko ukubwa wa ukurasa.
 * `fetchPage(cursor, pageSize)` lazima irudishe array ya hati (au
 * `{docs}`), kila hati ikiwa na `.id`. Huwacha duplicates (kuporoka
 * kurasa zinazoingiliana) na huheshimu `opts.maxDocs` kama kikomo cha
 * usalama — ukikifikia, `truncated:true` hurudishwa badala ya kuficha.
 * @param {(cursor:object|null, pageSize:number)=>Promise<Array|{docs:Array}>} fetchPage
 * @param {{pageSize?:number, maxDocs?:number}} [opts]
 * @returns {Promise<{docs:Array, cursor:object|null, exhausted:boolean, truncated:boolean, pages:number}>}
 */
export async function collectAllPages(fetchPage, opts) {
  const o = opts || {};
  const pageSize = Number(o.pageSize) > 0 ? Math.floor(Number(o.pageSize)) : LEGACY_SWEEP_LIMIT;
  const maxDocs = Number(o.maxDocs) > 0 ? Math.floor(Number(o.maxDocs)) : Infinity;
  const seen = new Map();
  const docs = [];
  let cursor = null, pages = 0, exhausted = false, truncated = false;
  while (true) {
    const raw = await fetchPage(cursor, pageSize);
    const page = Array.isArray(raw) ? raw : ((raw && raw.docs) || []);
    pages++;
    let progressed = false;
    for (const d of page) {
      if (!d || !d.id) continue;
      cursor = d;
      if (!seen.has(d.id)) { seen.set(d.id, 1); docs.push(d); progressed = true; }
    }
    if (docs.length >= maxDocs) { truncated = page.length >= pageSize || docs.length > maxDocs; break; }
    if (page.length < pageSize) { exhausted = true; break; }
    if (!progressed && !page.length) { exhausted = true; break; }
    if (pages > 100000) break; // kinga ya dhidi ya fetcher mbovu — haiwezi kufikia kwa Firestore halisi
  }
  return { docs, cursor, exhausted, truncated, pages };
}

/**
 * Jenga upya masafa yaliyopakiwa ya feed baada ya mabadiliko ya realtime
 * ya ukurasa wa kwanza, BILA kufuta kurasa zilizopakiwa.
 * `firstPageDocs` ni hati za snapshot mpya za ukurasa wa kwanza;
 * `fetchPageAfter(cursorDoc, pageSize)` huleta ukurasa unaofuata.
 * Hurejesha hati za kwanza hadi `targetCount` (au hadi collection
 * inapoisika), bila duplicates, na `hasMore` sahihi kwa cursor ya mwisho.
 * @param {Array} firstPageDocs
 * @param {number} targetCount idadi iliyopakiwa kabla ya mabadiliko
 * @param {(cursor:object, pageSize:number)=>Promise<Array|{docs:Array}>} fetchPageAfter
 * @param {{pageSize?:number}} [opts]
 * @returns {Promise<{docs:Array, cursor:object|null, hasMore:boolean, exhausted:boolean}>}
 */
export async function rebuildLoadedRange(firstPageDocs, targetCount, fetchPageAfter, opts) {
  const o = opts || {};
  const pageSize = Number(o.pageSize) > 0 ? Math.floor(Number(o.pageSize)) : FEED_PAGE_LIMIT;
  const seen = new Map();
  const docs = [];
  (Array.isArray(firstPageDocs) ? firstPageDocs : []).forEach(d => {
    if (d && d.id && !seen.has(d.id)) { seen.set(d.id, 1); docs.push(d); }
  });
  let cursor = docs.length ? docs[docs.length - 1] : null;
  const target = Number.isFinite(Number(targetCount)) && Number(targetCount) > 0 ? Math.floor(Number(targetCount)) : docs.length;
  let exhausted = docs.length < pageSize;
  while (!exhausted && docs.length < target && cursor && typeof fetchPageAfter === 'function') {
    const raw = await fetchPageAfter(cursor, pageSize);
    const page = Array.isArray(raw) ? raw : ((raw && raw.docs) || []);
    if (!page.length) { exhausted = true; break; }
    let lastId = null;
    for (const d of page) {
      if (!d || !d.id) continue;
      lastId = d.id;
      cursor = d;
      if (!seen.has(d.id)) { seen.set(d.id, 1); docs.push(d); }
    }
    if (page.length < pageSize) { exhausted = true; break; }
    if (!lastId) { exhausted = true; break; }
    if (docs.length >= target) break;
  }
  return {
    docs,
    cursor: docs.length ? docs[docs.length - 1] : null,
    hasMore: !exhausted,
    exhausted
  };
}
