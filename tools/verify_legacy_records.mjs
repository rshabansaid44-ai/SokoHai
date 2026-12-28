#!/usr/bin/env node
/* [READ-ONLY VERIFICATION 2026-12-25] tools/verify_legacy_records.mjs
 *
 * INASOMA TU. Hakuna `set`, `update`, `delete`, `commit`, `batch`, wala
 * `PATCH/POST/PUT/DELETE` popote ndani ya faili hii. Inajitangaza mwenyewe
 * kwenye mwanzo wa kila tathmini.
 *
 * SWALI LINALOJIBU:
 *   "Kuna rekodi ngapi zisizo na `createdAt` — yaani zinazopotea kutoka kwenye
 *    feed kwa sababu ya `orderBy("createdAt","desc")` — na je, backup au
 *    migration inahitajika?"
 *
 * HILI NDIO LINALOTOAUTISHA AINA ZA TESTI (muhimu, usichukulie kama PASS):
 *   mode=export    : inasoma usajili (JSON) wa production/backup. HAITUMII
 *                    mitandao. Inaweza kuendeshwa POPOTE. Hii ndiyo njia
 *                    HALISI ya kuthibitisha data ya production kwa usalama.
 *   mode=emulator  : inahitaji `FIRESTORE_EMULATOR_HOST`. Inasoma kupitia REST.
 *                    Inaonyesha wazi "BLOCKED" kama emulator haipo.
 *   mode=production: inahitaji `GOOGLE_APPLICATION_CREDENTIALS` NA
 *                    `--confirm-read-only`. Inatumia Firestore REST API.
 *                    Inakataa bila vyote viwili.
 *   --self-test    : inaendesha mantiki dhidi ya fixture ya ndani (SI data ya
 *                    production). Inathibitisha chombo, si data.
 *
 * MATUMIZI:
 *   node tools/verify_legacy_records.mjs --self-test
 *   node tools/verify_legacy_records.mjs --mode=export --file=./backup/products.json
 *   node tools/verify_legacy_records.mjs --mode=emulator --project=demo-sokohai
 *   node tools/verify_legacy_records.mjs --mode=production --project=XXX \
 *        --confirm-read-only --collections=products,services,drivers
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditExport, auditCollection, normalizeExportRecord, isInvisibleToCreatedAtOrder } from '../shared/legacy-audit-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ------------------------------- usomaji wa vigezo ----------------------- */
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const hit = argv.find(a => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : (argv.includes('--' + name) ? true : dflt);
};

const MODE = String(arg('mode', 'export'));
const FILE = arg('file', '');
const PROJECT = String(arg('project', process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT || ''));
const COLLECTIONS = String(arg('collections', 'products,services,drivers'))
  .split(',').map(s => s.trim()).filter(Boolean);
const SELF_TEST = !!arg('self-test', false);
const CONFIRM = !!arg('confirm-read-only', false);

/* --------------------- uthibitisho wa kusoma-tu (wa kweli) --------------- */
/**
 * Angalia msimbo wa faili hii kwa vitendo vya kuandika. Hii si ushahidi wa
 * kisheria, ni ukaguzi wa msaada: inakataa kutenda kama kitu cha kuandika
 * kimeingia.
 */
