#!/usr/bin/env node
/* [R7 D2 2026-12-26] Legacy stock-transfer tokens (plaintext, issued before R-10).
 * Emulator only. Run:
 *   XDG_CONFIG_HOME=/tmp/skh-firebase-config npx firebase emulators:exec --only firestore,auth \
 *     --project demo-sokohai "node tools/test_stock_transfer_legacy_tokens_emulator.mjs"
 * Cases:
 *   L1 gate OFF (default, env unset): an old legacy transfer still works (no behaviour change)
 *   L2 gate ON (STK_LEGACY_MAX_AGE_HOURS=72), transfer created 100 h ago: inspect refused 'expired'
 *   L3 gate ON, transfer created now: inspect + redeem ok
 *   L4 gate ON, legacy record with NO createdAt: refused (fail closed)
 *   L5 gate ON does not touch a new hashed transfer with its own tokenExpiresAt
 *   M1 migration dry-run: writes nothing, reports counts
 *   M2 migration apply: unused plaintext -> hash; plaintext removed; tokenExpiresAt NOT added;
 *      migrated token still redeems once; replay refused
 *   M3 migration skips records already USED (legacy marker) and hashed records
 *   M4 migration apply refused when not on the emulator
 * Tokens are never printed.
 */
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BLOCKED: emulator required (FIRESTORE_EMULATOR_HOST unset)'); process.exit(2); }
const PROJECT = 'demo-sokohai';
process.env.GCLOUD_PROJECT = PROJECT; process.env.GOOGLE_CLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin');
const db = admin.firestore();
const migration = await import('./stock_transfer_legacy_tokens_migration.mjs');

