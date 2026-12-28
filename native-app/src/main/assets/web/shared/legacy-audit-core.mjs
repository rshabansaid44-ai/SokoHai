/* ============================================================================
   SOKOHAI — LEGACY RECORD AUDIT CORE   [READ-ONLY VERIFICATION 2026-12-25]
   ----------------------------------------------------------------------------
   Kichambuzi cha SAFI cha usajili (export/backup) wa Firestore, kinachojibu
   swali moja kwa moja:

     "Kuna rekodi ngapi zisizo na `createdAt` — yaani zinazopotea kutoka kwenye
      feed kwa sababu ya `orderBy("createdAt","desc")`?"

   KWA NINI HII NI MUHIMU:
     `orderBy` ya Firestore huittoa document isiyo na field ya `orderBy` kabisa.
     Bila kuhesabu hizo rekodi, hatujui kama tatizo la "data ipo kwenye DB lakini
     haionekani" lina rekodi 3 au 30,000. Hesabu hii ndiyo inayobainisha kama
     BACKUP na MIGRATION zinahitajika.

   USALAMA:
     Moduli hii na chombo kinachoitumia HAVIFANYI ANDIKO lolote. Hakuna
     `set`, `update`, `delete`, `commit`, `batch` wala `PATCH/POST/PUT/DELETE`
     popote ndani ya njia hii. Inasoma tu.

   Moduli hii ni SAFI: hakuna mtandao, hakuna Firebase, hakuna DOM.
   ============================================================================ */

import { timestampOf, hasUsableCreatedAt } from './feed-query-core.mjs';

/** Kiwango cha juu cha ID za kuorodhesha kwenye ripoti (ili ripoti isibane). */
export const MAX_SAMPLE_IDS = 25;

/**
 * Vyanzo vya kawaida vya `createdAt` vinavyotumika katika historia ya SokoHai.
 * Rekodi yenye MOJA yoyote ya hizi inahesabika kuwa na muda (si "zamani" kamili).
 */
export const DATE_FIELDS = Object.freeze([
  'createdAt', 'created_at', 'created', 'date', 'uploadedAt', 'updatedAt', 'timestamp', 'postedAt'
]);

/**
 * Pata muda bora wa rekodi: `createdAt` kwanza, kisha vyanzo vingine vya zamani.
 * @returns {number} milisekunde, au 0 kama hakuna.
 */
export function bestTimestamp(item) {
  if (!item || typeof item !== 'object') return 0;
  const direct = timestampOf(item.createdAt);
  if (direct > 0) return direct;
  for (let i = 0; i < DATE_FIELDS.length; i++) {
    if (DATE_FIELDS[i] === 'createdAt') continue;
    const t = timestampOf(item[DATE_FIELDS[i]]);
    if (t > 0) return t;
  }
  return 0;
}

/**
 * Je, rekodi hii inapotea kwenye query yenye `orderBy("createdAt","desc")`?
 * Hivyo ndivyo Firestore inavyofanya kazi: field isiyopo = nje ya matokeo.
 */
export function isInvisibleToCreatedAtOrder(item) {
  return !!item && typeof item === 'object' && !hasUsableCreatedAt(item);
}

/**
 * Toa fomu ya uwanja kutoka kwa rekodi ya usajili.
 * Inakubali:
 *   - usajili wa REST: `{ name: ".../products/abc", fields: { title: {stringValue:"x"} } }`
 *   - usajili rahisi: `{ id: "abc", data: {...} }`
 *   - rekodi nyofu:   `{ id: "abc", title: "x" }`
 * @returns {{id:string, data:object}|null}
 */
export function normalizeExportRecord(rec, collection) {
  if (!rec || typeof rec !== 'object') return null;

  // Usajili wa REST: fields zenye mitindo.
  if (rec.fields && typeof rec.fields === 'object') {
    const data = {};
    Object.keys(rec.fields).forEach((k) => {
      const v = rec.fields[k];
      if (!v || typeof v !== 'object') return;
      if ('stringValue' in v) data[k] = v.stringValue;
      else if ('integerValue' in v) data[k] = Number(v.integerValue);
      else if ('doubleValue' in v) data[k] = v.doubleValue;
      else if ('booleanValue' in v) data[k] = v.booleanValue;
      else if ('timestampValue' in v) data[k] = v.timestampValue;
      else if ('nullValue' in v) data[k] = null;
      else if ('arrayValue' in v) data[k] = (v.arrayValue && v.arrayValue.values) || [];
      else if ('mapValue' in v) data[k] = (v.mapValue && v.mapValue.fields) || {};
      else data[k] = null;
    });
    const name = String(rec.name || rec.__name__ || '');
    const parts = name.split('/');
    return { id: parts[parts.length - 1] || '', data };
  }

  // Usajili rahisi yenye `data`.
  if (rec.data && typeof rec.data === 'object') {
    const id = String(rec.id || rec.__name__ || '').split('/').pop();
    return { id, data: rec.data };
  }

  // Rekodi nyofu.
  const id = String(rec.id || rec.__name__ || rec.name || '').split('/').pop();
  const data = Object.assign({}, rec);
  delete data.id; delete data.__name__; delete data.name;
  return { id, data };
}

