#!/usr/bin/env node
/* [FORENSIC DELIVERY 2026-12-28] tools/audit_createdat.mjs
 * ============================================================================
 * READ-ONLY audit of createdAt health per collection — the evidence step
 * before any backfill (tools/backfill_createdat.mjs).
 *
 * Writes are impossible from this script: every Firestore write entry
 * point is replaced with a throwing function BEFORE the client is created
 * (same pattern as tools/production_readonly_audit.mjs). Only aggregate
 * counts and a capped sample of document IDs are printed — no titles,
 * names, phones or emails.
 *
 * For each collection it reports:
 *   total, valid createdAt, missing createdAt, invalid createdAt,
 *   of the invalid/missing: how many could be repaired from updatedAt,
 *   how many from Firestore createTime, how many are unfixable,
 *   plus a sample of IDs per bucket for spot-checking with getDoc.
 *
 * BACKUP PLAN (required before any --apply run of the backfill):
 *   1. Run this audit + a dry-run backfill to produce the plan report:
 *        node tools/backfill_createdat.mjs --allow-production-read \
 *          --project <id> --report plan.json
 *   2. Take a Firestore export of the affected collections, e.g.
 *        gcloud firestore export gs://<bucket>/backups/pre-createdat-backfill-<date> \
 *          --collection-ids=products,services,drivers
 *      (or a narrow manual backup: the plan report already stores the old
 *      createdAt per document, which is sufficient to roll back exactly
 *      these fields — delete the field where it was absent, restore the
 *      old value where it was invalid.)
 *   3. Only then run the backfill with --apply --allow-production-write.
 *   4. Re-run this audit: missing/invalid should be zero (except any
 *      reported unfixable), and re-running the backfill must plan zero
 *      changes (idempotency check).
 *
 * Usage:
 *   Emulator : FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 node tools/audit_createdat.mjs
 *   Real data: node tools/audit_createdat.mjs --allow-production-read --project <id> [--report out.json]
 * ============================================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { planBackfill, DEFAULT_COLLECTIONS } from './backfill_createdat.mjs';

const argv = process.argv.slice(2);
const val = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const EMU = !!process.env.FIRESTORE_EMULATOR_HOST;
if (!EMU && !argv.includes('--allow-production-read')) { console.error('BLOCKED: emulator, or --allow-production-read --project <id> (read-only).'); process.exit(2); }
if (!EMU && !val('--project')) { console.error('BLOCKED: --project <id> is required for a production read.'); process.exit(2); }

const require = createRequire(import.meta.url);
let admin;
try { admin = require('../functions/node_modules/firebase-admin'); }
catch (e) { console.error('BLOCKED: firebase-admin not found — run `npm i` in functions/ first.'); process.exit(2); }
const F = admin.firestore;

/* Write guard — installed before any client exists. */
const deny = name => function () { throw new Error('READ-ONLY AUDIT: write refused (' + name + ')'); };
for (const [cls, methods] of [[F.DocumentReference, ['set', 'create', 'update', 'delete']], [F.CollectionReference, ['add']],
  [F.WriteBatch, ['set', 'create', 'update', 'delete', 'commit']], [F.Firestore, ['runTransaction', 'bulkWriter', 'batch', 'recursiveDelete']]]) {
  for (const m of methods) if (cls && cls.prototype && cls.prototype[m]) cls.prototype[m] = deny(cls.name + '.' + m);
}

admin.initializeApp({ projectId: val('--project') || process.env.GCLOUD_PROJECT || 'demo-sokohai' });
const db = admin.firestore();
const collections = (val('--collections') || DEFAULT_COLLECTIONS.join(',')).split(',').map(s => s.trim()).filter(Boolean);
const SAMPLE = 10;
const nowMs = Date.now();

const report = { generatedAt: new Date(nowMs).toISOString(), emulator: EMU, project: val('--project') || process.env.GCLOUD_PROJECT || 'demo-sokohai', collections: {} };

for (const col of collections) {
  const snap = await db.collection(col).get();
  const entries = [];
  snap.forEach(d => {
    const data = d.data() || {};
    const ct = d.createTime && typeof d.createTime.toMillis === 'function' ? d.createTime.toMillis() : null;
    entries.push({ id: d.id, data, createTimeMs: ct });
  });
  const { plans, summary } = planBackfill(entries, nowMs);
  const buckets = { valid: [], missingRepairable: [], invalidRepairable: [], unfixable: [] };
  for (const p of plans) {
    if (p.reason === 'valid-createdAt') { if (buckets.valid.length < SAMPLE) buckets.valid.push(p.id); }
    else if (p.action === 'set' && p.reason === 'missing-createdAt') { if (buckets.missingRepairable.length < SAMPLE) buckets.missingRepairable.push(p.id); }
    else if (p.action === 'set') { if (buckets.invalidRepairable.length < SAMPLE) buckets.invalidRepairable.push(p.id); }
    else if (buckets.unfixable.length < SAMPLE) buckets.unfixable.push(p.id);
  }
  report.collections[col] = { summary, samples: buckets };
  console.log(`[${col}] total=${summary.total} valid=${summary.skipValid} to-set=${summary.set} unfixable=${summary.skipUnfixable} reasons=${JSON.stringify(summary.byReason)}`);
}

if (val('--report')) {
  fs.writeFileSync(val('--report'), JSON.stringify(report, null, 2));
  console.log('Report written: ' + path.resolve(val('--report')));
}
console.log('AUDIT complete (read-only — nothing was written).');
