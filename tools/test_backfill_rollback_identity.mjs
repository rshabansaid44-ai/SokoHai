#!/usr/bin/env node
/* [REVIEW 2026-12-28 #2] tools/test_backfill_rollback_identity.mjs
 *
 * Proves a rollback report can only be executed against the project it
 * was generated for: checkRollbackProjectIdentity unit cases + CLI
 * spawns that must BLOCK (exit 2) on mismatch/missing project BEFORE
 * any Firebase import. No override flag exists (default deny).
 *
 * Run: node tools/test_backfill_rollback_identity.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkRollbackProjectIdentity, validateReport } from './backfill_createdat.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const ok = (name, cond, extra) => {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  — ' + extra : '')); }
};
const change = {
  id: 'd1', reason: 'missing-createdAt', source: 'createTime',
  oldCreatedAtPresent: false, oldCreatedAt: null, oldKind: 'absent',
  newCreatedAt: '2024-01-02T00:00:00.000Z',
  rollback: { action: 'delete-field', field: 'createdAt' }
};
const reportWith = (project) => ({
  project, mode: 'apply',
  collections: { products: { summary: { total: 1, set: 1 }, changes: [change] } }
});

/* ---- unit: identity decisions ------------------------------------------ */
ok('match -> ok', checkRollbackProjectIdentity(reportWith('proj-a'), 'proj-a').ok === true);
const mis = checkRollbackProjectIdentity(reportWith('proj-a'), 'proj-b');
ok('mismatch -> blocked (project-mismatch)', mis.ok === false && mis.reason === 'project-mismatch', JSON.stringify(mis));
ok('missing report project -> blocked', checkRollbackProjectIdentity(reportWith(undefined), 'proj-a').reason === 'missing-project');
ok('empty report project -> blocked', checkRollbackProjectIdentity(reportWith('  '), 'proj-a').reason === 'missing-project');
ok('null report project -> blocked', checkRollbackProjectIdentity(reportWith(null), 'proj-a').reason === 'missing-project');
ok('missing target project -> blocked', checkRollbackProjectIdentity(reportWith('proj-a'), null).reason === 'missing-target-project');
ok('empty target project -> blocked', checkRollbackProjectIdentity(reportWith('proj-a'), '').reason === 'missing-target-project');
ok('non-object report -> blocked', checkRollbackProjectIdentity('nope', 'proj-a').reason === 'report-not-object');
ok('null report -> blocked', checkRollbackProjectIdentity(null, 'proj-a').reason === 'report-not-object');
ok('numeric report project -> blocked (missing-project)', checkRollbackProjectIdentity(reportWith(42), '42').reason === 'missing-project');

/* ---- fixtures are themselves structurally valid ------------------------- */
ok('fixture report passes validateReport', validateReport(reportWith('proj-a')).ok === true);

/* ---- CLI spawns: BLOCKED before Firebase import -------------------------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skh-rollback-id-'));
const writeJson = (name, obj) => { const p = path.join(tmp, name); fs.writeFileSync(p, JSON.stringify(obj, null, 2)); return p; };
function spawn(args) {
  const env = { ...process.env };
  delete env.FIRESTORE_EMULATOR_HOST;
  delete env.GCLOUD_PROJECT;
  return spawnSync('node', [path.join(ROOT, 'tools', 'backfill_createdat.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', env });
}
const mismatchReport = writeJson('mismatch.json', reportWith('proj-a'));
const cliMis = spawn(['--rollback', mismatchReport, '--project', 'proj-b', '--report', path.join(tmp, 'rb.json')]);
ok('CLI mismatch exits 2', cliMis.status === 2, 'status=' + cliMis.status + ' err=' + String(cliMis.stderr || '').slice(0, 300));
ok('CLI mismatch names project identity failure', /project identity|project-mismatch/i.test(String(cliMis.stderr || '')));
ok('CLI mismatch blocked BEFORE firebase-admin import', !/firebase-admin not found/.test(String(cliMis.stderr || '')));
ok('CLI mismatch wrote NO rollback report', !fs.existsSync(path.join(tmp, 'rb.json')));

const noProjReport = writeJson('noproj.json', (() => { const r = reportWith('x'); delete r.project; return r; })());
const cliNoProj = spawn(['--rollback', noProjReport, '--project', 'proj-a', '--report', path.join(tmp, 'rb2.json')]);
ok('CLI missing-project report exits 2', cliNoProj.status === 2, 'status=' + cliNoProj.status);
ok('CLI missing-project blocked as missing-project', /missing-project|identity/.test(String(cliNoProj.stderr || '')), String(cliNoProj.stderr || '').slice(0, 300));
ok('CLI missing-project wrote NO rollback report', !fs.existsSync(path.join(tmp, 'rb2.json')));

const garbageReport = path.join(tmp, 'garbage.json');
fs.writeFileSync(garbageReport, '{not json');
const cliGarbage = spawn(['--rollback', garbageReport, '--project', 'proj-a']);
ok('CLI malformed rollback JSON exits 2', cliGarbage.status === 2);
ok('CLI malformed JSON blocked before firebase import', !/firebase-admin not found/.test(String(cliGarbage.stderr || '')));

console.log(`\nBACKFILL ROLLBACK IDENTITY TESTS: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
