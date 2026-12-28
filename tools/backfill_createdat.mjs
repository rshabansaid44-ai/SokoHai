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

/**
 * Write the report and VERIFY it (re-read + parse + validate) before any
 * write is allowed to happen. `io` is injectable for tests. Throws
 * REPORT-WRITE-FAILED / REPORT-VERIFY-FAILED — callers must not write on throw.
 */
export function writeReportVerified(reportPath, report, io) {
  const impl = io || fs;
  const body = JSON.stringify(report, null, 2);
  try { impl.writeFileSync(reportPath, body); }
  catch (e) { const err = new Error('REPORT-WRITE-FAILED: could not write ' + reportPath + ' — ' + (e && e.message)); err.code = 'REPORT-WRITE-FAILED'; throw err; }
  let parsed;
  try { parsed = JSON.parse(impl.readFileSync(reportPath, 'utf8')); }
  catch (e) { const err = new Error('REPORT-VERIFY-FAILED: report at ' + reportPath + ' is not readable JSON — ' + (e && e.message)); err.code = 'REPORT-VERIFY-FAILED'; throw err; }
  const v = validateReport(parsed);
  if (!v.ok) { const err = new Error('REPORT-VERIFY-FAILED: ' + v.errors.join('; ')); err.code = 'REPORT-VERIFY-FAILED'; throw err; }
  return { sha256: createHash('sha256').update(body, 'utf8').digest('hex'), bytes: Buffer.byteLength(body, 'utf8'), path: path.resolve(reportPath) };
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
  const EMU = !!process.env.FIRESTORE_EMULATOR_HOST;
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

  let rollbackSource = null;
  if (ROLLBACK) {
    let raw;
    try { raw = fs.readFileSync(rollbackPath, 'utf8'); }
    catch (e) { console.error('BLOCKED: cannot read --rollback report ' + rollbackPath + ' — ' + (e && e.message)); process.exit(2); }
    try { rollbackSource = JSON.parse(raw); }
    catch (e) { console.error('BLOCKED: --rollback report is not valid JSON — ' + (e && e.message)); process.exit(2); }
    const v = validateReport(rollbackSource);
    if (!v.ok) { console.error('BLOCKED: --rollback report failed validation: ' + v.errors.join('; ')); process.exit(2); }
  }

  if (!EMU) {
    if (!argv.includes('--allow-production-read')) { console.error('BLOCKED: emulator, or --allow-production-read --project <id>.'); process.exit(2); }
    if (!val('--project')) { console.error('BLOCKED: --project <id> is required for a production run.'); process.exit(2); }
    if (APPLY && !argv.includes('--allow-production-write')) { console.error('BLOCKED: --apply on production also requires --allow-production-write (owner approval + backup first).'); process.exit(2); }
  }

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

  admin.initializeApp({ projectId: val('--project') || process.env.GCLOUD_PROJECT || 'demo-sokohai' });
  const db = admin.firestore();
  const nowMs = Date.now();
  const report = {
    generatedAt: new Date(nowMs).toISOString(),
    mode: ROLLBACK ? (APPLY ? 'rollback-apply' : 'rollback-dry-run') : (APPLY ? 'apply' : 'dry-run'),
    project: val('--project') || process.env.GCLOUD_PROJECT || 'demo-sokohai',
    emulator: EMU,
    collections: {}
  };
  if (ROLLBACK) report.rollbackSource = path.resolve(rollbackPath);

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
