#!/usr/bin/env node
/* [R7 D1 2026-12-26] stockTransferFinalize must not complete a transfer without a
 * verified destination stock credit on the server.
 * Emulator only (Firestore). Run:
 *   XDG_CONFIG_HOME=/tmp/skh-firebase-config npx firebase emulators:exec --only firestore \
 *     --project demo-sokohai "node tools/test_stock_transfer_finalize_credit.mjs"
 * Cases:
 *   A no credit movement at all                       -> refused, stays completing
 *   B credit for a DIFFERENT product                   -> refused
 *   C credit with the wrong quantity (+1 instead of +3) -> refused
 *   D credit with the wrong sign (-3, an outbound)     -> refused
 *   E credit made by a DIFFERENT user than finalizer   -> refused
 *   F correct credit (+3, same product, same actor)    -> completed, stock restored
 *   G retry after completion                           -> idempotent ok, no double effect
 * Fixtures are valid: a real owner, business, store, product and real inventoryAdjust credits.
 */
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

const RUN = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const OWN = 'own_' + RUN, EMP = 'emp_' + RUN;
const BIZ = 'biz_' + RUN, STORE = 'st_' + RUN, PROD = 'prod_' + RUN, PROD2 = 'prod2_' + RUN;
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
const readP = async (id) => (await db.doc('products/' + id).get()).data() || {};
async function mkCompleting(id) {
  // Transfer already redeemed by OWN (status completing); outbound already deducted 10 -> 7.
  await db.doc('stock_transfers/' + id).set({
    transferId: id, shopOwnerId: OWN, productId: PROD, productName: 'Sukari', quantity: 3,
    sourceBranch: 'Head Office', destBranch: 'Tawi B', status: 'completing', redeemedBy: OWN,
    createdAt: new Date().toISOString(),
  });
}
const credit = (uid, productId, delta, transferId, extra) => call('inventoryAdjust', uid, Object.assign({
  productId, delta, movementType: 'TRANSFER', source: 'ONBOARDING_TRANSFER',
  reason: 'Onboarding stock transfer received', idempotencyKey: 'onboarding-receive-' + transferId,
  businessId: BIZ, storeId: STORE }, extra || {}));
const finalize = (uid, id) => call('stockTransferFinalize', uid, { transferId: id });

/* ---- fixtures ---- */
await db.doc('users/' + OWN).set({ uid: OWN, businessId: BIZ, storeId: STORE, shopOwnerUid: OWN });
await db.doc('users/' + EMP).set({ uid: EMP, businessId: BIZ, storeId: STORE, shopOwnerUid: OWN });
await db.doc('businesses/' + BIZ).set({ ownerUid: OWN, businessName: 'Sukari Shop ' + RUN });
await db.doc('stores/' + STORE).set({ ownerUid: OWN, businessId: BIZ, storeName: 'Head Office' });
for (const p of [PROD, PROD2]) {
  await db.doc('products/' + p).set({ userId: OWN, businessId: BIZ, storeId: STORE, title: 'Sukari', price: 3000, stock: 10 });
}

console.log('\n[D1 stock transfer finalize: verified destination credit]');

await test('A no credit movement: finalize refused, transfer stays completing', async () => {
  const T = 'fa_' + RUN; await mkCompleting(T);
  const r = await finalize(OWN, T);
  assert(!r.ok, 'finalize must be refused without credit, got ok');
  assert(r.code === 'failed-precondition', 'code ' + r.code + ' ' + r.message);
  eq((await readT(T)).status, 'completing', 'status unchanged');
  return 'refused: ' + r.code;
});

await test('B credit for a different product: refused', async () => {
  const T = 'fb_' + RUN; await mkCompleting(T);
  const c = await credit(OWN, PROD2, 3, T); assert(c.ok, 'fixture credit on PROD2: ' + JSON.stringify(c));
  const r = await finalize(OWN, T);
  assert(!r.ok && r.code === 'failed-precondition', 'wrong product must be refused: ' + JSON.stringify(r));
  eq((await readT(T)).status, 'completing', 'status unchanged');
  return 'refused';
});

await test('C credit with wrong quantity (+1 instead of +3): refused', async () => {
  const T = 'fc_' + RUN; await mkCompleting(T);
  const c = await credit(OWN, PROD, 1, T); assert(c.ok, 'fixture credit +1: ' + JSON.stringify(c));
  const r = await finalize(OWN, T);
  assert(!r.ok && r.code === 'failed-precondition', 'wrong quantity must be refused: ' + JSON.stringify(r));
  eq((await readT(T)).status, 'completing', 'status unchanged');
  return 'refused';
});

await test('D credit with wrong sign (-3, an outbound movement): refused', async () => {
  const T = 'fd_' + RUN; await mkCompleting(T);
  const c = await credit(OWN, PROD, -3, T); assert(c.ok, 'fixture movement -3: ' + JSON.stringify(c));
  const r = await finalize(OWN, T);
  assert(!r.ok && r.code === 'failed-precondition', 'outbound sign must be refused: ' + JSON.stringify(r));
  eq((await readT(T)).status, 'completing', 'status unchanged');
  return 'refused';
});

await test('E credit made by a different user than the finalizer: refused', async () => {
  const T = 'fe_' + RUN; await mkCompleting(T);
  // Fixture: inventoryAdjust refuses EMP's own credit (business scope), so the forged-actor
  // movement is written directly with the same shape. This tests the finalize check only.
  await db.doc('inventory_movements/adjust_onboarding-receive-' + T).set({
    movementId: 'adjust_onboarding-receive-' + T, type: 'TRANSFER', movementType: 'TRANSFER',
    source: 'ONBOARDING_TRANSFER', productId: PROD, variantId: null, sku: null, unitId: null,
    quantity: 3, previousStock: 7, resultingStock: 10, actorUid: EMP, createdBy: EMP, ownerUid: OWN,
    businessId: BIZ, storeId: STORE, createdAt: new Date().toISOString() });
  const r = await finalize(OWN, T);
  assert(!r.ok && r.code === 'failed-precondition', 'credit by other actor must be refused: ' + JSON.stringify(r));
  eq((await readT(T)).status, 'completing', 'status unchanged');
  return 'refused';
});

await test('F correct credit (+3, same product, same actor): completed, stock 7 -> 10', async () => {
  const T = 'ff_' + RUN; await mkCompleting(T);
  await db.doc('products/' + PROD).update({ stock: 7 });
  const c = await credit(OWN, PROD, 3, T); assert(c.ok, 'credit: ' + JSON.stringify(c));
  const r = await finalize(OWN, T); assert(r.ok, 'finalize: ' + JSON.stringify(r));
  eq((await readT(T)).status, 'completed', 'completed');
  eq((await readP(PROD)).stock, 10, 'stock restored');
  return 'completed';
});

await test('G retry after completion: idempotent, no double effect', async () => {
  const T = 'fg_' + RUN; await mkCompleting(T);
  await db.doc('products/' + PROD).update({ stock: 7 });
  assert((await credit(OWN, PROD, 3, T)).ok, 'credit');
  assert((await finalize(OWN, T)).ok, 'first finalize');
  const again = await finalize(OWN, T);
  assert(again.ok && again.data && again.data.already === true, 'retry: ' + JSON.stringify(again));
  eq((await readP(PROD)).stock, 10, 'no double credit');
  return 'idempotent';
});

console.log(`\nSTOCK TRANSFER FINALIZE CREDIT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
