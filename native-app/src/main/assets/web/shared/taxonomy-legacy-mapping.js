/* Phase 1A read-only legacy mapping interface.
 * Only direct/high-confidence mappings already supported by the Master labels are included.
 * No legacy data is read, rewritten, migrated, or mutated here.
 */
const DIRECT_CATEGORY_MAPPINGS = Object.freeze({
  'Vyakula na Vinywaji (Food)': 'CAT-01',
  'Kilimo (Agriculture)': 'CAT-02',
  'Ufugaji (Livestock)': 'CAT-04',
  'Mavazi na Fashoni (Fashion)': 'CAT-07',
  'Electronics & Teknoloji (Tech)': 'CAT-11',
  'Samani na Nyumbani (Home)': 'CAT-09',
  'Ujenzi na Hardware (Hardware)': 'CAT-10',
  'Magari na Vyombo (Automotive)': 'CAT-14',
  'Pet Products (Pet)': 'CAT-31',
  'Ulinzi na Usalama (Safety)': 'CAT-36',
  'Biashara ya Jumla (Wholesale)': 'CAT-40',
  'Maagizo ya Nje (Import/Export)': 'CAT-41',
  'Asili na Utamaduni (Traditional)': 'CAT-28',
  /* [F-F1 2026-11-10] Reviewed: the 12 remaining seller-form categories.
   * Without these, products listed under them never match canonical buyer
   * filters (categoryMatches falls back to self-only). */
  'Afya na Pharmacy (Health)': 'CAT-19',
  'Vito na Saa (Luxury)': 'CAT-27', /* jewellery leaf lives under CAT-27 */
  'Vitabu na Elimu (Education)': 'CAT-32', /* books/stationery products */
  'Michezo na Mazoezi (Sports)': 'CAT-26',
  'Vichezeo na Michezo (Toys)': 'CAT-26', /* toys/games = burudani */
  'Sauti na Muziki (Music)': 'CAT-26',
  'Sanaa na Ubunifu (Arts)': 'CAT-27',
  'Dini na Utamaduni (Religion)': 'CAT-28',
  'Zawadi na Sherehe (Gifts)': 'CAT-29',
  'Vifungashio na Printi (Packaging)': 'CAT-37', /* print + labelling/branding */
  'Vitu vya Kale na Thamani (Antiques)': 'CAT-28', /* heritage/collectibles */
  'Mchanganyiko (General Merchandise)': 'CAT-44',
  /* [TAB/SECTION-NAME ALIGNMENT 2026-12-28] Maadili halisi yaliyohifadhiwa
   * kwenye bidhaa za zamani (production census). Bila mappings hizi, chip ya
   * kategoria haikuweza kamwe kupata bidhaa hizi — ziliona kwenye Home tu,
   * si kwenye tab za Bidhaa/Huduma/Usafiri. Uhusiano ni wa moja-kwa-moja wa
   * maana ya jina lenyewe (si kubuni taxonomy mpya):
   *   old-short en:  Home -> CAT-09 (Nyumba & Samani), Electronics -> CAT-11,
   *                  Automotive -> CAT-14, Agriculture/Kilimo -> CAT-02,
   *                  Simu (Phones)/Simu na Tablet -> CAT-12, Computers -> CAT-13,
   *                  Food/Vyakula na Vinywaji -> CAT-01, Svahili short forms -> CAT-07/08/09/27/44.
   *   misclassified transport/service labels zilizohifadhiwa kwenye
   *   `products.category`: USAFIRI: * -> CAT-16 (Usafiri & Logistics, PRODUCT_DOMAIN),
   *   HUDUMA: * -> CAT-44 OTHER (ili zisionekane kwenye kichujio cha bidhaa
   *   isipokuwa "Zote", si kubuni uhusiano wa bidhaa). */
  'Home': 'CAT-09',
  'Electronics': 'CAT-11',
  'Automotive': 'CAT-14',
  'Kilimo (Agriculture)': 'CAT-02',
  'Simu na Kompyuta': 'CAT-12',
  'Simu na Tablet': 'CAT-12',
  'Simu (Phones)': 'CAT-12',
  'Computers': 'CAT-13',
  'Kompyuta (Computers)': 'CAT-13',
  'Elektroniki, Simu & Kompyuta': 'CAT-11',
  'Electronics & Teknoloji (Tech)': 'CAT-11',
  'Kielektroniki na Teknolojia': 'CAT-11',
  'Home & Living': 'CAT-09',
  'Samani na Nyumbani (Home)': 'CAT-09',
  'Nyumbani, Samani na Vifaa': 'CAT-09',
  'Nyumba na Viwanja (Kuuza Tu)': 'CAT-09',
  'Vinywaji': 'CAT-01',
  'Vyakula na Vinywaji (Food)': 'CAT-01',
  'Chakula, Duka na Bidhaa za Kulima': 'CAT-01',
  'Kilimo (Agriculture)': 'CAT-02',
  'Zana za Kilimo (Asili & Kisasa)': 'CAT-02',
  'Mavazi na Fashoni (Fashion)': 'CAT-07',
  'Mavazi na Mitindo': 'CAT-07',
  'Mavazi & Viatu': 'CAT-07',
  'Mavazi': 'CAT-07',
  'Urembo, Afya na Utunzaji': 'CAT-08',
  'Afya na Pharmacy (Health)': 'CAT-19',
  'Michezo (Sports)': 'CAT-26',
  'Mapambo, Saa na Vito': 'CAT-27',
  'Vyombo Vya Moto & Kisasa': 'CAT-14',
  'Magari na Usafiri': 'CAT-14',
  'Mengineyo': 'CAT-44',
  'Mchanganyiko Kijumla (Kundi Zinginezo)': 'CAT-44',
  'USAFIRI: Malori na Mizigo': 'CAT-16',
  'USAFIRI: Magari': 'CAT-16',
  'USAFIRI: Pikipiki na Bajaji': 'CAT-16',
  'HUDUMA: Elimu na Ushauri': 'CAT-44'
});

function mapLegacyCategory(label) {
  const key = String(label == null ? '' : label).trim();
  return DIRECT_CATEGORY_MAPPINGS[key] || null;
}
function mappingCoverage(labels) {
  const values = Array.from(labels || [], x => String(x).trim());
  return { mapped: values.filter(x => Boolean(DIRECT_CATEGORY_MAPPINGS[x])), unmapped: values.filter(x => !DIRECT_CATEGORY_MAPPINGS[x]) };
}
module.exports = { DIRECT_CATEGORY_MAPPINGS, mapLegacyCategory, mappingCoverage };
