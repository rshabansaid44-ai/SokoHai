#!/usr/bin/env node
/* [TAB/SECTION ALIGNMENT 2026-12-28] tools/test_tab_section_alignment.mjs
 *
 * Tatizo lililoshughulikiwa (lilithibitishwa kwenye production + UI halisi):
 *   1. Posts zilizoonekana kwenye Home pekee, si kwenye tab za
 *      Bidhaa/Huduma/Usafiri. Sababu mbili:
 *      a. Ukurasa wa kwanza wa tab ulitegemea listener ya Firestore
 *         (`onSnapshot` + includeMetadataChanges) pekee — listener
 *         ikichelewa/kunyamaza, tab inabaki tupu (Home hutumia getDocs
 *         na haikuathirika). Sasa tab hupata ukurasa wa kwanza kwa getDocs
 *         (seed), listener hubaki kwa realtime.
 *      b. Majina ya sehemu/kategoria kwenye UI hayakulingana na maadili
 *         halisi yaliyohifadhiwa kwenye DB:
 *         - chip ya Usafiri ilituma 'Product' (haipo DB; DB ina Parcel/
 *           Parcels/Passenger/Cargo; fomu huandika Parcel);
 *         - 38 maadili ya `category` ya bidhaa za zamani hayakuwa kwenye
 *           ramani ya taxonomy (Home 27, Electronics 19, ...), hivyo
 *           chip za kategoria hazikuweza kamwe kuzipata server-side;
 *         - bidhaa zisizo na `category` kabisa (16) hazikuwa za
 *           CAT-44 OTHER kwenye kichujio cha mteja.
 *   Testi hii inathibitisha mlinganisho wa majina (aliases), ramani ya
 *   taxonomy thidi ya census halisi ya DB, na wiring ya seed/client-filters.
 *
 *   node tools/test_tab_section_alignment.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deliverySectionGroup, itemMatchesDeliverySection, DELIVERY_SECTION_GROUPS } from '../shared/feed-query-core.mjs';
import { canonicalCategoryId, categoryMatches, categoryFilterValues } from '../shared/category-filter-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};

/* ================= A. Kundi la sehemu za usafiri ===================== */

{
  ok('usafiri: chip mpya "Parcel" ni kundi la parcel', deliverySectionGroup('Parcel')?.key === 'parcel');
  ok('usafiri: jina la zamani la chip "Product" ni kundi la parcel', deliverySectionGroup('Product')?.key === 'parcel');
  ok('usafiri: andiko la DB "Parcels" ni kundi la parcel', deliverySectionGroup('Parcels')?.key === 'parcel');
  ok('usafiri: Passenger ni kundi la passenger', deliverySectionGroup('Passenger')?.key === 'passenger');
  ok('usafiri: Cargo ni kundi la cargo', deliverySectionGroup('Cargo')?.key === 'cargo');
  ok('usafiri: Emergency ni kundi la emergency', deliverySectionGroup('Emergency')?.key === 'emergency');
  ok('usafiri: "all" na tupu si kundi', deliverySectionGroup('all') === null && deliverySectionGroup('') === null && deliverySectionGroup(null) === null);
  ok('usafiri: kategoria "Usafiri wa Watu" ni kundi la passenger', deliverySectionGroup('Usafiri wa Watu')?.key === 'passenger');
}

/* ================= B. Mlinganisho wa dereva na sehemu ================= */

