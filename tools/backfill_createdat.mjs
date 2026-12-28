#!/usr/bin/env node
/* [FORENSIC DELIVERY 2026-12-28] tools/backfill_createdat.mjs
 * ============================================================================
 * Idempotent createdAt backfill for legacy listing documents.
 *
 * WHY: Firestore `orderBy("createdAt","desc")` silently EXCLUDES documents
 * that have no createdAt field. The feed now sweeps those documents
 * exhaustively (shared/feed-query-core.mjs), but the permanent cure is to
 * give every legacy document a valid createdAt so the ordered path alone
 * finds it. This script performs exactly that repair — nothing else.
 *
 * SAFETY (all enforced in code, not just documented):
 *   - Default is DRY-RUN: writes are monkey-patched to throw unless
 *     --apply is passed. A dry run cannot write even if main() has a bug.
 *   - Production writes additionally require --allow-production-write and
 *     an explicit --project. The emulator path needs neither production
 *     flag (FIRESTORE_EMULATOR_HOST set).
 *   - Idempotent: a document with a VALID createdAt is never touched.
 *     Re-running after a successful apply plans zero changes.
 *   - Patch-only writes: `update({ createdAt: <value> })` — no other field
 *     is read for writing or modified. No setDoc/overwrite anywhere.
 *   - REPORT-BEFORE-WRITE (hardened 2026-12-28 review): --apply REFUSES to
 *     run without --report <path>. The full plan (per-doc old value summary
 *     + rollback action) is written, re-read and validated BEFORE the first
 *     write; if writing/verifying the report fails, ZERO writes happen.
 *     Progress (per-batch commits) and any failure state are persisted back
 *     into the same report file as the run proceeds, so a part-failed run
 *     is resumable/auditable instead of silent. The report doubles as the
 *     rollback recipe: `oldCreatedAtPresent` distinguishes a missing field
 *     from an explicit null; rollback = set-field old value, or delete the
 *     field where it was absent. `--rollback <planReport>` executes that
 *     inverse plan under the same report-before-write discipline.
 *   - EMULATOR GUARD [REVIEW 2026-12-28 #2]: FIRESTORE_EMULATOR_HOST is
 *     parsed strictly. Only loopback hosts (localhost, 127.0.0.0/8, ::1)
 *     with a valid port count as emulator. A remote/untrusted host is
 *     treated as PRODUCTION (all prod interlocks apply); a MALFORMED value
 *     fails closed (exit 2) before any Firebase client — never guessed.
 *   - ATOMIC REPORT PERSISTENCE [REVIEW #2]: reports are written to a temp
 *     file in the same directory, fsynced, re-read and validated, the
 *     previous report is backed up to <report>.bak, then an atomic rename
 *     replaces it. Any failure leaves the previous report intact.
 *     Limitation: rename atomicity holds on POSIX same-filesystem; on
 *     Windows a rename failure triggers backup-restore instead of a
 *     partial write. Directory-entry durability after OS crash is not
 *     guaranteed (no dir fsync) — file CONTENTS are fsynced pre-rename.
 *   - ROLLBACK PROJECT IDENTITY [REVIEW #2]: --rollback verifies the
 *     report's `project` equals the target (--project/GCLOUD_PROJECT)
 *     BEFORE any Firebase client starts. Missing/mismatched project =
 *     BLOCKED. There is deliberately NO override flag (default deny).
 *
 * Value source priority for a document that needs backfill:
 *   1. valid `updatedAt` on the document (same instant semantics the feed
 *      already uses for display ordering), else
 *   2. the document's Firestore createTime (Admin SDK metadata — always
 *      present on real documents), else
 *   3. SKIP with a warning (counted in the report; never invents a date).
 *
 * Usage:
 *   Emulator : FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 \
 *              node tools/backfill_createdat.mjs --report plan.json
 *   Prod dry : node tools/backfill_createdat.mjs --allow-production-read \
 *              --project <id> --report plan.json
 *   Prod apply (OWNER APPROVAL REQUIRED, backup first; --report REQUIRED):
 *              node tools/backfill_createdat.mjs --allow-production-read \
 *              --allow-production-write --apply --project <id> \
 *              --report applied.json
 *   Rollback (dry-run default; --apply also requires --report):
 *              node tools/backfill_createdat.mjs --rollback applied.json \
 *              --report rollback-plan.json [--apply ...same prod flags]
 *
 * The pure decision helpers (parseTimestampMs / isValidCreatedAt /
 * planBackfillEntry / planBackfill) are exported for
 * tools/test_backfill_createdat_plan.mjs and import nothing Firebase.
 * ============================================================================ */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const DEFAULT_COLLECTIONS = ['products', 'services', 'drivers'];
