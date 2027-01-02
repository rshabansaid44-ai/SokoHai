#!/usr/bin/env node
/* [R17 R-10 E2E 2026-12-31] Full stock-transfer flow on the Firestore + Auth EMULATOR only.
 * Drives the REAL server callables (issue / inspect / redeem / finalize) and the REAL
 * inventoryAdjust callable for the stock movements the browser makes:
 *   1 create transfer (outbound stock movement, browser-equivalent record without token fields)
 *   2 issue pickup + delivery tokens (server)            3 inspect each token (read-only)
 *   4 wrong owner cannot issue / cannot finalize          5 wrong transfer binding denied
 *   6 redeem pickup -> in_transit                         7 replay of pickup denied
 *   8 inspect delivery -> found                           9 redeem delivery -> completing
 *  10 inbound stock credit (idempotent key) + finalize -> completed
 *  11 inventory movements and transfer audit fields        12 expiry denies inspect/redeem, nothing moves
 *  13 legacy plaintext transfer still works and is consumed once
 *  14 credit failure after redeem: transfer must be resumable by the same redeemer (no stuck state)
 * Tokens are never printed. Run:
 *   XDG_CONFIG_HOME=/tmp/skh-firebase-config npx firebase emulators:exec --only firestore,auth \
 *     --project demo-sokohai "node tools/test_r17_fix_stock_transfer_e2e.mjs" */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BLOCKED: emulator required (FIRESTORE_EMULATOR_HOST unset)'); process.exit(2); }
const PROJECT = 'demo-sokohai';
process.env.GCLOUD_PROJECT = PROJECT; process.env.GOOGLE_CLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); const db = admin.firestore();