/**
 * Pima mkusanyiko mmoja.
 * @param {string} collection jina la mkusanyiko
 * @param {Array} records
 * @returns {{collection:string, total:number, withTimestamp:number, legacy:number,
 *            legacyPct:number, sampleLegacyIds:string[], legacyButHasOtherDate:number}}
 */
export function auditCollection(collection, records) {
  const list = Array.isArray(records) ? records : [];
  let withTs = 0, legacy = 0, legacyWithOtherDate = 0;
  const sample = [];
  list.forEach((rec) => {
    const norm = normalizeExportRecord(rec, collection);
    if (!norm) return;
    if (hasUsableCreatedAt(norm.data)) { withTs++; return; }
    legacy++;
    // Rekodi haina `createdAt` lakini ina muda mwingine wa zamani — inaweza
    // kurejeshwa bila kugundua muda (si "ya kutisha" kabisa).
    if (bestTimestamp(norm.data) > 0) legacyWithOtherDate++;
    if (sample.length < MAX_SAMPLE_IDS && norm.id) sample.push(norm.id);
  });
  const total = list.length;
  return {
    collection: String(collection || ''),
    total,
    withTimestamp: withTs,
    legacy,
    legacyPct: total > 0 ? Math.round((legacy / total) * 1000) / 10 : 0,
    sampleLegacyIds: sample,
    legacyButHasOtherDate: legacyWithOtherDate
  };
}

/**
 * Pima usajili mzima.
 * Inakubali `{ collections: { products: [...], ... } }` au `{ products: [...] }`.
 * @param {object} dump
 * @returns {{collections:Array, totals:object, verdict:object}}
 */
export function auditExport(dump) {
  const d = (dump && typeof dump === 'object') ? dump : {};
  const root = (d.collections && typeof d.collections === 'object') ? d.collections : d;
  const collections = [];
  Object.keys(root).forEach((k) => {
    if (!Array.isArray(root[k])) return;
    collections.push(auditCollection(k, root[k]));
  });
  collections.sort((a, b) => a.collection.localeCompare(b.collection));

  const totals = collections.reduce((acc, c) => {
    acc.total += c.total;
    acc.withTimestamp += c.withTimestamp;
    acc.legacy += c.legacy;
    acc.legacyButHasOtherDate += c.legacyButHasOtherDate;
    return acc;
  }, { total: 0, withTimestamp: 0, legacy: 0, legacyButHasOtherDate: 0 });
  totals.legacyPct = totals.total > 0 ? Math.round((totals.legacy / totals.total) * 1000) / 10 : 0;

  return { collections, totals, verdict: buildVerdict(totals, collections) };
}

/**
 * Hukumu: je, BACKUP / MIGRATION inahitajika?
 * Inaamua kwa HESABU, si kwa hisia.
 */
export function buildVerdict(totals, collections) {
  const t = totals || {};
  const list = Array.isArray(collections) ? collections : [];
  const legacy = t.legacy || 0;
  const recoverable = t.legacyButHasOtherDate || 0;

  if ((t.total || 0) === 0) {
    return {
      status: 'empty',
      needsBackup: false,
      needsMigration: false,
      needsApproval: false,
      reason: 'Hakuna rekodi kwenye usajili — hakuna cha kuangalia.'
    };
  }
  if (legacy === 0) {
    return {
      status: 'clean',
      needsBackup: false,
      needsMigration: false,
      needsApproval: false,
      reason: 'Rekodi zote zina `createdAt`. Hatua ya zamani (sweep) haitaziongeza chochote, lakini ni salama kuendelea nayo.'
    };
  }
  const worst = list.slice().sort((a, b) => b.legacy - a.legacy)[0];
  return {
    status: legacy === (t.total || 0) ? 'all-legacy' : 'partial-legacy',
    needsBackup: true,
    needsMigration: true,
    needsApproval: true,
    recoverableWithoutGuessing: recoverable,
    unrecoverableWithoutGuessing: legacy - recoverable,
    worstCollection: worst ? worst.collection : '',
    reason:
      'Rekodi ' + legacy + ' kati ya ' + t.total + ' hazina `createdAt` na zinapotea kutoka kwenye query zenye orderBy. ' +
      (recoverable > 0
        ? 'Rekodi ' + recoverable + ' zina muda mwingine wa zamani (mf. `date`/`updatedAt`) — zinaweza kurejeshwa bila kubahatisha. '
        : 'Hakuna rekodi yenye muda mwengine — kila backfill ingekuwa UBAHATISHAJI. ') +
      (legacy - recoverable > 0
        ? 'Rekodi ' + (legacy - recoverable) + ' hazina muda wowote: backfill yao haipasu kufanyika bila chanzo kingine cha ukweli. '
        : '') +
      'Hii ni ANDIKO kwenye production: inahitaji BACKUP kwanza, mpango wa migration, na IDHINI yako.'
  };
}