{
  const byParcels = { supportedServices: ['Parcels', 'Electronics', 'Fragile'] };
  const byParcel = { supportedServices: ['Passenger', 'Parcel', 'Cargo'] };
  const byCargoOnly = { supportedServices: ['Cargo', 'Livestock'] };
  const byCategoryOnly = { category: 'Usafiri wa Watu' };
  const passengerOnly = { supportedServices: ['Passenger'] };
  const byNothing = { vehicleType: 'Boda' };

  ok('dereva Parcels anaingia kwenye chip ya Parcel', itemMatchesDeliverySection(byParcels, 'Parcel') === true);
  ok('dereva Parcels anaingia kwenye jina la zamani "Product"', itemMatchesDeliverySection(byParcels, 'Product') === true);
  ok('dereva Parcel anaingia kwenye chip ya Parcel', itemMatchesDeliverySection(byParcel, 'Parcel') === true);
  ok('dereva wa Passenger-pekee hapingi kwenye Parcel', itemMatchesDeliverySection(passengerOnly, 'Parcel') === false);
  ok('dereva wa Passenger-pekee anaingia Passenger', itemMatchesDeliverySection(passengerOnly, 'Passenger') === true);
  ok('dereva Cargo-pekee hapingi Parcel', itemMatchesDeliverySection(byCargoOnly, 'Parcel') === false);
  ok('dereva Cargo-pekee anaingia Cargo', itemMatchesDeliverySection(byCargoOnly, 'Cargo') === true);
  ok('dereva mwenye category "Usafiri wa Watu" anaingia Passenger', itemMatchesDeliverySection(byCategoryOnly, 'Passenger') === true);
  ok('dereva mwenye category "Usafiri wa Watu" hapingi Cargo', itemMatchesDeliverySection(byCategoryOnly, 'Cargo') === false);
  ok('dereva bila supportedServices haingii sehemu yoyote', itemMatchesDeliverySection(byNothing, 'Passenger') === false && itemMatchesDeliverySection(byNothing, 'Parcel') === false);
  ok('ulinganisho haujalishi ukubwa wa herufi', itemMatchesDeliverySection({ supportedServices: ['parcels'] }, 'PARCEL') === true);
  ok('sehemu isiyojulikana: usawa kamili wa zamani', itemMatchesDeliverySection({ supportedServices: ['Furniture'] }, 'Furniture') === true && itemMatchesDeliverySection({ supportedServices: ['Furniture'] }, 'Cargo') === false);
  ok('rekodi tupu/sio object hazivunji chochote', itemMatchesDeliverySection(null, 'Parcel') === false && itemMatchesDeliverySection(undefined, 'Parcel') === false && itemMatchesDeliverySection({}, 'Parcel') === false);
  ok('makundi yote ya DB yamefunikwa (census)', ['Passenger', 'Parcel', 'Parcels', 'Cargo'].every((v) => deliverySectionGroup(v) !== null));
}

/* ============ C. Ramani ya taxonomy dhidi ya census halisi ya DB ======= */

/* Maadili yote ya `category` yaliyohifadhiwa kwenye bidhaa za production
 * (census 2026-12-28, 139 bidhaa, maadili 38 tofauti kabla ya marekebisho).
 * Kila moja lazima sasa ilingane na kategoria halisi ya canonical —
 * vinginevyo chip ya kategoria haiwezi kamwe kuipata server-side. */
const CENSUS_CATEGORY_VALUES = [
  'Electronics', 'Home', 'CAT-12', 'Vyombo Vya Moto & Kisasa', 'Kielektroniki na Teknolojia',
  'CAT-27', 'Mavazi', 'Automotive', 'USAFIRI: Malori na Mizigo', 'USAFIRI: Magari',
  'Kilimo (Agriculture)', 'HUDUMA: Elimu na Ushauri', 'Vinywaji', 'Nyumba na Viwanja (Kuuza Tu)',
  'Electronics & Teknoloji (Tech)', 'Samani na Nyumbani (Home)', 'Mchanganyiko Kijumla (Kundi Zinginezo)',
  'Simu na Tablet', 'Simu (Phones)', 'Home & Living', 'Mapambo, Saa na Vito', 'CAT-13',
  'Vyakula na Vinywaji (Food)', 'Mengineyo', 'Zana za Kilimo (Asili & Kisasa)',
  'Mavazi na Fashoni (Fashion)', 'USAFIRI: Pikipiki na Bajaji', 'CAT-38', 'Magari na Usafiri',
  'Mavazi & Viatu', 'Chakula, Duka na Bidhaa za Kulima', 'Elektroniki, Simu & Kompyuta',
  'CAT-07', 'Michezo (Sports)', 'Kompyuta (Computers)', 'Mavazi na Mitindo',
  'Nyumbani, Samani na Vifaa', 'Urembo, Afya na Utunzaji'
];

