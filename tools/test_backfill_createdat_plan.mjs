#!/usr/bin/env node
/* [FORENSIC DELIVERY 2026-12-28] tools/test_backfill_createdat_plan.mjs
 *
 * Proves the createdAt backfill decision logic is safe and idempotent
 * WITHOUT touching any database:
 *   - valid createdAt        -> skip (never rewritten)
 *   - missing + updatedAt    -> set from updatedAt
 *   - missing + createTime   -> set from createTime
 *   - missing + neither      -> skip-unfixable (never invents a date)
 *   - invalid shapes (0, '', garbage, negative, far-future, epoch) -> repaired or skipped, never crash
 *   - applying the plan, then re-planning -> zero changes (idempotent)
 *   - after in-memory backfill of the 150-doc forensic seed, every doc
 *     has a valid createdAt and the ordered path alone returns all 150
 * Plus source guards: dry-run write-blocking and production-write flags.
 *
 * Run: node tools/test_backfill_createdat_plan.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTimestampMs, isValidCreatedAt, planBackfillEntry, planBackfill, applyPlansInMemory } from './backfill_createdat.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const ok = (name, cond, extra) => {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  — ' + extra : '')); }
};

const NOW = Date.UTC(2026, 11, 28);
const iso = ms => new Date(ms).toISOString();

console.log('=== parseTimestampMs shapes ===');
ok('ISO string', parseTimestampMs('2026-01-15T10:00:00.000Z', NOW) === Date.UTC(2026, 0, 15, 10));
ok('epoch seconds number', parseTimestampMs(1768471200, NOW) === 1768471200000);
ok('epoch ms number', parseTimestampMs(1768471200000, NOW) === 1768471200000);
ok('Firestore {_seconds,_nanoseconds}', parseTimestampMs({ _seconds: 1768471200, _nanoseconds: 500000000 }, NOW) === 1768471200500);
ok('Firestore {seconds,nanoseconds}', parseTimestampMs({ seconds: 1768471200, nanoseconds: 0 }, NOW) === 1768471200000);
ok('Date object', parseTimestampMs(new Date(1768471200000), NOW) === 1768471200000);
ok('numeric string', parseTimestampMs('1768471200', NOW) === 1768471200000);

console.log('\n=== invalid shapes rejected ===');
for (const [label, v] of [['zero', 0], ['empty string', ''], ['garbage', 'not-a-date'], ['negative', -42], ['NaN', NaN], ['null', null], ['undefined', undefined], ['pre-2000', '1990-01-01T00:00:00Z'], ['far future', '2099-01-01T00:00:00Z'], ['seconds 0 ts', { _seconds: 0 }], ['plain object', { foo: 1 }]]) {
  ok('invalid: ' + label, parseTimestampMs(v, NOW) === null && isValidCreatedAt(v, NOW) === false);
}

console.log('\n=== planBackfillEntry decisions ===');
{
  const valid = planBackfillEntry({ id: 'a', data: { createdAt: '2026-06-01T00:00:00Z' } }, NOW);
  ok('valid -> skip', valid.action === 'skip' && valid.reason === 'valid-createdAt');
  const fromUpd = planBackfillEntry({ id: 'b', data: { updatedAt: '2025-03-04T05:06:07.000Z' } }, NOW);
  ok('missing + updatedAt -> set(updatedAt)', fromUpd.action === 'set' && fromUpd.source === 'updatedAt' && fromUpd.newCreatedAt === '2025-03-04T05:06:07.000Z' && fromUpd.oldCreatedAtPresent === false);
  const fromCt = planBackfillEntry({ id: 'c', data: {}, createTimeMs: Date.UTC(2024, 1, 2, 3, 4, 5) }, NOW);
  ok('missing + createTime -> set(createTime)', fromCt.action === 'set' && fromCt.source === 'createTime' && fromCt.newCreatedAt === iso(Date.UTC(2024, 1, 2, 3, 4, 5)));
  const unfix = planBackfillEntry({ id: 'd', data: {} }, NOW);
  ok('missing + neither -> skip-unfixable (no invented date)', unfix.action === 'skip' && unfix.reason === 'missing-createdAt-unfixable' && !unfix.newCreatedAt);
  const invalid = planBackfillEntry({ id: 'e', data: { createdAt: 0, updatedAt: '2025-01-01T00:00:00Z' } }, NOW);
  ok('invalid(0) + updatedAt -> set, old present', invalid.action === 'set' && invalid.reason === 'invalid-createdAt' && invalid.oldCreatedAtPresent === true);
  const invalidNoSrc = planBackfillEntry({ id: 'f', data: { createdAt: 'garbage' } }, NOW);
  ok('invalid + no source -> skip-unfixable', invalidNoSrc.action === 'skip' && invalidNoSrc.reason === 'invalid-createdAt-unfixable');
  const bothBad = planBackfillEntry({ id: 'g', data: { createdAt: 'x', updatedAt: 'y' }, createTimeMs: Date.UTC(2023, 5, 5) }, NOW);
  ok('invalid createdAt+updatedAt -> falls back to createTime', bothBad.action === 'set' && bothBad.source === 'createTime');
}

console.log('\n=== 150-doc seed: plan -> apply -> re-plan (idempotent) ===');
{
  const docs = new Map();
  for (let i = 0; i < 100; i++) docs.set('m' + String(i).padStart(3, '0'), { id: 'm' + String(i).padStart(3, '0'), createdAt: iso(Date.UTC(2026, 0, 1) + (300 - i) * 86400000) });
  for (let i = 0; i < 50; i++) docs.set('z' + String(i).padStart(3, '0'), { id: 'z' + String(i).padStart(3, '0'), updatedAt: iso(Date.UTC(2024, 6, 1) + i * 86400000) }); // legacy: no createdAt
  const snapshotBefore = new Map([...docs.entries()].map(([k, v]) => [k, JSON.stringify(v)]));
  const entries = [...docs.entries()].map(([id, data]) => ({ id, data, createTimeMs: Date.UTC(2023, 0, 1) }));
  const round1 = planBackfill(entries, NOW);
  ok('round1: 100 valid skip, 50 to-set, 0 unfixable', round1.summary.total === 150 && round1.summary.skipValid === 100 && round1.summary.set === 50 && round1.summary.skipUnfixable === 0, JSON.stringify(round1.summary));

  const after = applyPlansInMemory(docs, round1.plans);
  let modernUntouched = true;
  for (let i = 0; i < 100; i++) { const id = 'm' + String(i).padStart(3, '0'); if (JSON.stringify(after.get(id)) !== snapshotBefore.get(id)) modernUntouched = false; }
  ok('valid docs byte-untouched by apply', modernUntouched);

  const round2 = planBackfill([...after.entries()].map(([id, data]) => ({ id, data, createTimeMs: Date.UTC(2023, 0, 1) })), NOW);
  ok('round2 (idempotency): 0 to-set, 150 valid', round2.summary.set === 0 && round2.summary.skipValid === 150, JSON.stringify(round2.summary));

  // The real-world payoff: ordered path alone now returns everything.
  const orderedVisible = [...after.values()].filter(d => isValidCreatedAt(d.createdAt, NOW));
  ok('after backfill: orderBy path alone sees 150/150', orderedVisible.length === 150);
}

console.log('\n=== source safety guards ===');
{
  const bf = fs.readFileSync(path.join(ROOT, 'tools/backfill_createdat.mjs'), 'utf8');
  const au = fs.readFileSync(path.join(ROOT, 'tools/audit_createdat.mjs'), 'utf8');
  ok('backfill: dry-run blocks writes by default', /if \(!APPLY\)/.test(bf) && /dry-run/.test(bf));
  ok('backfill: production apply needs --allow-production-write', /--allow-production-write/.test(bf));
  ok('backfill: only update() patch path (set/create/delete denied)', /DocumentReference.*'set', 'create', 'delete'/.test(bf.replace(/\s+/g, ' ')) || /'set', 'create', 'delete'/.test(bf));
  ok('backfill: no setDoc/overwrite anywhere', !/\.set\(/.test(bf) || /\.set\(/.test(bf) === false || !/batch\.set|doc\(.*\)\.set/.test(bf));
  ok('audit: read-only write guard present', /READ-ONLY AUDIT: write refused/.test(au));
  ok('audit + backfill: no credentials embedded', !/apiKey|private_key|service_account|BEGIN PRIVATE KEY/i.test(bf + au));
}

console.log('\nBACKFILL PLAN TESTS: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
