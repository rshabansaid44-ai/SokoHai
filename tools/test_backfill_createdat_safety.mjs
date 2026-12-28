#!/usr/bin/env node
/* [REVIEW 2026-12-28] tools/test_backfill_createdat_safety.mjs
 *
 * Proves the hardened backfill safety contract WITHOUT any database:
 *   - oldCreatedAtPresent distinguishes missing field from explicit null
 *     (rollback = delete-field vs set-field null respectively)
 *   - writeReportVerified writes, re-reads, validates, and hashes the report
 *   - executeWithReport NEVER calls applyFn when the report cannot be
 *     written/verified (report-before-write: zero writes on report failure)
 *   - applyChanges persists per-batch progress and records batch failures
 *     instead of swallowing them (failure state survives for resume/rollback)
 *   - CLI guard: --apply without --report exits 2 BEFORE any Firebase import
 *
 * Run: node tools/test_backfill_createdat_safety.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  serializeOldValue, buildChangeRecord, validateReport,
  writeReportVerified, applyChanges, executeWithReport, planBackfillEntry
} from './backfill_createdat.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const ok = (name, cond, extra) => {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  — ' + extra : '')); }
};
const NOW = Date.UTC(2026, 11, 28);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skh-backfill-safety-'));

/* ---- 1) serializeOldValue: missing vs explicit null vs invalid ---------- */
ok('missing (undefined) -> present:false', serializeOldValue(undefined).present === false);
const nullSer = serializeOldValue(null);
ok('explicit null -> present:true kind:null', nullSer.present === true && nullSer.kind === 'null' && nullSer.value === null);
const badSer = serializeOldValue('garbage');
ok('invalid string -> present:true raw preserved', badSer.present === true && badSer.kind === 'raw' && badSer.value === 'garbage');

/* ---- 2) buildChangeRecord rollback actions ------------------------------ */
const planFor = (data) => planBackfillEntry({ id: 'd1', data, createTimeMs: Date.UTC(2024, 0, 2) }, NOW);
const recMissing = buildChangeRecord(planFor({}), { id: 'd1', data: {} });
ok('missing createdAt -> rollback delete-field', recMissing.oldCreatedAtPresent === false && recMissing.rollback.action === 'delete-field', JSON.stringify(recMissing.rollback));
const recNull = buildChangeRecord(planFor({ createdAt: null }), { id: 'd1', data: { createdAt: null } });
ok('explicit null createdAt -> rollback set-field null (not delete)', recNull.oldCreatedAtPresent === true && recNull.rollback.action === 'set-field' && recNull.rollback.kind === 'null' && recNull.rollback.value === null, JSON.stringify(recNull.rollback));
const recInvalid = buildChangeRecord(planFor({ createdAt: 'garbage' }), { id: 'd1', data: { createdAt: 'garbage' } });
ok('invalid createdAt -> rollback set-field restores garbage', recInvalid.rollback.action === 'set-field' && recInvalid.rollback.value === 'garbage');

/* ---- 3) validateReport --------------------------------------------------- */
const goodReport = { collections: { products: { summary: { set: 1 }, changes: [recMissing] } } };
ok('validateReport accepts well-formed report', validateReport(goodReport).ok === true);
const badReport = { collections: { products: { summary: { set: 2 }, changes: [recMissing] } } };
ok('validateReport rejects summary/changes mismatch', validateReport(badReport).ok === false);

/* ---- 4) writeReportVerified: success path hashes + rereads -------------- */
const rp = path.join(tmp, 'plan.json');
const w = writeReportVerified(rp, goodReport);
const onDisk = fs.readFileSync(rp, 'utf8');
ok('writeReportVerified sha256 matches file bytes', w.sha256 === createHash('sha256').update(onDisk, 'utf8').digest('hex'));
ok('report on disk is valid JSON with rollback recipes', validateReport(JSON.parse(onDisk)).ok === true);

/* ---- 5) executeWithReport: report-write failure -> ZERO writes ---------- */
let applyCalled = false;
const failingIo = {
  writeFileSync() { throw new Error('ENOSPC: no space'); },
  readFileSync: fs.readFileSync.bind(fs)
};
let threw = null;
try {
  await executeWithReport(path.join(tmp, 'never.json'), goodReport, async () => { applyCalled = true; }, failingIo);
} catch (e) { threw = e; }
ok('report-write failure throws REPORT-WRITE-FAILED', !!threw && threw.code === 'REPORT-WRITE-FAILED', threw && threw.message);
ok('applyFn NEVER called when report write fails (zero writes)', applyCalled === false);

/* ---- 6) applyChanges: progress + failure persistence (fake db) ---------- */
function fakeDb(failOnCommit) {
  const db = { commits: 0, applied: [], failOnCommit };
  db.collection = (col) => ({ doc: (id) => ({ id, col }) });
  db.batch = () => {
    const ops = [];
    return {
      update(ref, patch) { ops.push({ ref, patch }); },
      async commit() {
        db.commits++;
        if (db.commits === failOnCommit) throw new Error('commit boom (simulated)');
        for (const o of ops) db.applied.push(o.ref.id);
      }
    };
  };
  return db;
}
const five = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }));
const progress = [];
const db = fakeDb(2); // second batch commit fails
const res = await applyChanges(db, 'products', five, {
  batchSize: 2,
  onBatchCommitted: async (b) => { progress.push(b.index); }
});
ok('batch 1 committed and reported via onBatchCommitted', progress.length === 1 && progress[0] === 0, JSON.stringify(progress));
ok('failure recorded with batch index + ids (not swallowed)', res.failures.length === 1 && res.failures[0].batchIndex === 1 && res.failures[0].ids.join(',') === 'c,d', JSON.stringify(res.failures));
ok('only batch-1 ids applied when batch 2 fails', res.applied.join(',') === 'a,b' && db.applied.join(',') === 'a,b', db.applied.join(','));

/* ---- 7) CLI guard: --apply without --report refuses BEFORE Firebase ----- */
const cli = spawnSync('node', [
  path.join(ROOT, 'tools', 'backfill_createdat.mjs'),
  '--apply', '--allow-production-read', '--allow-production-write', '--project', 'demo-x'
], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: '' } });
ok('CLI --apply without --report exits 2', cli.status === 2, 'status=' + cli.status);
ok('CLI refusal mentions --report requirement', /--report/.test(String(cli.stderr || '')));
ok('CLI refusal happens BEFORE firebase-admin import', !/firebase-admin not found/.test(String(cli.stderr || '')));

console.log(`\nBACKFILL SAFETY TESTS: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