const RUN = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const O = 'own_' + RUN, D = 'drv_' + RUN, PROD = 'p_' + RUN;
const authOf = (uid) => ({ uid, token: { uid, email: uid + '@t.test', email_verified: true } });
let pass = 0, fail = 0;
const assert = (c, m) => { if (!c) throw new Error('assert: ' + m); };
const eq = (a, b, m) => { if (a !== b) throw new Error('assert: ' + m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); };
async function test(name, fn) {
  try { const d = await fn(); pass++; console.log('  PASS ' + name + (d ? '  [' + d + ']' : '')); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String((e && e.message) || e).slice(0, 400)); }
}
async function call(name, uid, data) {
  const fn = fns[name];
  if (typeof fn !== 'function' || !fn.run) throw new Error('callable ' + name + ' is not exported');
  try { return { ok: true, data: await fn.run({ data: data || {}, auth: authOf(uid), rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: String((e && e.message) || '') }; }
}
const readT = async (id) => (await db.doc('stock_transfers/' + id).get()).data() || {};
const withGate = async (hours, fn) => {
  const prev = process.env.STK_LEGACY_MAX_AGE_HOURS;
  if (hours === null) delete process.env.STK_LEGACY_MAX_AGE_HOURS; else process.env.STK_LEGACY_MAX_AGE_HOURS = String(hours);
  try { return await fn(); } finally { if (prev === undefined) delete process.env.STK_LEGACY_MAX_AGE_HOURS; else process.env.STK_LEGACY_MAX_AGE_HOURS = prev; }
};
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
// legacy record: plaintext tokens, no hash fields, no tokenExpiresAt
async function mkLegacy(id, extra) {
  const base = {
    transferId: id, shopOwnerId: O, productId: PROD, productName: 'Sukari', quantity: 3,
    sourceBranch: 'Head Office', destBranch: 'Tawi B', status: 'awaiting_pickup', createdAt: hoursAgo(0),
    pickupToken: 'PT-L' + crypto.randomBytes(8).toString('hex').toUpperCase(),
    deliveryToken: 'DT-L' + crypto.randomBytes(8).toString('hex').toUpperCase(),
  };
  await db.doc('stock_transfers/' + id).set(Object.assign(base, extra || {}));
  return base;
}
// D2 fixture for inspect/redeem: clears per-test rate limits
async function resetRl() { const s = await db.collection('rate_limits').get(); await Promise.all(s.docs.map((d) => d.ref.delete())); }

/* ---- fixtures ---- */
await db.doc('users/' + O).set({ uid: O, shopOwnerUid: O });
await db.doc('users/' + D).set({ uid: D, shopOwnerUid: O });

console.log('\n[D2 legacy token gate]');

await test('L1 gate OFF (env unset): old legacy transfer still works (no behaviour change)', async () => {
  await resetRl();
  const id = 'l1_' + RUN; const rec = await mkLegacy(id, { createdAt: hoursAgo(24 * 400) });
  const r = await withGate(null, () => call('stockTransferTokenInspect', D, { token: rec.pickupToken }));
  assert(r.ok && r.data.found === true, 'gate off must keep legacy working: ' + JSON.stringify(r));
  return 'unchanged';
});

await test('L2 gate ON (72 h), transfer created 100 h ago: inspect refused as expired', async () => {
  await resetRl();
  const id = 'l2_' + RUN; const rec = await mkLegacy(id, { createdAt: hoursAgo(100) });
  const r = await withGate(72, () => call('stockTransferTokenInspect', D, { token: rec.pickupToken }));
  assert(!r.ok && r.code === 'failed-precondition' && /expired/.test(r.message), 'expected expired: ' + JSON.stringify(r));
  eq((await readT(id)).status, 'awaiting_pickup', 'nothing moved');
  return 'expired';
});

await test('L2b gate ON: redeem of the same expired legacy token refused, nothing moves', async () => {
  await resetRl();
  const id = 'l2b_' + RUN; const rec = await mkLegacy(id, { createdAt: hoursAgo(100) });
  const r = await withGate(72, () => call('stockTransferTokenRedeem', D, { transferId: id, kind: 'pickup', token: rec.pickupToken }));
  assert(!r.ok && r.code === 'failed-precondition', 'expected refusal: ' + JSON.stringify(r));
  eq((await readT(id)).status, 'awaiting_pickup', 'nothing moved');
  return 'refused';
});

await test('L3 gate ON, transfer created now: inspect and redeem ok', async () => {
  await resetRl();
  const id = 'l3_' + RUN; const rec = await mkLegacy(id, { createdAt: hoursAgo(1) });
  const r = await withGate(72, async () => {
    const i = await call('stockTransferTokenInspect', D, { token: rec.pickupToken });
    assert(i.ok && i.data.found === true, 'inspect: ' + JSON.stringify(i));
    return call('stockTransferTokenRedeem', D, { transferId: id, kind: 'pickup', token: rec.pickupToken });
  });
  assert(r.ok && r.data.status === 'in_transit', 'redeem: ' + JSON.stringify(r));
  return 'ok';
});

await test('L4 gate ON, legacy record without createdAt: refused (fail closed)', async () => {
  await resetRl();
  const id = 'l4_' + RUN; const rec = await mkLegacy(id, {});
  await db.doc('stock_transfers/' + id).update({ createdAt: admin.firestore.FieldValue.delete() });
  const r = await withGate(72, () => call('stockTransferTokenInspect', D, { token: rec.pickupToken }));
  assert(!r.ok && /expired/.test(r.message), 'expected fail-closed: ' + JSON.stringify(r));
  return 'fail-closed';
});

await test('L5 gate ON: a new hashed transfer keeps its own tokenExpiresAt rule (not the legacy gate)', async () => {
  await resetRl();
  const id = 'l5_' + RUN;
  await db.doc('stock_transfers/' + id).set({ transferId: id, shopOwnerId: O, productId: PROD, quantity: 3, status: 'awaiting_pickup',
    createdAt: hoursAgo(100), pickupTokenHash: 'x'.repeat(64), tokenExpiresAt: new Date(Date.now() + 3600e3).toISOString() });
  // must not be refused as 'expired' by the legacy gate (it is hashed, and its expiry is in the future)
  const r = await withGate(72, () => call('stockTransferTokenInspect', D, { token: 'PT-NOPE' }));
  assert(r.ok && r.data.found === false, 'wrong token must be not_found, not expired: ' + JSON.stringify(r));
  return 'not_found (no legacy expiry applied)';
});

console.log('\n[D2 migration tool]');

await test('M1 dry-run: writes nothing, reports counts', async () => {
  const id = 'm1_' + RUN; const rec = await mkLegacy(id, {});
  const before = await readT(id);
  const rep = await migration.migrateLegacyStockTokens({ db, admin, apply: false, emulatorHost: process.env.FIRESTORE_EMULATOR_HOST });
  const after = await readT(id);
  eq(JSON.stringify(after), JSON.stringify(before), 'dry-run must not change the record');
  assert(rep.mode === 'dry-run' && rep.scanned >= 1, 'report: ' + JSON.stringify(rep));
  assert(rec.pickupToken, 'fixture');
  return 'scanned ' + rep.scanned + ', would migrate ' + rep.wouldMigrate;
});

await test('M2 apply: plaintext -> hash, plaintext removed, no expiry added, migrated token redeems once', async () => {
  await resetRl();
  const id = 'm2_' + RUN; const rec = await mkLegacy(id, { createdAt: hoursAgo(1) });
  const rep = await migration.migrateLegacyStockTokens({ db, admin, apply: true, emulatorHost: process.env.FIRESTORE_EMULATOR_HOST });
  assert(rep.mode === 'apply', 'mode');
  const after = await readT(id);
  assert(/^[0-9a-f]{64}$/.test(after.pickupTokenHash || ''), 'hash written');
  assert(!('pickupToken' in after) || after.pickupToken === undefined, 'plaintext removed');
  assert(!after.tokenExpiresAt, 'no tokenExpiresAt added (migration must not invalidate transfers)');
  const r = await withGate(null, () => call('stockTransferTokenRedeem', D, { transferId: id, kind: 'pickup', token: rec.pickupToken }));
  assert(r.ok && r.data.status === 'in_transit', 'migrated token redeems: ' + JSON.stringify(r));
  const replay = await withGate(null, () => call('stockTransferTokenRedeem', D, { transferId: id, kind: 'pickup', token: rec.pickupToken }));
  assert(!replay.ok, 'replay refused');
  return 'hash, redeem once';
});

await test('M3 apply skips records already USED and already hashed', async () => {
  await resetRl();
  const used = 'm3u_' + RUN, hashed = 'm3h_' + RUN;
  await mkLegacy(used, { pickupToken: 'USED', status: 'in_transit' });
  await db.doc('stock_transfers/' + hashed).set({ transferId: hashed, shopOwnerId: O, productId: PROD, quantity: 3, status: 'awaiting_pickup',
    createdAt: hoursAgo(1), pickupTokenHash: 'a'.repeat(64) });
  const beforeUsed = await readT(used), beforeHashed = await readT(hashed);
  await migration.migrateLegacyStockTokens({ db, admin, apply: true, emulatorHost: process.env.FIRESTORE_EMULATOR_HOST });
  const afterUsed = await readT(used);
  // The used PICKUP token is not touched. Its still-unused DELIVERY token is migrated (status in_transit).
  eq(afterUsed.pickupToken, 'USED', 'used pickup marker kept');
  assert(!afterUsed.pickupTokenHash, 'used pickup must not get a hash');
  assert(/^[0-9a-f]{64}$/.test(afterUsed.deliveryTokenHash || ''), 'unused delivery token migrated');
  assert(!afterUsed.deliveryToken, 'unused delivery plaintext removed');
  eq(JSON.stringify(await readT(hashed)), JSON.stringify(beforeHashed), 'hashed record untouched');
  return 'used pickup kept; unused delivery migrated; hashed untouched';
});

await test('M4 apply refused when not on the emulator (no write)', async () => {
  let refused = false;
  try { await migration.migrateLegacyStockTokens({ db, admin, apply: true, emulatorHost: '' }); }
  catch (e) { refused = /emulator/i.test(String(e && e.message)); }
  assert(refused, 'apply without emulator must throw');
  return 'refused';
});

console.log(`\nSTOCK TRANSFER LEGACY TOKENS: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