const RUN = 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const OWN = 'own_' + RUN, EMP = 'emp_' + RUN, OTH = 'oth_' + RUN;
const BIZ = 'biz_' + RUN, STORE = 'st_' + RUN, PROD = 'prod_' + RUN;
const authOf = (uid) => ({ uid, token: { uid, email: uid + '@t.test', email_verified: true } });
let pass = 0, fail = 0;
const results = [];
async function test(name, fn) {
  try { await resetRl(); const d = await fn(); pass++; results.push({ name, pass: true }); console.log('  PASS ' + name + (d ? '  [' + d + ']' : '')); }
  catch (e) { fail++; results.push({ name, pass: false }); console.log('  FAIL ' + name + '\n       ' + String((e && e.message) || e).slice(0, 400)); }
}
const assert = (c, m) => { if (!c) throw new Error('assert: ' + m); };
const eq = (a, b, m) => { if (a !== b) throw new Error('assert: ' + m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); };
async function resetRl() { const s = await db.collection('rate_limits').get(); await Promise.all(s.docs.map((d) => d.ref.delete())); }
async function call(name, uid, data) {
  const fn = fns[name];
  if (typeof fn !== 'function' || !fn.run) throw new Error('callable ' + name + ' is not exported');
  try { return { ok: true, data: await fn.run({ data: data || {}, auth: authOf(uid), rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: String((e && e.message) || '') }; }
}
const readT = async (id) => (await db.doc('stock_transfers/' + id).get()).data() || {};
const readP = async () => (await db.doc('products/' + PROD).get()).data() || {};
const denied = (r, codes, m) => { assert(!r.ok, m + ': expected refusal, got ok'); assert(codes.indexOf(r.code) !== -1, m + ': code ' + r.code + ' not in ' + codes.join('/') + ' (' + r.message + ')'); };
async function mkTransfer(id, extra) {
  await db.doc('stock_transfers/' + id).set(Object.assign({
    transferId: id, shopOwnerId: OWN, productId: PROD, productName: 'Sukari', quantity: 3,
    sourceBranch: 'Head Office', destBranch: 'Tawi B', status: 'awaiting_pickup', createdAt: new Date().toISOString(),
  }, extra || {}));
}

/* ---- fixtures: one business, one store, owner + staff (redeemer) + stranger, one product with stock 10 ---- */
await db.doc('users/' + OWN).set({ uid: OWN, businessId: BIZ, storeId: STORE, shopOwnerUid: OWN });
await db.doc('users/' + EMP).set({ uid: EMP, businessId: BIZ, storeId: STORE, shopOwnerUid: OWN });
await db.doc('users/' + OTH).set({ uid: OTH, businessId: 'biz_other_' + RUN, storeId: 'st_other_' + RUN, shopOwnerUid: OTH });
await db.doc('businesses/' + BIZ).set({ ownerUid: OWN, businessName: 'Sukari Shop ' + RUN });
await db.doc('stores/' + STORE).set({ ownerUid: OWN, businessId: BIZ, storeName: 'Head Office' });
await db.doc('products/' + PROD).set({ userId: OWN, businessId: BIZ, storeId: STORE, title: 'Sukari', price: 3000, stock: 10 });

console.log('\n[R-10 E2E: happy path]');
const T1 = 'tx1_' + RUN;
let PT1 = '', DT1 = '';
await test('1 create transfer: outbound stock movement (TRANSFER) reduces stock 10 -> 7', async () => {
  const out = await call('inventoryAdjust', OWN, { productId: PROD, delta: -3, movementType: 'TRANSFER', source: 'STOCK_TRANSFER_OUT',
    reason: 'Stock transfer to Tawi B', idempotencyKey: 'transfer-out-' + T1, businessId: BIZ, storeId: STORE });
  assert(out.ok, JSON.stringify(out));
  await mkTransfer(T1);
  eq((await readP()).stock, 7, 'stock after outbound');
  return 'stock 7';
});
await test('2 owner issues pickup + delivery tokens (server); tokens returned once, stored only as hashes', async () => {
  const r = await call('stockTransferIssueTokens', OWN, { transferId: T1 });
  assert(r.ok, JSON.stringify(r));
  PT1 = r.data.pickupToken; DT1 = r.data.deliveryToken;
  assert(/^PT-/.test(PT1) && /^DT-/.test(DT1), 'token shape');
  const rec = await readT(T1);
  eq(rec.pickupToken, undefined, 'no plaintext pickup token stored'); eq(rec.deliveryToken, undefined, 'no plaintext delivery token stored');
  assert(/^[0-9a-f]{64}$/.test(rec.pickupTokenHash) && /^[0-9a-f]{64}$/.test(rec.deliveryTokenHash), 'hash stored');
  assert(rec.tokenExpiresAt && Date.parse(rec.tokenExpiresAt) > Date.now() + 70 * 3600e3, '72h expiry');
  return 'hash-only, 72h';
});
await test('3a inspect pickup token: found, read-only (record unchanged)', async () => {
  const before = JSON.stringify(await readT(T1));
  const r = await call('stockTransferTokenInspect', EMP, { token: PT1 });
  assert(r.ok && r.data.found && r.data.kind === 'pickup' && r.data.transferId === T1, JSON.stringify(r));
  eq(JSON.stringify(await readT(T1)), before, 'inspect did not change the record');
});
await test('3b inspect delivery token while still awaiting pickup: not found (not yet in transit)', async () => {
  const r = await call('stockTransferTokenInspect', EMP, { token: DT1 });
  assert(r.ok && r.data.found === false, JSON.stringify(r));
});
await test('4a wrong owner cannot issue tokens for someone else\'s transfer', async () => {
  const T9 = 'tx9_' + RUN; await mkTransfer(T9);
  denied(await call('stockTransferIssueTokens', OTH, { transferId: T9 }), ['permission-denied'], 'stranger issue');
  eq((await readT(T9)).pickupTokenHash, undefined, 'no hash written');
});
await test('5 wrong transfer binding: pickup token of T1 cannot redeem another transfer T2', async () => {
  const T2 = 'tx2_' + RUN; await mkTransfer(T2);
  const i2 = await call('stockTransferIssueTokens', OWN, { transferId: T2 }); assert(i2.ok, 'issue T2');
  denied(await call('stockTransferTokenRedeem', EMP, { transferId: T2, kind: 'pickup', token: PT1 }), ['failed-precondition'], 'cross-transfer redeem');
  eq((await readT(T2)).status, 'awaiting_pickup', 'T2 untouched');
  return 'T2 untouched';
});
await test('6 redeem pickup token (staff) -> in_transit, pickedUpBy/At recorded', async () => {
  const r = await call('stockTransferTokenRedeem', EMP, { transferId: T1, kind: 'pickup', token: PT1 });
  assert(r.ok && r.data.status === 'in_transit', JSON.stringify(r));
  const rec = await readT(T1);
  eq(rec.status, 'in_transit', 'status'); eq(rec.pickedUpBy, EMP, 'pickedUpBy'); assert(rec.pickupTokenUsedAt, 'used-at recorded');
});
await test('7 replay of the pickup token is refused and nothing moves', async () => {
  const before = JSON.stringify(await readT(T1));
  denied(await call('stockTransferTokenRedeem', EMP, { transferId: T1, kind: 'pickup', token: PT1 }), ['failed-precondition'], 'replay pickup');
  eq(JSON.stringify(await readT(T1)), before, 'record unchanged after replay');
});
await test('8 inspect delivery token now in transit: found', async () => {
  const r = await call('stockTransferTokenInspect', EMP, { token: DT1 });
  assert(r.ok && r.data.found && r.data.kind === 'delivery' && r.data.transferId === T1, JSON.stringify(r));
});
await test('9 redeem delivery token -> completing, redeemedBy recorded', async () => {
  const r = await call('stockTransferTokenRedeem', OWN, { transferId: T1, kind: 'delivery', token: DT1 });
  assert(r.ok && r.data.status === 'completing', JSON.stringify(r));
  const rec = await readT(T1); eq(rec.status, 'completing', 'status'); eq(rec.redeemedBy, OWN, 'redeemedBy');
});
await test('10a wrong user cannot finalize (only the redeemer)', async () => {
  denied(await call('stockTransferFinalize', OTH, { transferId: T1 }), ['permission-denied', 'failed-precondition'], 'stranger finalize');
  eq((await readT(T1)).status, 'completing', 'still completing');
});
await test('10b inbound credit (idempotent key) then finalize -> completed', async () => {
  const cr = await call('inventoryAdjust', OWN, { productId: PROD, delta: 3, movementType: 'TRANSFER', source: 'ONBOARDING_TRANSFER',
    reason: 'Onboarding stock transfer received', idempotencyKey: 'onboarding-receive-' + T1, businessId: BIZ, storeId: STORE });
  assert(cr.ok, JSON.stringify(cr));
  const f = await call('stockTransferFinalize', OWN, { transferId: T1 }); assert(f.ok, JSON.stringify(f));
  eq((await readT(T1)).status, 'completed', 'completed');
  eq((await readP()).stock, 10, 'stock back to 10 after out (-3) and in (+3)');
});
await test('11 stock movements and transfer audit fields exist and name the actors', async () => {
  const outM = (await db.doc('inventory_movements/adjust_transfer-out-' + T1).get()).data() || {};
  const inM = (await db.doc('inventory_movements/adjust_onboarding-receive-' + T1).get()).data() || {};
  eq(outM.quantity, -3, 'outbound quantity'); eq(outM.actorUid, OWN, 'outbound actor');
  eq(inM.quantity, 3, 'inbound quantity'); eq(inM.actorUid, OWN, 'inbound actor');
  const rec = await readT(T1);
  eq(rec.tokensIssuedBy, OWN, 'issuer recorded'); eq(rec.pickedUpBy, EMP, 'pickup actor'); eq(rec.redeemedBy, OWN, 'delivery actor'); eq(rec.completedBy, OWN, 'completer');
  return 'movements + actors';
});

console.log('\n[R-10 E2E: expiry]');
await test('12 expired tokens: inspect and redeem refused, nothing moves', async () => {
  const TE = 'txe_' + RUN; await mkTransfer(TE);
  const i = await call('stockTransferIssueTokens', OWN, { transferId: TE }); assert(i.ok, 'issue');
  await db.doc('stock_transfers/' + TE).update({ tokenExpiresAt: new Date(Date.now() - 1000).toISOString() });
  const ins = await call('stockTransferTokenInspect', EMP, { token: i.data.pickupToken });
  denied(ins, ['failed-precondition'], 'expired inspect'); assert(/expired/.test(ins.message), 'expired reason: ' + ins.message);
  denied(await call('stockTransferTokenRedeem', EMP, { transferId: TE, kind: 'pickup', token: i.data.pickupToken }), ['failed-precondition'], 'expired redeem');
  eq((await readT(TE)).status, 'awaiting_pickup', 'nothing moved');
  return 'expired, nothing moved';
});

console.log('\n[R-10 E2E: legacy transfer]');
await test('13 legacy plaintext transfer: inspect ok, redeem once, replay refused, plaintext cleared', async () => {
  const TL = 'txl_' + RUN; const PL = 'PT-LEG' + RUN.slice(-6).toUpperCase();
  await mkTransfer(TL, { pickupToken: PL });
  const ins = await call('stockTransferTokenInspect', EMP, { token: PL });
  assert(ins.ok && ins.data.found && ins.data.transferId === TL, 'legacy inspect ' + JSON.stringify(ins));
  const r = await call('stockTransferTokenRedeem', EMP, { transferId: TL, kind: 'pickup', token: PL });
  assert(r.ok && r.data.status === 'in_transit', JSON.stringify(r));
  const rec = await readT(TL); eq(rec.pickupToken, 'USED', 'legacy plaintext replaced by USED marker');
  denied(await call('stockTransferTokenRedeem', EMP, { transferId: TL, kind: 'pickup', token: PL }), ['failed-precondition'], 'legacy replay');
});

console.log('\n[R-10 E2E: credit failure after redeem]');
await test('14 credit fails after delivery redeem: the SAME redeemer can resume (no stuck transfer)', async () => {
  const TR = 'txr_' + RUN; await mkTransfer(TR, { status: 'awaiting_pickup' });
  const i = await call('stockTransferIssueTokens', OWN, { transferId: TR }); assert(i.ok, 'issue');
  const PKr = i.data.pickupToken, DKr = i.data.deliveryToken;
  assert((await call('stockTransferTokenRedeem', EMP, { transferId: TR, kind: 'pickup', token: PKr })).ok, 'pickup');
  assert((await call('stockTransferTokenRedeem', OWN, { transferId: TR, kind: 'delivery', token: DKr })).ok, 'delivery');
  // simulate the browser's credit step failing (product missing on this device): no credit, no finalize.
  // Resume: the redeemer must be able to find the transfer again and finish it.
  const ins = await call('stockTransferTokenInspect', OWN, { token: DKr });
  assert(ins.ok && ins.data.found && ins.data.kind === 'delivery' && ins.data.transferId === TR, 'resume inspect: ' + JSON.stringify(ins));
  const again = await call('stockTransferTokenRedeem', OWN, { transferId: TR, kind: 'delivery', token: DKr });
  assert(again.ok && again.data.already === true, 'resume redeem (idempotent for same redeemer): ' + JSON.stringify(again));
  const cr = await call('inventoryAdjust', OWN, { productId: PROD, delta: 3, movementType: 'TRANSFER', source: 'ONBOARDING_TRANSFER',
    reason: 'Onboarding stock transfer received', idempotencyKey: 'onboarding-receive-' + TR, businessId: BIZ, storeId: STORE });
  assert(cr.ok, 'credit on resume');
  const f = await call('stockTransferFinalize', OWN, { transferId: TR }); assert(f.ok, 'finalize on resume');
  eq((await readT(TR)).status, 'completed', 'completed after resume');
  // a DIFFERENT user must not be able to resume someone else's completing delivery
  // another user gets found:false (reveals nothing) and cannot redeem it
  const i2 = await call('stockTransferTokenInspect', OTH, { token: DKr });
  assert(i2.ok && i2.data.found === false, 'other user inspect must not reveal the transfer: ' + JSON.stringify(i2));
  denied(await call('stockTransferTokenRedeem', OTH, { transferId: TR, kind: 'delivery', token: DKr }), ['failed-precondition'], 'other user redeem');
  return 'resumed and completed';
});

console.log('\n[INFO, not counted: staff redeemer for delivery]');
{
  const TS = 'txs_' + RUN; await mkTransfer(TS, { status: 'awaiting_pickup' });
  const i = await call('stockTransferIssueTokens', OWN, { transferId: TS });
  await call('stockTransferTokenRedeem', EMP, { transferId: TS, kind: 'pickup', token: i.data.pickupToken });
  const d = await call('stockTransferTokenRedeem', EMP, { transferId: TS, kind: 'delivery', token: i.data.deliveryToken });
  const c = await call('inventoryAdjust', EMP, { productId: PROD, delta: 3, movementType: 'TRANSFER', source: 'ONBOARDING_TRANSFER',
    reason: 'Onboarding stock transfer received', idempotencyKey: 'onboarding-receive-' + TS, businessId: BIZ, storeId: STORE });
  console.log('  INFO staff delivery redeem=' + (d.ok ? 'ok' : d.code) + ' ; staff stock credit=' + (c.ok ? 'ok' : c.code + ' ' + c.message) + ' ; transfer status=' + (await readT(TS)).status + ' (token already consumed) -> OWNER DECISION');
}
console.log(`\nSTOCK TRANSFER E2E: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
