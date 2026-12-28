#!/usr/bin/env node
/* [READ-ONLY VERIFICATION 2026-12-25] tools/test_legacy_audit.mjs
 *
 * Inathibitisha chombo cha ukaguzi wa rekodi za zamani:
 *   A. usomaji wa usajili (REST / rahisi / nyofu)
 *   B. upatikanaji wa muda (createdAt + vyanzo vya zamani)
 *   C. utambuzi wa rekodi zinazopotea kwenye orderBy
 *   D. hesabu kwa mkusanyiko na jumla
 *   E. HUKUMU (backup/migration/idhini) inatokana na HESABU, si hisia
 *   F. chombo: self-test inafanya kazi; njia zilizozuiwa zinasema IMEZUIWA
 *   G. chombo ni kusoma-tu kwa kweli (hakuna vitendo vya kuandika)
 *   H. HAKUNA uongo: blocked haitolewi kama PASS
 *
 *   node tools/test_legacy_audit.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  normalizeExportRecord, bestTimestamp, isInvisibleToCreatedAtOrder,
  auditCollection, auditExport, buildVerdict, MAX_SAMPLE_IDS, DATE_FIELDS
} from '../shared/legacy-audit-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const TS = (s) => ({ timestampValue: new Date(s * 1000).toISOString() });
const S = (v) => ({ stringValue: v });

/* ========================== A. usomaji wa usajili ======================== */

{
  const rest = normalizeExportRecord({
    name: 'projects/p/databases/(default)/documents/products/abc123',
    fields: { title: S('Simu'), price: { integerValue: '1500' }, hot: { booleanValue: true }, gone: { nullValue: null } }
  }, 'products');
  ok('usajili: fomu ya REST husomwa', rest.id === 'abc123' && rest.data.title === 'Simu');
  ok('usajili: integerValue hubadilishwa kuwa namba', rest.data.price === 1500);
  ok('usajili: booleanValue na nullValue hushughulikiwa', rest.data.hot === true && rest.data.gone === null);

  const simple = normalizeExportRecord({ id: 'x1', data: { title: 'T' } }, 'services');
  ok('usajili: fomu rahisi ya {id,data} husomwa', simple.id === 'x1' && simple.data.title === 'T');

  const flat = normalizeExportRecord({ id: 'x2', title: 'T', createdAt: '2026-01-01' }, 'drivers');
  ok('usajili: rekodi nyofu husomwa', flat.id === 'x2' && flat.data.title === 'T');
  ok('usajili: `id` haibaki kama uwanja wa data', !('id' in flat.data));

  ok('usajili: vigezo visivyotarajiwa => null (si hitilafu)',
    normalizeExportRecord(null, 'x') === null && normalizeExportRecord('maandishi', 'x') === null);
}

/* ======================== B. upatikanaji wa muda ======================== */

{
  ok('muda: createdAt kwanza', bestTimestamp({ createdAt: '2026-01-01T00:00:00Z' }) === Date.parse('2026-01-01T00:00:00Z'));
  ok('muda: `date` ya zamani hutumiwa kama createdAt haipo',
    bestTimestamp({ date: '2020-01-01T00:00:00Z' }) === Date.parse('2020-01-01T00:00:00Z'));
  ok('muda: `updatedAt` pia hutumiwa', bestTimestamp({ updatedAt: '2021-05-05T00:00:00Z' }) > 0);
  ok('muda: hakuna muda wowote => 0', bestTimestamp({ title: 'x' }) === 0 && bestTimestamp(null) === 0);
  ok('muda: vyanzo vya zamani vimeorodheshwa', DATE_FIELDS.indexOf('createdAt') === 0 && DATE_FIELDS.includes('date') && DATE_FIELDS.includes('updatedAt'));
}

/* ================= C. rekodi zinazopotea kwenye orderBy ================= */

{
  ok('potea: bila createdAt => inapotea', isInvisibleToCreatedAtOrder({ title: 'x' }) === true);
  ok('potea: zenye createdAt => haipotei', isInvisibleToCreatedAtOrder({ createdAt: '2026-01-01' }) === false);
  ok('potea: null si rekodi', isInvisibleToCreatedAtOrder(null) === false);
  ok('potea: createdAt isiyo ya kusomwa => inapotea (sawa na Firestore)',
    isInvisibleToCreatedAtOrder({ createdAt: 'si tarehe' }) === true);
}

/* ========================== D. hesabu kwa mkusanyiko ==================== */