const MIN_VALID_MS = Date.UTC(2000, 0, 1); // anything earlier is treated as bogus
const FUTURE_SLACK_MS = 366 * 86400000;     // tolerate clock skew up to ~1 year

function numToMs(n) {
  if (!Number.isFinite(n)) return null;
  if (n <= 0) return null;
  // Heuristic: >1e12 is already ms; otherwise treat as seconds.
  return n > 1e12 ? n : n * 1000;
}

/**
 * Parse the many shapes a createdAt/updatedAt can take in this database
 * (ISO string, epoch number, Firestore Timestamp-like objects, Date)
 * into epoch milliseconds, or null when unparseable/bogus.
 * `nowMs` is injectable for deterministic tests.
 */
export function parseTimestampMs(value, nowMs) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  let ms = null;
  if (value == null) return null;
  if (value instanceof Date) ms = value.getTime();
  else if (typeof value === 'number') ms = numToMs(value);
  else if (typeof value === 'string') {
    const t = value.trim();
    if (!t) return null;
    const asNum = Number(t);
    if (/^\d+$/.test(t) && Number.isFinite(asNum) && asNum > 0) ms = numToMs(asNum);
    else { const p = Date.parse(t); ms = Number.isFinite(p) ? p : null; }
  } else if (typeof value === 'object') {
    const sec = value._seconds != null ? value._seconds : value.seconds;
    const nsec = value._nanoseconds != null ? value._nanoseconds : value.nanoseconds;
    if (Number.isFinite(Number(sec))) ms = Number(sec) * 1000 + Math.floor(Number(nsec || 0) / 1e6);
    else if (typeof value.toDate === 'function') { const d = value.toDate(); ms = d instanceof Date ? d.getTime() : null; }
    else if (typeof value.toMillis === 'function') { const mm = value.toMillis(); ms = Number.isFinite(Number(mm)) ? Number(mm) : null; }
  }
  if (ms == null || !Number.isFinite(ms)) return null;
  if (ms < MIN_VALID_MS || ms > now + FUTURE_SLACK_MS) return null;
  return ms;
}

export function isValidCreatedAt(value, nowMs) {
  return parseTimestampMs(value, nowMs) != null;
}

function toIso(ms) { return new Date(ms).toISOString(); }

/**
 * Decide what to do with one document.
 * @param {{id:string, data?:object, createTimeMs?:number|null}} entry
 * @returns {{id:string, action:'skip'|'set', reason:string, source?:string,
 *            newCreatedAt?:string, oldCreatedAtPresent:boolean}}
 */
export function planBackfillEntry(entry, nowMs) {
  const e = entry || {};
  const data = e.data || {};
  const hasField = Object.prototype.hasOwnProperty.call(data, 'createdAt') && data.createdAt != null;
  if (isValidCreatedAt(data.createdAt, nowMs)) {
    return { id: e.id, action: 'skip', reason: 'valid-createdAt', oldCreatedAtPresent: true };
  }
  const fromUpdated = parseTimestampMs(data.updatedAt, nowMs);
  if (fromUpdated != null) {
    return { id: e.id, action: 'set', reason: hasField ? 'invalid-createdAt' : 'missing-createdAt', source: 'updatedAt', newCreatedAt: toIso(fromUpdated), oldCreatedAtPresent: hasField };
  }
  const fromCreate = Number.isFinite(Number(e.createTimeMs)) ? Number(e.createTimeMs) : null;
  if (fromCreate != null && fromCreate >= MIN_VALID_MS && fromCreate <= (Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()) + FUTURE_SLACK_MS) {
    return { id: e.id, action: 'set', reason: hasField ? 'invalid-createdAt' : 'missing-createdAt', source: 'createTime', newCreatedAt: toIso(fromCreate), oldCreatedAtPresent: hasField };
  }
  return { id: e.id, action: 'skip', reason: hasField ? 'invalid-createdAt-unfixable' : 'missing-createdAt-unfixable', oldCreatedAtPresent: hasField };
}

/**
 * Plan a whole collection snapshot. Pure + deterministic (sorted by id).
 * @param {Array<{id:string, data?:object, createTimeMs?:number|null}>} entries
 */
export function planBackfill(entries, nowMs) {
  const list = (Array.isArray(entries) ? entries : []).slice().sort((a, b) => String(a.id) < String(b.id) ? -1 : 1);
  const plans = list.map(e => planBackfillEntry(e, nowMs));
  const summary = { total: plans.length, set: 0, skipValid: 0, skipUnfixable: 0, byReason: {} };
  for (const p of plans) {
    summary.byReason[p.reason] = (summary.byReason[p.reason] || 0) + 1;
    if (p.action === 'set') summary.set++;
    else if (p.reason === 'valid-createdAt') summary.skipValid++;
    else summary.skipUnfixable++;
  }
  return { plans, summary };
}