function assertReadOnly() {
  const self = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const code = self
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/\/\/.*$/gm, ' ');
  const banned = [
    /\bfirestore\s*\.\s*(set|update|delete|commit|batch)\s*\(/,
    /\b(admin\.)?firestore\s*\.\s*(set|update|delete|commit|batch)\s*\(/,
    /\bsetDoc\s*\(/, /\bupdateDoc\s*\(/, /\bdeleteDoc\s*\(/, /\bcommit\s*\(/,
    /\bbatch\s*\(/,
    /method\s*:\s*['"](PATCH|POST|PUT|DELETE)['"]/i,
    /\bfetch\s*\([^)]*method\s*:\s*['"](PATCH|POST|PUT|DELETE)/i
  ];
  const hits = banned.filter(re => re.test(code));
  if (hits.length) {
    console.error('KOSA LA USALAMA: faili hii inaonekana kuandika. Imeacha kazi.');
    process.exit(2);
  }
  return true;
}

/* -------------------------------- vyanzo --------------------------------- */

/** Soma usajili kutoka kwa faili. */
function readExportFile(file) {
  const abs = path.isAbsolute(file) ? file : path.join(ROOT, file);
  if (!fs.existsSync(abs)) {
    return { blocked: 'FAILI HAIPATIKANI: ' + abs };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    return { blocked: 'FAILI SI JSON HALISI: ' + (e && e.message) };
  }
  return { dump: parsed, source: 'usajili ya faili: ' + path.relative(ROOT, abs) };
}

/** Soma mkusanyiko kutoka kwa emulator kupitia REST (hakuna uthibitisho). */
async function readEmulatorCollection(collection, project) {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) return { blocked: 'FIRESTORE_EMULATOR_HOST haijawekwa.' };
  const base = 'http://' + host.replace(/^https?:\/\//, '');
  const url = base + '/v1/projects/' + encodeURIComponent(project || 'demo-sokohai') +
    '/databases/(default)/documents/' + encodeURIComponent(collection) + '?pageSize=1000';
  try {
    const res = await fetch(url, { method: 'GET' });   // GET tu
    if (!res.ok) return { blocked: 'Emulator ulikataa (' + res.status + ') kwa ' + collection };
    const json = await res.json();
    return { records: json.documents || [] };
  } catch (e) {
    return { blocked: 'Hatukuweza kufika kwa emulator: ' + (e && e.message) };
  }
}

/** Soma mkusanyiko kutoka kwa production (inahitaji uthibitisho + idhini). */
async function readProductionCollection(collection, project) {
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!credPath) return { blocked: 'GOOGLE_APPLICATION_CREDENTIALS haijawekwa.' };
  if (!CONFIRM) return { blocked: '--confirm-read-only haijapewa.' };
  if (!fs.existsSync(credPath)) return { blocked: 'Faili ya uthibitisho haipo: ' + credPath };
  let mod;
  try {
    mod = await import('google-auth-library');
  } catch (e) {
    return { blocked: 'google-auth-library haipatikani.' };
  }
  try {
    const auth = new mod.GoogleAuth({ keyFilename: credPath, scopes: ['https://www.googleapis.com/auth/datastore'] });
    const client = await auth.getClient();
    const token = await client.getAccessToken();
    const url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(project) +
      '/databases/(default)/documents/' + encodeURIComponent(collection) + '?pageSize=1000';
    const res = await fetch(url, { method: 'GET', headers: { Authorization: 'Bearer ' + token.token } });
    if (!res.ok) return { blocked: 'Production ilikataa (' + res.status + ') kwa ' + collection };
    const json = await res.json();
    return { records: json.documents || [] };
  } catch (e) {
    return { blocked: 'Uthibitisho/uvinjari umeshindikana: ' + (e && e.message) };
  }
}

/* ------------------------------- fixture ya majaribio -------------------- */
/**
 * FIXTURE — SI DATA YA PRODUCTION. Inaundwa hapa ili kuthibitisha kuwa
 * chombo hupima kwa usahihi: rekodi zenye Timestamp, zenye ISO, zenye
 * `date` ya zamani, na zisizo na muda kabisa.
 */
function buildFixture() {
  const ts = (s) => ({ timestampValue: new Date(s * 1000).toISOString() });
  const S = (v) => ({ stringValue: v });
  return {
    _note: 'FIXTURE YA MAJARIBIO — SI DATA YA PRODUCTION',
    collections: {
      products: [
        { name: 'p/1', fields: { title: S('Mpya'), createdAt: ts(1700000000) } },
        { name: 'p/2', fields: { title: S('Zamani'), createdAt: ts(1500000000) } },
        { name: 'p/3', fields: { title: S('Haina createdAt') } },
        { name: 'p/4', fields: { title: S('Ina date ya zamani'), date: ts(1400000000) } }
      ],
      services: [
        { name: 's/1', fields: { title: S('Huduma'), createdAt: ts(1700000000) } },
        { name: 's/2', fields: { title: S('Huduma ya zamani') } }
      ],
      drivers: [
        { name: 'd/1', fields: { fullName: S('Dereva'), createdAt: ts(1700000000) } },
        { name: 'd/2', fields: { fullName: S('Dereva wa zamani') } },
        { name: 'd/3', fields: { fullName: S('Nyingine ya zamani') } }
      ],
      empty_collection: []
    }
  };
}

/* --------------------------------- uchapaji -------------------------------- */

function printReport(title, source, audit, blockedNote) {
  console.log('');
  console.log('='.repeat(78));
  console.log('  UKAGUZI WA REKODI ZA ZAMANI — KUSOMA TU');
  console.log('='.repeat(78));
  console.log('  Chanzo : ' + source);
  console.log('  Aina   : ' + title);
  console.log('  Andiko : HAKUNA (chombo kimehakikisha mwenyewe)');
  console.log('');

  if (blockedNote) {
    console.log('  !! IMEZUIWA (SI PASS): ' + blockedNote);
    console.log('');
    console.log('  Hii si uthibitisho wa data. Ni ukweli kwamba chombo hiki hakipata');
    console.log('  ufikiaji wa chanzo. Usihesabu hatua hii kama imetimiza.');
    console.log('');
    return 1;
  }

  console.log('  Mkusanyiko                 Jumla   Zina muda   ZAMANI   %ZAMANI');
  console.log('  ' + '-'.repeat(74));
  audit.collections.forEach((c) => {
    console.log('  ' + c.collection.padEnd(26) +
      String(c.total).padStart(6) +
      String(c.withTimestamp).padStart(12) +
      String(c.legacy).padStart(10) +
      String(c.legacyPct + '%').padStart(10));
  });
  console.log('  ' + '-'.repeat(74));
  console.log('  ' + 'JUUMLA'.padEnd(26) +
    String(audit.totals.total).padStart(6) +
    String(audit.totals.withTimestamp).padStart(12) +
    String(audit.totals.legacy).padStart(10) +
    String(audit.totals.legacyPct + '%').padStart(10));
  console.log('');

  const withLegacy = audit.collections.filter(c => c.legacy > 0);
  withLegacy.forEach((c) => {
    console.log('  Mfano wa ID za zamani — ' + c.collection + ' (' + c.legacy + '):');
    console.log('    ' + c.sampleLegacyIds.join(', ') + (c.legacy > c.sampleLegacyIds.length ? ', …' : ''));
    if (c.legacyButHasOtherDate > 0) {
      console.log('    ' + c.legacyButHasOtherDate + ' kati ya hizi zina muda mwengine wa zamani (zinaweza kurejeshwa).');
    }
  });
  if (!withLegacy.length) console.log('  Hakuna rekodi ya zamani katika usajili huu.');
  console.log('');

  const v = audit.verdict;
  console.log('  HUKUMU: ' + v.status.toUpperCase());
  console.log('  ' + v.reason);
  console.log('');
  console.log('  Backup inahitajika : ' + (v.needsBackup ? 'NDIYO' : 'hapana'));
  console.log('  Migration inahitajika : ' + (v.needsMigration ? 'NDIYO' : 'hapana'));
  console.log('  Idhini yako inahitajika : ' + (v.needsApproval ? 'NDIYO — chombo hiki HAKIONDOI kitu' : 'hapana'));
  if (v.worstCollection) console.log('  Mkusanyiko mkubwa wa tatizo : ' + v.worstCollection);
  console.log('');
  return 0;
}

/* ---------------------------------- main ---------------------------------- */

async function main() {
  assertReadOnly();

  if (SELF_TEST) {
    const audit = auditExport(buildFixture());
    // Uthibitisho wa ndani: fixture ina idadi zilizojulikana.
    const expect = {
      products: { total: 4, withTimestamp: 2, legacy: 2 },
      services: { total: 2, withTimestamp: 1, legacy: 1 },
      drivers: { total: 3, withTimestamp: 1, legacy: 2 }
    };
    let bad = 0;
    Object.keys(expect).forEach((c) => {
      const got = audit.collections.find(x => x.collection === c);
      const want = expect[c];
      const okc = got && got.total === want.total && got.withTimestamp === want.withTimestamp && got.legacy === want.legacy;
      if (!okc) { bad++; console.log('SELF-TEST FAIL ' + c + ': ' + JSON.stringify(got)); }
    });
    printReport('SELF-TEST (fixture ya ndani — SI DATA YA PRODUCTION)', 'buildFixture()', audit);
    console.log('  SELF-TEST ya hisabu: ' + (bad === 0 ? 'IMEFANIKIWA' : 'IMESHINDIKA (' + bad + ')'));
    console.log('  KUMBUKA: hii inathibitisha CHOMBO, si data ya production.');
    console.log('');
    process.exit(bad === 0 ? 0 : 1);
  }

  if (MODE === 'export') {
    if (!FILE) {
      printReport('export', '(hakuna faili)', { collections: [], totals: { total: 0, withTimestamp: 0, legacy: 0, legacyPct: 0 }, verdict: {} },
        '--file=... haijapewa. Tumia usajili wa backup, mfano --file=./backup/products.json');
      process.exit(1);
    }
    const r = readExportFile(FILE);
    if (r.blocked) {
      printReport('export', '(faili)', { collections: [], totals: {}, verdict: {} }, r.blocked);
      process.exit(1);
    }
    const audit = auditExport(r.dump);
    const code = printReport('usajili ya backup (kusoma-tu)', r.source, audit);
    process.exit(code);
  }

  if (MODE === 'emulator' || MODE === 'production') {
    if (!PROJECT) {
      printReport(MODE, '(mradi hajajulikani)', { collections: [], totals: {}, verdict: {} },
        '--project=... haijapewa (au GCLOUD_PROJECT / FIREBASE_PROJECT haijawekwa).');
      process.exit(1);
    }
    const collections = [];
    let blocked = '';
    for (const c of COLLECTIONS) {
      const r = (MODE === 'emulator')
        ? await readEmulatorCollection(c, PROJECT)
        : await readProductionCollection(c, PROJECT);
      if (r.blocked) { blocked = blocked || r.blocked; break; }
      collections.push(auditCollection(c, r.records));
    }
    if (blocked) {
      printReport(MODE, 'mradi: ' + PROJECT, { collections: [], totals: {}, verdict: {} }, blocked);
      process.exit(1);
    }
    const totals = collections.reduce((a, c) => {
      a.total += c.total; a.withTimestamp += c.withTimestamp; a.legacy += c.legacy;
      a.legacyButHasOtherDate += c.legacyButHasOtherDate; return a;
    }, { total: 0, withTimestamp: 0, legacy: 0, legacyButHasOtherDate: 0 });
    totals.legacyPct = totals.total ? Math.round((totals.legacy / totals.total) * 1000) / 10 : 0;
    const { buildVerdict } = await import('../shared/legacy-audit-core.mjs');
    const code = printReport(MODE === 'emulator' ? 'EMULATOR (si production)' : 'PRODUCTION (kusoma-tu)',
      'mradi: ' + PROJECT, { collections, totals, verdict: buildVerdict(totals, collections) });
    process.exit(code);
  }

  console.error('Hali isiyojulikana: --mode=' + MODE);
  console.error('Tumia: --mode=export --file=... | --mode=emulator --project=... | --mode=production ... | --self-test');
  process.exit(2);
}

main().catch((e) => {
  console.error('KOSA: ' + (e && e.message));
  process.exit(2);
});