{
  const records = [
    { name: 'p/1', fields: { createdAt: TS(1700000000) } },
    { name: 'p/2', fields: { createdAt: TS(1500000000) } },
    { name: 'p/3', fields: { title: S('zamani') } },
    { name: 'p/4', fields: { date: TS(1400000000) } }
  ];
  const a = auditCollection('products', records);
  ok('hesabu: jumla ni 4', a.total === 4);
  ok('hesabu: 2 zina createdAt', a.withTimestamp === 2);
  ok('hesabu: 2 ni za zamani', a.legacy === 2);
  ok('hesabu: asilimia ni 50%', a.legacyPct === 50);
  ok('hesabu: 1 kati ya za zamani ina muda mwengine (inaweza kurejeshwa)', a.legacyButHasOtherDate === 1);
  ok('hesabu: mfano wa ID huripotiwa', a.sampleLegacyIds.length === 2 && a.sampleLegacyIds.includes('3'));
  ok('hesabu: mkusanyiko tupu ni salama', auditCollection('x', []).total === 0);
  ok('hesabu: si-orodha => tupu (si hitilafu)', auditCollection('x', null).total === 0);
  ok('hesabu: mfano una kiwango (ripoti haibani)', (() => {
    const many = [];
    for (let i = 0; i < MAX_SAMPLE_IDS + 50; i++) many.push({ name: 'x/' + i, fields: { title: S('z') } });
    return auditCollection('x', many).sampleLegacyIds.length === MAX_SAMPLE_IDS;
  })());
}

/* ============================== D2. jumla ============================== */

{
  const audit = auditExport({
    collections: {
      products: [{ name: 'p/1', fields: { createdAt: TS(1700000000) } }, { name: 'p/2', fields: {} }],
      services: [{ name: 's/1', fields: {} }],
      drivers: []
    }
  });
  ok('jumla: mkusanyiko 3 yamepimwa', audit.collections.length === 3);
  ok('jumla: jumla ya rekodi ni 3 (products 2 + services 1 + drivers 0)', audit.totals.total === 3, String(audit.totals.total));
  ok('jumla: za zamani ni 2', audit.totals.legacy === 2);
  ok('jumla: zina muda ni 1', audit.totals.withTimestamp === 1);
  ok('jumla: mkusanyiko zimepangwa kwa jina',
    audit.collections.map(c => c.collection).join(',') === 'drivers,products,services');
  ok('jumla: usajili bila sehemu ya `collections` huruhusiwa',
    auditExport({ products: [{ name: 'p/1', fields: {} }] }).collections.length === 1);
  ok('jumla: usajili tupu => mkusanyiko 0', auditExport(null).collections.length === 0);
}

/* ============================= E. hukumu =============================== */

{
  const clean = buildVerdict({ total: 10, withTimestamp: 10, legacy: 0, legacyButHasOtherDate: 0 }, []);
  ok('hukumu: rekodi zote zina muda => hakuna backup/migration',
    clean.status === 'clean' && clean.needsBackup === false && clean.needsMigration === false && clean.needsApproval === false);

  const empty = buildVerdict({ total: 0, withTimestamp: 0, legacy: 0, legacyButHasOtherDate: 0 }, []);
  ok('hukumu: usajili tupu => hakuna hatua', empty.status === 'empty' && empty.needsBackup === false);

  const partial = buildVerdict({ total: 9, withTimestamp: 4, legacy: 5, legacyButHasOtherDate: 1 }, [
    { collection: 'drivers', legacy: 2 }, { collection: 'products', legacy: 2 }, { collection: 'services', legacy: 1 }
  ]);
  ok('hukumu: sehemu ya zamani => backup + migration + idhini',
    partial.status === 'partial-legacy' && partial.needsBackup === true && partial.needsMigration === true && partial.needsApproval === true);
  ok('hukumu: huorodhesha zinazoweza kurejeshwa bila kubahatisha',
    partial.recoverableWithoutGuessing === 1 && partial.unrecoverableWithoutGuessing === 4);
  ok('hukumu: huonyesha mkusanyiko mkubwa wa tatizo', partial.worstCollection === 'drivers');
  ok('hukumu: ujumbe unasema ANDIKO na IDHINI (si "itaendelea")',
    /ANDIKO/.test(partial.reason) && /IDHINI/.test(partial.reason));

  const all = buildVerdict({ total: 5, withTimestamp: 0, legacy: 5, legacyButHasOtherDate: 0 }, [{ collection: 'products', legacy: 5 }]);
  ok('hukumu: ZOTE za zamani => hali maalum', all.status === 'all-legacy');
  ok('hukumu: bila muda mwengine => UBAHATISHAJI umetajwa',
    /UBAHATISHAJI|bahatisha/i.test(all.reason));

  ok('hukumu: bila vigezo haishindwi', buildVerdict(null, null).status === 'empty');
}

/* ================== F. chombo: self-test na njia zilizozuiwa ============ */