/** Apply plans to plain data objects in memory (test/simulator use). Returns new objects. */
export function applyPlansInMemory(docsById, plans) {
  const out = new Map();
  for (const [id, data] of docsById.entries()) out.set(id, Object.assign({}, data));
  for (const p of plans || []) {
    if (p.action === 'set' && out.has(p.id)) out.get(p.id).createdAt = p.newCreatedAt;
  }
  return out;
}

/* ------------------------------------------------- report / rollback core
 * Pure + injectable helpers (no Firebase imports) so the safety contract can
 * be unit-tested without a database: see tools/test_backfill_createdat_safety.mjs.
 */

/** Serialize a pre-existing createdAt value for the report. Distinguishes
 *  absent (present=false) from explicit null (present=true, kind='null'). */
export function serializeOldValue(value) {
  if (value === undefined) return { present: false };
  if (value === null) return { present: true, kind: 'null', value: null };
  const ms = parseTimestampMs(value);
  if (ms != null) return { present: true, kind: 'iso', value: toIso(ms) };
  if (value && typeof value === 'object' && (value._seconds != null || value.seconds != null)) {
    return { present: true, kind: 'timestamp', value: { seconds: Number(value._seconds != null ? value._seconds : value.seconds), nanoseconds: Number(value._nanoseconds != null ? value._nanoseconds : (value.nanoseconds || 0)) } };
  }
  try { return { present: true, kind: 'raw', value: JSON.parse(JSON.stringify(value)) }; }
  catch (e) { return { present: true, kind: 'raw', value: String(value) }; }
}

/** One report change record: forward value + exact inverse (rollback) action. */
export function buildChangeRecord(plan, entry) {
  const data = (entry && entry.data) || {};
  const has = Object.prototype.hasOwnProperty.call(data, 'createdAt');
  const ser = serializeOldValue(has ? data.createdAt : undefined);
  return {
    id: plan.id,
    reason: plan.reason,
    source: plan.source || null,
    oldCreatedAtPresent: ser.present,
    oldCreatedAt: ser.present ? ser.value : null,
    oldKind: ser.present ? ser.kind : 'absent',
    newCreatedAt: plan.newCreatedAt || null,
    rollback: ser.present
      ? { action: 'set-field', field: 'createdAt', kind: ser.kind, value: ser.value }
      : { action: 'delete-field', field: 'createdAt' }
  };
}

/** Structural validation of a plan/rollback report. Returns {ok, errors}. */
export function validateReport(report) {
  const errors = [];
  if (!report || typeof report !== 'object') return { ok: false, errors: ['report is not an object'] };
  const cols = report.collections;
  if (!cols || typeof cols !== 'object') return { ok: false, errors: ['report.collections missing'] };
  for (const col of Object.keys(cols)) {
    const c = cols[col] || {};
    if (!Array.isArray(c.changes)) { errors.push(col + ': changes[] missing'); continue; }
    if (c.summary && Number.isFinite(Number(c.summary.set)) && Number(c.summary.set) !== c.changes.length) {
      errors.push(col + ': summary.set (' + c.summary.set + ') != changes.length (' + c.changes.length + ')');
    }
    c.changes.forEach((ch, i) => {
      if (!ch || typeof ch.id !== 'string') errors.push(col + '[' + i + ']: id missing');
      if (!ch.rollback || (ch.rollback.action !== 'set-field' && ch.rollback.action !== 'delete-field')) errors.push(col + '[' + i + '] (' + (ch && ch.id) + '): rollback action invalid');
      if (!ch.rollback || ch.rollback.field !== 'createdAt') errors.push(col + '[' + i + '] (' + (ch && ch.id) + '): rollback field must be createdAt');
      if (typeof ch.oldCreatedAtPresent !== 'boolean') errors.push(col + '[' + i + '] (' + (ch && ch.id) + '): oldCreatedAtPresent must be boolean');
    });
  }
  return { ok: errors.length === 0, errors };
}

/* ------------------------------------------- emulator host guard (#2)
 * FIRESTORE_EMULATOR_HOST must be parsed, never boolean-checked: any
 * non-empty string used to count as "emulator", which would let a remote
 * host silently take the no-interlocks path. Fail closed on malformed.
 */

