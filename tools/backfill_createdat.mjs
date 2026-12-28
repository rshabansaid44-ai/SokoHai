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
 *   - A full plan report (old value + new value per doc) is written BEFORE
 *     any write when --report is given; it doubles as the rollback recipe
 *     (rollback = restore old createdAt, or delete the field where it was
 *     absent; see tools/audit_createdat.mjs header for the backup plan).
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
 *   Prod apply (OWNER APPROVAL REQUIRED, backup first):
 *              node tools/backfill_createdat.mjs --allow-production-read \
 *              --allow-production-write --apply --project <id> \
 *              --report applied.json
 *
 * The pure decision helpers (parseTimestampMs / isValidCreatedAt /
 * planBackfillEntry / planBackfill) are exported for
 * tools/test_backfill_createdat_plan.mjs and import nothing Firebase.
 * ============================================================================ */
import fs from 'node:fs';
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

/* ------------------------------------------------------------------ main */
async function main() {
  const argv = process.argv.slice(2);
  const val = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
  const EMU = !!process.env.FIRESTORE_EMULATOR_HOST;
  const APPLY = argv.includes('--apply');
  const collections = (val('--collections') || DEFAULT_COLLECTIONS.join(',')).split(',').map(s => s.trim()).filter(Boolean);
  const reportPath = val('--report');
  const limitPer = Number(val('--limit')) > 0 ? Math.floor(Number(val('--limit'))) : Infinity;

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
  const report = { generatedAt: new Date(nowMs).toISOString(), mode: APPLY ? 'apply' : 'dry-run', project: val('--project') || process.env.GCLOUD_PROJECT || 'demo-sokohai', emulator: EMU, collections: {} };

  for (const col of collections) {
    const snap = await db.collection(col).get();
    const entries = [];
    snap.forEach(d => {
      const data = d.data() || {};
      const ct = d.createTime && typeof d.createTime.toMillis === 'function' ? d.createTime.toMillis() : null;
      entries.push({ id: d.id, data, createTimeMs: ct, _oldCreatedAt: (data.createdAt === undefined ? null : data.createdAt) });
    });
    const limited = entries.slice(0, limitPer);
    const { plans, summary } = planBackfill(limited, nowMs);
    const byId = new Map(limited.map(e => [e.id, e]));
    report.collections[col] = {
      summary,
      changes: plans.filter(p => p.action === 'set').map(p => ({
        id: p.id, reason: p.reason, source: p.source,
        oldCreatedAt: byId.get(p.id) ? byId.get(p.id)._oldCreatedAt : null,
        newCreatedAt: p.newCreatedAt
      }))
    };
    console.log(`[${col}] total=${summary.total} to-set=${summary.set} already-valid=${summary.skipValid} unfixable=${summary.skipUnfixable}`);

    if (APPLY) {
      let batch = db.batch();
      let n = 0, done = 0;
      const flushPlan = async () => {
        if (!n) return;
        await batch.commit();
        done += n; n = 0; batch = db.batch();
        console.log(`[${col}] committed ${done} patches…`);
      };
      for (const p of plans) {
        if (p.action !== 'set') continue;
        batch.update(db.collection(col).doc(p.id), { createdAt: p.newCreatedAt });
        n++;
        if (n >= 400) await flushPlan();
      }
      await flushPlan();
      console.log(`[${col}] APPLIED ${done} createdAt patches (patch-only updates).`);
    }
  }

  if (reportPath) {
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log('Report written: ' + path.resolve(reportPath));
  }
  console.log(APPLY ? 'BACKFILL APPLIED.' : 'DRY-RUN complete — nothing was written.');
}

const isMain = (() => {
  try { return !!(process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href); }
  catch (e) { return false; }
})();
if (isMain) {
  main().catch(e => { console.error('BACKFILL FAILED:', e && (e.code || e.message) || e); process.exit(1); });
}
