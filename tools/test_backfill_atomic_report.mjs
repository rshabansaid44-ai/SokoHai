#!/usr/bin/env node
/* [REVIEW 2026-12-28 #2] tools/test_backfill_atomic_report.mjs
 *
 * Proves atomic report persistence in writeReportVerified:
 * temp-file write + fsync in the same directory, re-read/validate,
 * verified backup to <path>.bak, atomic rename, final hash check.
 * Every failure scenario must leave the previous report intact.
 * Faults are injected through the io surface (delegating wrappers around
 * the real fs) — no database, no network.
 *
 * Atomicity honesty: same-directory rename is atomic on POSIX; the
 * backup/restore path covers filesystems where rename cannot replace.
 * Directory-entry durability after OS crash is NOT claimed (no dir fsync).
 *
 * Run: node tools/test_backfill_atomic_report.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { writeReportVerified, executeWithReport, validateReport } from './backfill_createdat.mjs';

let passed = 0, failed = 0;
const ok = (name, cond, extra) => {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  — ' + extra : '')); }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skh-atomic-'));
const rp = path.join(tmp, 'report.json');
const change = (id) => ({
  id, reason: 'missing-createdAt', source: 'createTime',
  oldCreatedAtPresent: false, oldCreatedAt: null, oldKind: 'absent',
  newCreatedAt: '2024-01-02T00:00:00.000Z',
  rollback: { action: 'delete-field', field: 'createdAt' }
});
const mkReport = (ids, extra) => Object.assign({
  project: 'demo-sokohai', mode: 'apply', collections: {
    products: { summary: { total: ids.length, set: ids.length }, changes: ids.map(change) }
  }
}, extra || {});
const sha = (p) => createHash('sha256').update(fs.readFileSync(p, 'utf8'), 'utf8').digest('hex');
const validOnDisk = (p) => { try { return validateReport(JSON.parse(fs.readFileSync(p, 'utf8'))).ok; } catch (_) { return false; } };
const leftovers = () => fs.readdirSync(tmp).filter(f => f.includes('.tmp-') || f.includes('.bak-'));

/** Real-fs delegating io with optional fault overrides. */
function wrapIo(over) {
  return Object.assign({
    writeFileSync: (...a) => fs.writeFileSync(...a),
    readFileSync: (...a) => fs.readFileSync(...a),
    openSync: (...a) => fs.openSync(...a),
    writeSync: (...a) => fs.writeSync(...a),
    fsyncSync: (...a) => fs.fsyncSync(...a),
    closeSync: (...a) => fs.closeSync(...a),
    renameSync: (...a) => fs.renameSync(...a),
    existsSync: (...a) => fs.existsSync(...a),
    unlinkSync: (...a) => fs.unlinkSync(...a)
  }, over || {});
}

/* ---- 1) initial report creation ---------------------------------------- */
const w1 = writeReportVerified(rp, mkReport(['a']));
ok('initial creation: file exists and validates', validOnDisk(rp));
ok('initial creation: no backup (nothing to back up)', w1.backupPath === null && !fs.existsSync(rp + '.bak'));
ok('initial creation: sha256 matches on-disk bytes', w1.sha256 === sha(rp));
ok('initial creation: no temp leftovers', leftovers().length === 0, leftovers().join(','));
const v1sha = sha(rp);

/* ---- 2) normal progress update (backup created, content replaced) ------ */
const w2 = writeReportVerified(rp, mkReport(['a', 'b']));
ok('progress update: new content in place + valid', validOnDisk(rp) && JSON.parse(fs.readFileSync(rp, 'utf8')).collections.products.changes.length === 2);
ok('progress update: previous report preserved as .bak (v1 hash)', fs.existsSync(rp + '.bak') && sha(rp + '.bak') === v1sha);
ok('progress update: sha changed', w2.sha256 !== v1sha && w2.sha256 === sha(rp));

/* ---- 3) invalid report object: verify fails, destination untouched ----- */
const beforeInvalid = sha(rp);
let eInvalid = null;
try { writeReportVerified(rp, { collections: { products: { summary: { set: 99 }, changes: [] } } }); } catch (e) { eInvalid = e; }
ok('invalid report throws REPORT-VERIFY-FAILED', !!eInvalid && eInvalid.code === 'REPORT-VERIFY-FAILED', eInvalid && eInvalid.message);
ok('invalid report: destination bytes unchanged', sha(rp) === beforeInvalid);
ok('invalid report: no temp leftovers', leftovers().length === 0, leftovers().join(','));