/** Strictly parse FIRESTORE_EMULATOR_HOST ("host:port" or "[ipv6]:port"). */
export function parseEmulatorHost(raw) {
  const bad = (reason) => ({ present: true, valid: false, loopback: false, host: null, port: null, reason });
  if (raw == null || raw === '') return { present: false, valid: true, loopback: false, host: null, port: null, reason: 'not-set' };
  if (typeof raw !== 'string') return bad('not-a-string');
  if (raw !== raw.trim() || /\s/.test(raw)) return bad('whitespace');
  let host, portStr;
  if (raw.startsWith('[')) {
    const m = raw.match(/^\[([^\]]+)\]:(.+)$/);
    if (!m) return bad('malformed-bracketed-host');
    host = m[1]; portStr = m[2];
  } else {
    const idx = raw.lastIndexOf(':');
    if (idx < 0) return bad('missing-port');
    if (raw.indexOf(':') !== idx) return bad('unbracketed-ipv6');
    host = raw.slice(0, idx); portStr = raw.slice(idx + 1);
    if (!host) return bad('missing-host');
  }
  if (!/^\d+$/.test(portStr)) return bad('bad-port');
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return bad('bad-port');
  const h = host.toLowerCase();
  let loopback = false;
  if (h === 'localhost' || h === '::1') loopback = true;
  else {
    const m = h.match(/^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (m && m.slice(1).every(o => Number(o) <= 255)) loopback = true;
  }
  return { present: true, valid: true, loopback, host, port, reason: loopback ? 'loopback' : 'remote' };
}

/** Classify the emulator env var. Untrusted remote => production path. */
export function resolveEnvironment(rawEnv) {
  const parsed = parseEmulatorHost(rawEnv);
  if (!parsed.present) return { emu: false, mode: 'production', malformed: false, remote: false, parsed };
  if (!parsed.valid) return { emu: false, mode: 'blocked-malformed', malformed: true, remote: false, parsed };
  if (parsed.loopback) return { emu: true, mode: 'emulator', malformed: false, remote: false, parsed };
  return { emu: false, mode: 'production-remote-host', malformed: false, remote: true, parsed };
}

/* ------------------------------------- rollback project identity (#2)
 * A rollback report is a recipe for MUTATING a specific project. Running
 * it against a different --project would restore createdAt values into
 * the wrong database. Identity is therefore checked before any client
 * exists; there is deliberately no override flag (default deny).
 */
export function checkRollbackProjectIdentity(report, targetProject) {
  const rp = report && typeof report === 'object' && typeof report.project === 'string' ? report.project.trim() : '';
  const tp = typeof targetProject === 'string' ? targetProject.trim() : '';
  const base = { reportProject: rp || null, targetProject: tp || null };
  if (!report || typeof report !== 'object') return Object.assign({ ok: false, reason: 'report-not-object' }, base);
  if (!rp) return Object.assign({ ok: false, reason: 'missing-project' }, base);
  if (!tp) return Object.assign({ ok: false, reason: 'missing-target-project' }, base);
  if (rp !== tp) return Object.assign({ ok: false, reason: 'project-mismatch' }, base);
  return Object.assign({ ok: true, reason: 'match' }, base);
}

/** Write + fsync a file (real fs path); falls back to plain write for fakes. */
function writeAndSync(impl, p, data) {
  if (typeof impl.openSync === 'function' && typeof impl.writeSync === 'function' && typeof impl.fsyncSync === 'function' && typeof impl.closeSync === 'function') {
    const fd = impl.openSync(p, 'w');
    try { impl.writeSync(fd, data); impl.fsyncSync(fd); } finally { impl.closeSync(fd); }
  } else {
    impl.writeFileSync(p, data);
  }
}

/**
 * Atomically persist the report and VERIFY it before any write is allowed
 * to happen: temp-file write + fsync in the same directory, re-read/parse/
 * validate of the temp, verified backup of the previous report to
 * <path>.bak, atomic rename into place, final re-read + SHA-256 of the
 * on-disk bytes. Any failure leaves the previous report intact (or
 * restored from backup). `io` is injectable for tests (defaults to fs).
 * Throws REPORT-WRITE-FAILED / REPORT-VERIFY-FAILED — callers must not
 * write on throw.
 */