const TOOL = 'tools/verify_legacy_records.mjs';
function runTool(args) {
  try {
    const out = execFileSync(process.execPath, [TOOL, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    return { code: 0, out };
  } catch (e) {
    return { code: (e && typeof e.status === 'number') ? e.status : -1, out: String((e && e.stdout) || '') + String((e && e.stderr) || '') };
  }
}

{
  const st = runTool(['--self-test']);
  ok('chombo: self-test inafaulu (code 0)', st.code === 0, 'code=' + st.code);
  ok('chombo: self-test huhesabu kwa usahihi', /SELF-TEST ya hisabu: IMEFANIKIWA/.test(st.out));
  ok('chombo: self-test huonya wazi kuwa SI data ya production',
    /SI DATA YA PRODUCTION/.test(st.out) && /inathibitisha CHOMBO, si data/.test(st.out));
  ok('chombo: hukiri kuwa haina andiko', /Andiko : HAKUNA/.test(st.out));

  const blockedCases = [
    [['--mode=emulator', '--project=demo-x'], 'emulator'],
    [['--mode=production', '--project=demo-x'], 'production'],
    [['--mode=export', '--file=/tmp/hakuna-hii-faili.json'], 'faili isiyopo'],
    [['--mode=export'], 'faili haijapewa']
  ];
  blockedCases.forEach(([args, label]) => {
    const r = runTool(args);
    ok('chombo: ' + label + ' => IMEZUIWA, si PASS',
      r.code !== 0 && /IMEZUIWA \(SI PASS\)/.test(r.out), 'code=' + r.code);
    ok('chombo: ' + label + ' hukiri kuwa sio uthibitisho wa data',
      /Hii si uthibitisho wa data/.test(r.out));
  });

  const bad = runTool(['--mode=hali-isiyojulikana']);
  ok('chombo: hali isiyojulikana => kosa la msaada (code 2)', bad.code === 2);
}

/* ==================== G. chombo ni kusoma-tu kwa kweli ================== */

{
  const toolSrc = read(TOOL);
  const code = toolSrc
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/\/\/.*$/gm, ' ');
  ok('kusoma-tu: hakuna setDoc/updateDoc/deleteDoc',
    !/\bsetDoc\s*\(/.test(code) && !/\bupdateDoc\s*\(/.test(code) && !/\bdeleteDoc\s*\(/.test(code));
  ok('kusoma-tu: hakuna .set(/.update(/.delete(/.commit(/.batch(',
    !/\.\s*(set|update|delete|commit|batch)\s*\(/.test(code));
  ok('kusoma-tu: hakuna njia ya PATCH/POST/PUT/DELETE',
    !/method\s*:\s*['"](PATCH|POST|PUT|DELETE)['"]/i.test(code));
  ok('kusoma-tu: kila ombi la mtandao ni GET', (() => {
    const methods = code.match(/method\s*:\s*['"]([A-Z]+)['"]/gi) || [];
    return methods.length > 0 && methods.every(m => /GET/i.test(m));
  })());
  ok('kusoma-tu: chombo kina ukaguzi wake mwenyewe', /function assertReadOnly/.test(toolSrc));

  const coreSrc = read('shared/legacy-audit-core.mjs');
  // Maelezo ya moduli yanataja "Firestore" kwa LUGHA ya kueleza — tunapima
  // MSIMBO, kwa hiyo maoni hufutwa kwanza.
  const coreCode = coreSrc
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/\/\/[^\n]*$/gm, ' ');
  ok('kusoma-tu: moduli ya ukaguzi haina mtandao (kwenye msimbo)',
    !/\bfetch\s*\(/.test(coreCode));
  ok('kusoma-tu: moduli ya ukaguzi haina mteja wa Firebase (kwenye msimbo)',
    !/require\s*\(\s*['"]firebase|from\s+['"]firebase/i.test(coreCode) &&
    !/firestore\.(collection|doc|set|update|delete)/i.test(coreCode));
  ok('kusoma-tu: moduli ya ukaguzi haina `.delete(`', !/\.delete\s*\(/.test(coreCode));
}

/* ========================= H. hakuna uongo ============================= */

{
  const toolSrc = read(TOOL);
  // Kumbuka: lebo ya kukatalia ni "IMEZUIWA (SI PASS)" — yenewe lina neno
  // "PASS". Kinachopimwa ni kwamba tathmini iliyozuiwa HAITOA HUKUMU.
  const blockedRun = runTool(['--mode=emulator', '--project=demo-x']);
  ok('uongo: tathmini iliyozuiwa HAITOE hukumu ya "imefaulu"',
    !/HUKUMU:/.test(blockedRun.out) && !/Backup inahitajika : NDIYO/.test(blockedRun.out),
    blockedRun.out.slice(-200));
  ok('uongo: tathmini iliyozuiwa hujitangaza kuwa SI PASS',
    /IMEZUIWA \(SI PASS\)/.test(blockedRun.out) && /Hii si uthibitisho wa data/.test(blockedRun.out));
  ok('uongo: majaribio ya fixture yameandikwa wazi kuwa SI production',
    /SI DATA YA PRODUCTION/.test(toolSrc) && /FIXTURE/.test(toolSrc));
  ok('uongo: hukumu haisemi "itaendelea" wakati migration inahitajika',
    !/needsMigration:\s*true[\s\S]{0,80}needsApproval:\s*false/.test(read('shared/legacy-audit-core.mjs')));
  ok('uongo: chombo haina njia ya kuandika hata kwa bahati',
    !/GOOGLE_APPLICATION_CREDENTIALS[\s\S]{0,400}(write|Write)/.test(toolSrc));
}

console.log(`\nLEGACY AUDIT (READ-ONLY): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