{
  const unmapped = CENSUS_CATEGORY_VALUES.filter((v) => !canonicalCategoryId(v));
  ok('taxonomy: maadili yote ya census ya DB yamepangwa (' + CENSUS_CATEGORY_VALUES.length + ')', unmapped.length === 0, 'isiyopangwa: ' + unmapped.join(' | '));
  ok('taxonomy: "Home" (27 bidhaa) ni CAT-09 Nyumba & Samani', canonicalCategoryId('Home') === 'CAT-09');
  ok('taxonomy: "Electronics" (19) ni CAT-11', canonicalCategoryId('Electronics') === 'CAT-11');
  ok('taxonomy: "Kielektroniki na Teknolojia" (8) ni CAT-11', canonicalCategoryId('Kielektroniki na Teknolojia') === 'CAT-11');
  // Mteja anapochagua chip ya CAT-09, server `in` lazima irejeshe bidhaa za "Home":
  const vals09 = categoryFilterValues('CAT-09').values;
  ok('taxonomy: chip ya CAT-09 inajumuisha "Home" kwenye `in` ya server', vals09.indexOf('Home') !== -1);
  const vals11 = categoryFilterValues('CAT-11').values;
  ok('taxonomy: chip ya CAT-11 inajumuisha "Electronics" na "Kielektroniki na Teknolojia"',
    vals11.indexOf('Electronics') !== -1 && vals11.indexOf('Kielektroniki na Teknolojia') !== -1);
  ok('taxonomy: categoryMatches ya mteja inalingana na server', categoryMatches('Home', 'CAT-09') === true && categoryMatches('Electronics', 'CAT-11') === true);
}

/* ================= D. CAT-44 OTHER: bidhaa bila category =============== */

{
  ok('CAT-44: bidhaa bila category inalingana na OTHER (mteja)', categoryMatches('', 'CAT-44') === true && categoryMatches(null, 'CAT-44') === true);
  ok('CAT-44: bidhaa bila category HAIIingii kategoria halisi', categoryMatches('', 'CAT-09') === false && categoryMatches('', 'CAT-11') === false);
  ok('CAT-44: bidhaa yenye category halisi haivungi sheria', categoryMatches('Home', 'CAT-44') === false);
  ok('CAT-44: Zote bado inarejesha kila kitu', categoryMatches('', 'Zote') === true);
}

/* ================= E. Wiring katika app ================================ */

{
  const bs = read('js/app/00-bootstrap.js');
  ok('wiring: tab ya kwanza hupakiwa kwa getDocs (seed)', bs.indexOf('skh.getDocs(skh.query(qNormal, skh.limit(20))).then((seedSnap)') !== -1);
  ok('wiring: seed hutumia applySnapshot ile ile ya listener', bs.indexOf('applySnapshot(seedSnap.docs.slice(), seedSnap)') !== -1);
  ok('wiring: seed haifuti hati zilizopakiwa na listener', bs.indexOf('if (state.docs.length) return; // listener amefyatuka kwanza') !== -1);
  ok('wiring: vichujio vya mteja vya plan vimetumika kwenye rowsFromState (usafiri)',
    bs.indexOf("if (_plan.clientSection && collectionToFetch === 'drivers'") !== -1);
  ok('wiring: vichujio vya mteja vya CAT-44 vimetumika (bidhaa)',
    bs.indexOf("if (_plan.clientCategory && collectionToFetch === 'products')") !== -1);
  ok('wiring: paint inaendeleza kurasa kwa vichujio vya mteja', bs.indexOf('(_plan.clientSection || _plan.clientCategory) && active()') !== -1);
  ok('wiring: zaidi ya kurasa za server zaidi ya mteja (more loop)', bs.indexOf('const _needsPage = () =>') !== -1);
  ok('wiring: renderFeedUI hutumia mlinganisho wa aliases za usafiri',
    bs.indexOf('skh.itemMatchesDeliverySection(data, skh.activeDeliverySection)') !== -1
    && bs.indexOf('skh.itemMatchesDeliverySection(data, skh.activeCategory)') !== -1);
  ok('wiring: listener ya realtime bado ipo (seed sio mbadala)', bs.indexOf('window.unsubscribeFeed = skh.onSnapshot(skh.query(qNormal, skh.limit(20))') !== -1);

  const html = read('index.html');
  ok('wiring: chip ya Usafiri inatuma jina halisi "Parcel"', html.indexOf("setDeliverySection('Parcel', this)") !== -1);
  ok('wiring: chip ya zamani "Product" imeondolewa', html.indexOf("setDeliverySection('Product'") === -1);

  const dc = read('js/app/43-delivery-choice.js');
  ok('wiring: 43-delivery-choice inakubali Parcel/Parcels halisi', dc.indexOf("ss.indexOf('parcel')") !== -1 && dc.indexOf("ss.indexOf('parcels')") !== -1);

  const leg = read('shared/taxonomy-legacy-mapping.js');
  ok('wiring: chanzo cha ukweli kina mappings za census', leg.indexOf("'Home': 'CAT-09'") !== -1 && leg.indexOf("'Electronics': 'CAT-11'") !== -1);
}