export function writeReportVerified(reportPath, report, io) {
  const impl = io || fs;
  const body = JSON.stringify(report, null, 2);
  const absPath = path.resolve(reportPath);
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);
  const stamp = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpNew = path.join(dir, `.${base}.tmp-${stamp}`);
  const tmpBak = path.join(dir, `.${base}.bak-${stamp}`);
  const bakPath = absPath + '.bak';
  const fail = (code, msg) => { const e = new Error(code + ': ' + msg); e.code = code; return e; };
  const cleanup = (p) => { try { if (typeof impl.unlinkSync === 'function') impl.unlinkSync(p); } catch (_) { /* best effort */ } };
  const exists = (p) => { try { return typeof impl.existsSync === 'function' ? !!impl.existsSync(p) : false; } catch (_) { return false; } };
  const verifyFile = (p) => {
    let parsed;
    try { parsed = JSON.parse(impl.readFileSync(p, 'utf8')); }
    catch (e) { throw fail('REPORT-VERIFY-FAILED', p + ' is not readable JSON — ' + (e && e.message)); }
    const v = validateReport(parsed);
    if (!v.ok) throw fail('REPORT-VERIFY-FAILED', v.errors.join('; '));
    return parsed;
  };

  /* 1) Write the new report to a temp file in the SAME directory and sync
        it to disk. The destination is untouched at this point. */
  try { writeAndSync(impl, tmpNew, body); }
  catch (e) { cleanup(tmpNew); throw fail('REPORT-WRITE-FAILED', 'could not write temp report ' + tmpNew + ' — ' + (e && e.message)); }

  /* 2) Verify the temp file (re-read + parse + validate) before it can
        replace anything. Failure => previous report intact. */
  try { verifyFile(tmpNew); }
  catch (e) { cleanup(tmpNew); throw e; }

  /* 3) Back up the current destination (verified copy) to <path>.bak so a
        later failure can restore it. If backup is impossible, abort with
        the original report untouched — never overwrite the only copy. */
  const hadDest = exists(absPath);
  if (hadDest) {
    try {
      const cur = impl.readFileSync(absPath, 'utf8');
      writeAndSync(impl, tmpBak, cur);
      JSON.parse(impl.readFileSync(tmpBak, 'utf8'));
    } catch (e) {
      cleanup(tmpBak); cleanup(tmpNew);
      throw fail('REPORT-WRITE-FAILED', 'existing report could not be backed up safely (' + (e && e.message) + ') — original report preserved untouched');
    }
    try { impl.renameSync(tmpBak, bakPath); }
    catch (e) {
      cleanup(tmpBak); cleanup(tmpNew);
      throw fail('REPORT-WRITE-FAILED', 'backup rename failed (' + (e && e.message) + ') — original report preserved untouched');
    }
  }

  /* 4) Atomic replace (same-directory rename). On failure, restore the
        backup if the destination is missing/damaged; either way the
        previous report is not silently lost. */
  try { impl.renameSync(tmpNew, absPath); }
  catch (e) {
    let restored = false;
    try {
      let destOk = false;
      try { JSON.parse(impl.readFileSync(absPath, 'utf8')); destOk = true; } catch (_) { /* damaged/missing */ }
      if (!destOk && exists(bakPath)) { impl.renameSync(bakPath, absPath); restored = true; }
    } catch (_) { /* restore attempt failed; surface original error */ }
    cleanup(tmpNew);
    throw fail('REPORT-WRITE-FAILED', 'atomic rename failed (' + (e && e.message) + ')' + (restored ? ' — previous report restored from backup' : ' — previous report left in place') + ' at ' + reportPath);
  }

  /* 5) Final verification of what is actually on disk + integrity hash. */
  const diskBody = impl.readFileSync(absPath, 'utf8');
  verifyFile(absPath);
  return {
    sha256: createHash('sha256').update(diskBody, 'utf8').digest('hex'),
    bytes: Buffer.byteLength(diskBody, 'utf8'),
    path: absPath,
    backupPath: hadDest ? bakPath : null
  };
}

/**
 * Apply change records through batched update() calls only.
 * Batch failures are RECORDED (not swallowed) and stop the run; progress and
 * failure hooks let main() persist state into the report after every batch.
 * `toPatch(change)` builds the update payload (forward or rollback).
 */