/* ---- 4) disk write failure (open throws ENOSPC): dest intact ------------ */
const ioNoSpace = wrapIo({ openSync: () => { throw new Error('ENOSPC: no space left'); } });
let eWrite = null;
try { writeReportVerified(rp, mkReport(['x']), ioNoSpace); } catch (e) { eWrite = e; }
ok('disk-write failure throws REPORT-WRITE-FAILED', !!eWrite && eWrite.code === 'REPORT-WRITE-FAILED', eWrite && eWrite.message);
ok('disk-write failure: destination intact', sha(rp) === beforeInvalid && validOnDisk(rp));
ok('disk-write failure: no temp leftovers', leftovers().length === 0, leftovers().join(','));

/* ---- 5) rename failure on replace: backup restore keeps original ------- */
const realRename = fs.renameSync;
const ioRenameFailDest = wrapIo({
  renameSync: (from, to) => { if (path.resolve(to) === path.resolve(rp)) throw new Error('EPERM: rename refused (simulated)'); return realRename(from, to); }
});
let eRename = null;
try { writeReportVerified(rp, mkReport(['y']), ioRenameFailDest); } catch (e) { eRename = e; }
ok('rename failure throws REPORT-WRITE-FAILED', !!eRename && eRename.code === 'REPORT-WRITE-FAILED', eRename && eRename.message);
ok('rename failure: original report content preserved', validOnDisk(rp) && JSON.parse(fs.readFileSync(rp, 'utf8')).collections.products.changes.length === 2);
ok('rename failure: no temp leftovers', leftovers().length === 0, leftovers().join(','));

/* ---- 6) interruption simulation: crash after partial temp write -------- */
const ioCrash = wrapIo({
  fsyncSync: (fd) => { fs.closeSync(fd); throw new Error('simulated process kill during fsync'); }
});
let eCrash = null;
try { writeReportVerified(rp, mkReport(['z']), ioCrash); } catch (e) { eCrash = e; }
ok('interrupted write throws (not silent)', !!eCrash && eCrash.code === 'REPORT-WRITE-FAILED', eCrash && eCrash.message);
ok('interrupted write: destination still valid v2', validOnDisk(rp) && JSON.parse(fs.readFileSync(rp, 'utf8')).collections.products.changes.length === 2);
/* stale temp from a hard kill (no cleanup ran) must not break recovery */
fs.writeFileSync(path.join(tmp, '.report.json.tmp-stale'), '{"collections":');
const wRec = writeReportVerified(rp, mkReport(['a', 'b', 'c']));
ok('recovery after interruption: next write succeeds + valid', validOnDisk(rp) && JSON.parse(fs.readFileSync(rp, 'utf8')).collections.products.changes.length === 3 && wRec.sha256 === sha(rp));

/* ---- 7) executeWithReport: progress persists each step; failure keeps
          last good on-disk state ----------------------------------------- */
let ioFault = null;
const ioToggle = wrapIo({
  openSync: (...a) => { if (ioFault) throw new Error('injected fault'); return fs.openSync(...a); }
});
let persistCount = 0;
const report7 = mkReport(['p1']);
const execRes = await executeWithReport(rp, report7, async (persist) => {
  await persist(); persistCount++;
  report7.collections.products.changes.push(change('p2'));
  report7.collections.products.summary.set = 2;
  await persist(); persistCount++;
  ioFault = true; // next persist (final + error-path) will fail at temp write
  try { await persist(); } catch (e) { report7.persistError = e.code; }
  ioFault = false;
  return { done: true };
}, ioToggle);
ok('executeWithReport completed with per-batch persists', persistCount === 2 && execRes.result.done === true);
ok('executeWithReport: on-disk report is the last GOOD persisted state (2 changes, valid)', validOnDisk(rp) && JSON.parse(fs.readFileSync(rp, 'utf8')).collections.products.changes.length === 2);
ok('executeWithReport: .bak holds the previous good state before final write (2 changes, valid)', validOnDisk(rp + '.bak') && JSON.parse(fs.readFileSync(rp + '.bak', 'utf8')).collections.products.changes.length === 2);

console.log(`\nBACKFILL ATOMIC REPORT TESTS: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