/* ================= F. MUINGILIANO: kusafisha kati ya tabs ============== */

{
  const bs2 = read('js/app/00-bootstrap.js');
  ok('muingiliano: helper ya kusafisha rails ipo', bs2.indexOf('skh.clearMarketplaceSections = function clearMarketplaceSections()') !== -1);
  ok('muingiliano: signals hazichori data ya tab iliyopita', bs2.indexOf('const __stale = __curCol') !== -1);
  const st = read('js/app/08-app-state.js');
  const calls = (st.match(/_clearStaleTabRails\(\);/g) || []).length;
  ok('muingiliano: updateApp + sehemu za huduma/usafiri husafisha kabla ya kupakia', calls >= 3, 'calls=' + calls);
  ok('muingiliano: _visibleFeedItems husafishwa wakati wa kubadili tab', st.indexOf('_clearStaleTabRails();') !== -1 && st.indexOf('skh._visibleFeedItems = [];') !== -1);
  const mk = read('js/app/01-market.js');
  ok('muingiliano: kubadili kategoria husafisha rails za zamani', mk.indexOf('skh.clearMarketplaceSections()') !== -1);
}

/* ============ G. LAZY LOAD: buffer 20 + "Inapakia" inayoonekana ======== */

{
  const lz = read('js/app/60-lazy-feed.js');
  ok('lazy: posts 20 za juu kwanza, lazy inaendelea mtumiaji anapovuta (margin 900px)', lz.indexOf("var ROOT_MARGIN = '900px 0px';") !== -1);
  ok('lazy: spinner hubaki hadi fetch ya ukurasa iishe', lz.indexOf('const checkLoading = function (attempts)') !== -1
    && lz.indexOf('markLoading(true);') !== -1 && lz.indexOf('stillLoading') !== -1);
  ok('lazy: ukaguzi hurudiwa wakati wa kupakia (mpaka ~15s)', lz.indexOf('checkLoading(attempts + 1)') !== -1 && lz.indexOf('attempts < 50') !== -1);
  const bs3 = read('js/app/00-bootstrap.js');
  ok('lazy: sentinel huchorwa na is-loading wakati ukurasa unapakuliwa',
    bs3.indexOf("__tabLoadingNow ? ' is-loading' : ''") !== -1 && bs3.indexOf('state.loading = true') !== -1);
  ok('lazy: pill ya "Inapakia" inayoonekana viewport nzima wakati fetch inaendelea',
    lz.indexOf("getElementById('skhFeedLoadingPill')") !== -1 && lz.indexOf('Inapakia bidhaa zaidi') !== -1
    && lz.indexOf('tabLoading') !== -1);
  const lzc = read('css/56-lazy-feed.css');
  ok('lazy: loading state ya splash inaonekana mwisho wa grid (spinner 44px + halo, si nafasi tupu)',
    lzc.indexOf('.skh-lazy.is-loading') !== -1 && lzc.indexOf('width: 44px') !== -1 && lzc.indexOf('skhLazyHalo') !== -1 && lzc.indexOf('min-height: 118px') !== -1);
  ok('lazy: spinner ya pill ya viewport pia inazunguka',
    lzc.indexOf('#skhFeedLoadingPill .skh-lazy-spin') !== -1);
  ok('lazy: pill inaonekana MARA MOJA kwenye trigger ya tab (forcePill)',
    lz.indexOf('markLoading(true, !!(skh._tabFeed && skh._tabFeed.active))') !== -1
    && lz.indexOf('if (!tabLoading && !forcePill)') !== -1);
}

console.log('\nTAB/SECTION ALIGNMENT: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