export async function applyChanges(db, colName, changes, opts) {
  const o = opts || {};
  const batchSize = Number(o.batchSize) > 0 ? Math.floor(Number(o.batchSize)) : 400;
  const toPatch = o.toPatch || (ch => ({ createdAt: ch.newCreatedAt }));
  const applied = []; const failures = []; const batches = [];
  let batch = db.batch(); let pending = []; let batchIndex = 0;
  const flush = async () => {
    if (!pending.length) return true;
    const ids = pending.map(c => c.id);
    const idx = batchIndex;
    try { await batch.commit(); }
    catch (e) {
      const error = String((e && e.message) || e);
      failures.push({ batchIndex: idx, ids: ids.slice(), error });
      batches.push({ index: idx, count: ids.length, ids: ids.slice(), status: 'failed', error });
      if (o.onBatchFailed) { try { await o.onBatchFailed({ index: idx, ids: ids.slice(), error }); } catch (_) { /* original failure stands */ } }
      return false;
    }
    applied.push.apply(applied, ids);
    batches.push({ index: idx, count: ids.length, ids: ids.slice(), status: 'committed' });
    if (o.onBatchCommitted) {
      try { await o.onBatchCommitted({ index: idx, ids: ids.slice() }); }
      catch (e) {
        const error = 'progress persist failed after commit: ' + String((e && e.message) || e);
        failures.push({ batchIndex: idx, ids: ids.slice(), error, committed: true });
        batches[batches.length - 1] = { index: idx, count: ids.length, ids: ids.slice(), status: 'committed', progressPersistFailed: error };
        return false;
      }
    }
    batchIndex++; pending = []; batch = db.batch();
    return true;
  };
  for (const ch of changes || []) {
    batch.update(db.collection(colName).doc(ch.id), toPatch(ch));
    pending.push(ch);
    if (pending.length >= batchSize) { const ok = await flush(); if (!ok) break; }
  }
  if (!failures.length) await flush();
  return { appliedCount: applied.length, applied, failures, batches };
}

/**
 * Report-before-write orchestration: write+verify the report FIRST
 * (throws before applyFn is ever called), then run applyFn with a persist()
 * callback that rewrites+verifies the report after every batch, and persist
 * once more at the end (including on apply errors).
 */
export async function executeWithReport(reportPath, report, applyFn, io) {
  const write = () => writeReportVerified(reportPath, report, io);
  const first = write();
  let result;
  try { result = await applyFn(write); }
  catch (e) {
    try { report.applyError = String((e && e.message) || e); write(); } catch (_) {}
    throw e;
  }
  const final = write();
  return { result, first, final };
}

/* ------------------------------------------------------------------ main */
async function main() {
  const argv = process.argv.slice(2);
  const val = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
  /* [REVIEW #2] Strict emulator classification — never a boolean check. */
  const emuInfo = resolveEnvironment(process.env.FIRESTORE_EMULATOR_HOST);
  const EMU = emuInfo.emu;
  const explicitProject = val('--project') || process.env.GCLOUD_PROJECT || null;
  const projectId = explicitProject || (EMU ? 'demo-sokohai' : null);
  const APPLY = argv.includes('--apply');
  const collections = (val('--collections') || DEFAULT_COLLECTIONS.join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const reportPath = val('--report');
  const rollbackPath = val('--rollback');
  const ROLLBACK = !!rollbackPath;
  const limitPer = Number(val('--limit')) > 0 ? Math.floor(Number(val('--limit'))) : Infinity;

  /* [REVIEW 2026-12-28] Report-before-write is a hard precondition, checked
     FIRST (before anything Firebase-related) so the refusal is unambiguous:
     --apply without --report never reaches planning, let alone writes. */
  if (APPLY && !reportPath) { console.error('BLOCKED: --apply requires --report <path> — the plan/rollback report is written and verified BEFORE any write.'); process.exit(2); }

  /* Fail closed on a MALFORMED emulator host value: ambiguous environment
     must never be guessed. A well-formed REMOTE host is not blocked here —
     it simply loses emulator privileges and takes the production path. */
  if (emuInfo.malformed) { console.error('BLOCKED: FIRESTORE_EMULATOR_HOST="' + String(process.env.FIRESTORE_EMULATOR_HOST) + '" is malformed (' + emuInfo.parsed.reason + ') — refusing to guess the target environment (fail-closed). Use host:port with a loopback host for the emulator.'); process.exit(2); }
  if (emuInfo.remote) { console.error('WARNING: FIRESTORE_EMULATOR_HOST="' + String(process.env.FIRESTORE_EMULATOR_HOST) + '" is not a loopback host — treating the target as PRODUCTION (all production interlocks apply).'); }

  let rollbackSource = null;
  if (ROLLBACK) {
    let raw;
    try { raw = fs.readFileSync(rollbackPath, 'utf8'); }
    catch (e) { console.error('BLOCKED: cannot read --rollback report ' + rollbackPath + ' — ' + (e && e.message)); process.exit(2); }
    try { rollbackSource = JSON.parse(raw); }
    catch (e) { console.error('BLOCKED: --rollback report is not valid JSON — ' + (e && e.message)); process.exit(2); }
    const v = validateReport(rollbackSource);
    if (!v.ok) { console.error('BLOCKED: --rollback report failed validation: ' + v.errors.join('; ')); process.exit(2); }
    /* [REVIEW #2] Project identity: the report's project must equal the
       target project BEFORE any Firebase client exists. No override flag. */
    const idc = checkRollbackProjectIdentity(rollbackSource, projectId);
    if (!idc.ok) { console.error('BLOCKED: rollback project identity check failed (' + idc.reason + '): report.project=' + JSON.stringify(idc.reportProject) + ' target=' + JSON.stringify(idc.targetProject) + ' — refusing cross-project rollback (there is deliberately no override).'); process.exit(2); }
  }

  if (!EMU) {
    if (!argv.includes('--allow-production-read')) { console.error('BLOCKED: emulator, or --allow-production-read --project <id>.'); process.exit(2); }
    if (!val('--project')) { console.error('BLOCKED: --project <id> is required for a production run.'); process.exit(2); }
    if (APPLY && !argv.includes('--allow-production-write')) { console.error('BLOCKED: --apply on production also requires --allow-production-write (owner approval + backup first).'); process.exit(2); }
  }

  /* Emulator runs must target a demo-* project (Firebase emulator
     convention). A non-demo project id in emulator mode means the
     environment and the command line disagree — fail closed, never
     silently switch projects. */
  if (EMU && projectId && !/^demo-/.test(projectId)) { console.error('BLOCKED: emulator mode requires a demo-* project id (got "' + projectId + '") — project/environment mismatch; refusing to guess.'); process.exit(2); }
  if (!projectId) { console.error('BLOCKED: no project id resolved (--project <id>, GCLOUD_PROJECT, or emulator demo-\* default).'); process.exit(2); }

  const require = createRequire(import.meta.url);
  let admin;
  try { admin = require('../functions/node_modules/firebase-admin'); }
  catch (e) { console.error('BLOCKED: firebase-admin not found — run `npm i` in functions/ first.'); process.exit(2); }
  const F = admin.firestore;

  /* Dry-run write guard: installed BEFORE any client exists (same pattern
     as tools/production_readonly_audit.mjs). In apply mode only `update`
     is allowed through; set/create/delete/add/transactions stay denied so
     this script physically cannot overwrite a whole document. */
  const deny = name => function () { throw new Error('BACKFILL GUARD: write refused (' + name + ') — this script only ever patches createdAt via update().'); };
  for (const m of ['set', 'create', 'delete']) if (F.DocumentReference.prototype[m]) F.DocumentReference.prototype[m] = deny('doc.' + m);
  if (F.CollectionReference.prototype.add) F.CollectionReference.prototype.add = deny('collection.add');
  for (const m of ['set', 'create', 'delete']) if (F.WriteBatch.prototype[m]) F.WriteBatch.prototype[m] = deny('batch.' + m);
  if (!APPLY) {
    if (F.DocumentReference.prototype.update) F.DocumentReference.prototype.update = deny('doc.update (dry-run)');
    if (F.WriteBatch.prototype.commit) F.WriteBatch.prototype.commit = deny('batch.commit (dry-run)');
    if (F.WriteBatch.prototype.update) F.WriteBatch.prototype.update = deny('batch.update (dry-run)');
  } else {
    if (F.Firestore.prototype.runTransaction) F.Firestore.prototype.runTransaction = deny('runTransaction');
    if (F.Firestore.prototype.bulkWriter) F.Firestore.prototype.bulkWriter = deny('bulkWriter');
  }

  admin.initializeApp({ projectId });
  const db = admin.firestore();
  const nowMs = Date.now();
  const report = {
    generatedAt: new Date(nowMs).toISOString(),
    mode: ROLLBACK ? (APPLY ? 'rollback-apply' : 'rollback-dry-run') : (APPLY ? 'apply' : 'dry-run'),
    project: projectId,
    emulator: EMU,
    collections: {}
  };
  if (ROLLBACK) {
    report.rollbackSource = path.resolve(rollbackPath);
    report.projectIdentityCheck = { result: 'match', project: projectId, reportProject: rollbackSource.project };
  }

  /* ---- Phase 1: plan everything BEFORE any write ---------------------- */
  if (ROLLBACK) {
    for (const col of Object.keys(rollbackSource.collections)) {
      const src = rollbackSource.collections[col] || {};
      const changes = (src.changes || []).map(ch => ({
        id: ch.id, reason: 'rollback',
        oldCreatedAtPresent: ch.oldCreatedAtPresent,
        oldCreatedAt: ch.oldCreatedAt != null ? ch.oldCreatedAt : null,
        newCreatedAt: null,
        rollback: ch.rollback
      }));
      report.collections[col] = {
        summary: { total: (src.summary && src.summary.total) || changes.length, set: changes.length },
        changes,
        applyState: { status: APPLY ? 'planned' : 'dry-run' }
      };
      console.log(`[${col}] rollback changes=${changes.length}`);
    }
  } else {
    for (const col of collections) {
      const snap = await db.collection(col).get();
      const entries = [];
      snap.forEach(d => {
        const data = d.data() || {};
        const ct = d.createTime && typeof d.createTime.toMillis === 'function' ? d.createTime.toMillis() : null;
        entries.push({ id: d.id, data, createTimeMs: ct });
      });
      const limited = entries.slice(0, limitPer);
      const { plans, summary } = planBackfill(limited, nowMs);
      const byId = new Map(limited.map(e => [e.id, e]));
      const changes = plans.filter(pl => pl.action === 'set').map(pl => buildChangeRecord(pl, byId.get(pl.id)));
      report.collections[col] = { summary, changes, applyState: { status: APPLY ? 'planned' : 'dry-run' } };
      console.log(`[${col}] total=${summary.total} to-set=${summary.set} already-valid=${summary.skipValid} unfixable=${summary.skipUnfixable}`);
    }
  }

  const toPatchForward = ch => ({ createdAt: ch.newCreatedAt });
  const deserializeOld = (rb) => {
    if (rb && rb.kind === 'timestamp' && rb.value && typeof rb.value === 'object' && F.Timestamp) {
      return F.Timestamp.fromMillis(Number(rb.value.seconds) * 1000 + Math.floor(Number(rb.value.nanoseconds || 0) / 1e6));
    }
    return rb && rb.value !== undefined ? rb.value : null;
  };
  const toPatchRollback = ch => (ch.rollback.action === 'delete-field'
    ? { createdAt: F.FieldValue.delete() }
    : { createdAt: deserializeOld(ch.rollback) });

  /* ---- Phase 2: report-before-write, then apply with persisted progress */
  if (APPLY) {
    const exec = await executeWithReport(reportPath, report, async (persist) => {
      const totals = { applied: 0, failures: [] };
      for (const col of Object.keys(report.collections)) {
        const colReport = report.collections[col];
        const st = colReport.applyState || (colReport.applyState = {});
        st.batches = []; st.failures = [];
        const res = await applyChanges(db, col, colReport.changes, {
          toPatch: ROLLBACK ? toPatchRollback : toPatchForward,
          onBatchCommitted: async (b) => {
            st.batches.push({ index: b.index, count: b.ids.length, status: 'committed' });
            st.appliedCount = (st.appliedCount || 0) + b.ids.length;
            st.status = 'applying';
            await persist();
            console.log(`[${col}] committed batch ${b.index} (${b.ids.length} ids) — progress persisted to report`);
          },
          onBatchFailed: async (f) => {
            st.failures.push({ batchIndex: f.index, ids: f.ids, error: f.error });
            st.status = 'failed';
            await persist();
          }
        });
        st.batches = res.batches.map(b => Object.assign({ index: b.index, count: b.count, status: b.status }, b.error ? { error: b.error } : {}));
        st.failures = res.failures.map(f => Object.assign({ batchIndex: f.batchIndex, ids: f.ids, error: f.error }, f.committed ? { committed: true } : {}));
        st.appliedCount = res.appliedCount;
        st.status = res.failures.length ? 'failed' : 'complete';
        await persist();
        console.log(`[${col}] ${ROLLBACK ? 'rollback' : 'APPLIED'} applied=${res.appliedCount} failures=${res.failures.length}`);
        if (res.failures.length) { totals.failures.push(...res.failures.map(f => Object.assign({ col }, f))); break; }
        totals.applied += res.appliedCount;
      }
      return totals;
    });
    console.log('Report written+verified BEFORE writes; final sha256: ' + exec.final.sha256 + ' (' + exec.final.bytes + ' bytes)');
    if (exec.result.failures.length) { console.error('BACKFILL ' + (ROLLBACK ? 'ROLLBACK' : 'APPLY') + ' FAILED PARTWAY — state persisted in report (applyState/failures) for resume/rollback.'); process.exit(1); }
  } else if (reportPath) {
    const v = writeReportVerified(reportPath, report);
    console.log('Report written+verified sha256: ' + v.sha256 + ' (' + v.bytes + ' bytes)');
  }
  console.log(ROLLBACK ? (APPLY ? 'ROLLBACK APPLIED.' : 'ROLLBACK DRY-RUN complete — nothing was written.') : (APPLY ? 'BACKFILL APPLIED.' : 'DRY-RUN complete — nothing was written.'));
}

const isMain = (() => {
  try { return !!(process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href); }
  catch (e) { return false; }
})();
if (isMain) {
  main().catch(e => { console.error('BACKFILL FAILED:', e && (e.code || e.message) || e); process.exit(1); });
}
