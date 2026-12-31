#!/usr/bin/env node
/* [COUPON 2026-12-29] Coupon redemption on the emulator (no real money, no live PesaPal).
 * Covers: server-computed discount + split, atomic/idempotent apply, single-use per buyer, maxUses,
 * expired reservations, release, Wallet and PesaPal payment paths, failed/pending/amount-mismatch
 * PesaPal settlements, client-amount tampering, and rules that block browser writes.
 * Run: FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 GCLOUD_PROJECT=demo-sokohai \
 *      XDG_CONFIG_HOME=/home/user/.xdg node tools/test_coupon_redemption_emulator.mjs
 * Expected fixture: order of 2 x 20,000 product = 40,300 gross (server price, incl. escrow fee).
 * 10% coupon -> discount 4,030; platform 60% = 2,418; seller 40% = 1,612; buyer pays 36,270. */
import './lib/synthetic_auth.mjs'; // [SECURITY HARDENING PHASE 1] test harness: synthetic-uid Auth lookups
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST, AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (!FS_HOST || !AUTH_HOST) { console.error('BLOCKED: emulators zinahitajika.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
process.env.GCLOUD_PROJECT = PROJECT; process.env.GOOGLE_CLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: PROJECT + '.appspot.com' });
delete process.env.PESAPAL_CONSUMER_KEY; delete process.env.PESAPAL_CONSUMER_SECRET; delete process.env.PESAPAL_ALLOW_LIVE;

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin');
const db = admin.firestore();
const R = fns._inventoryReservationForTest; // exposes settlePesaPalPayment for the PesaPal path (no network)

let pass = 0, fail = 0;
async function test(name, fn) { try { await fn(); pass++; console.log('  PASS ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message)); } }
const eq = (a, b, m) => { if (a !== b) throw new Error(m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); };
const ok = (c, m) => { if (!c) throw new Error(m); };
async function call(name, uid, data) {
  try {
    return { ok: true, data: await fns[name].run({ data: data || {}, auth: { uid, token: { uid, email: uid + '@u.test', email_verified: true } }, rawRequest: { headers: {} }, acceptsStreaming: false }) };
  } catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
const bal = async (u) => Number(((await db.doc('users/' + u).get()).data() || {}).walletBalance || 0);
const T = Date.now().toString(36);
const S = 'cpS' + T, STR = 'cpX' + T; // seller, stranger
const P = 'cpP' + T;
const buyers = {}; for (const k of ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8']) buyers[k] = k + 'cp' + T;
const CODE = ('CPN' + T).toUpperCase().slice(0, 20);
const CODE_OVR = ('CPO' + T).toUpperCase().slice(0, 20);
const CODE_EXP = ('CPE' + T).toUpperCase().slice(0, 20), CODE_REL = ('CPR' + T).toUpperCase().slice(0, 20);
const CODE_BAD = ('CPB' + T).toUpperCase().slice(0, 20), CODE_FIX = ('CPF' + T).toUpperCase().slice(0, 20);
const FUTURE = '2030-01-01T00:00:00.000Z';

await db.doc('users/' + S).set({ walletBalance: 0 });
await db.doc('users/' + STR).set({ walletBalance: 100000 });
for (const u of Object.values(buyers)) await db.doc('users/' + u).set({ walletBalance: 100000 });
await db.doc('products/' + P).set({ title: 'Redio', userId: S, price: 20000, stock: 500, status: 'active' });
const coupon = (code, extra) => db.doc('coupons/' + code).set(Object.assign({ type: 'percent', value: 10, minOrderTSh: 0, maxUses: 100, usedCount: 0,
  expiresAt: FUTURE, active: true, platformSharePct: 60, sellerSharePct: 40 }, extra || {}));
await coupon(CODE, { maxUses: 3 });
await coupon(CODE_EXP, { maxUses: 1 });
await coupon(CODE_REL, { maxUses: 1 });
await coupon(CODE_OVR, { maxUses: 1 });
await coupon(CODE_BAD, { platformSharePct: 60, sellerSharePct: 30 });
await coupon(CODE_FIX, { type: 'fixed', value: 50000 });
const oid = (n) => 'cpo_' + n + '_' + T;
const order = (n, buyerKey, extra) => db.doc('orders/' + oid(n)).set(Object.assign({ buyerId: buyers[buyerKey], sellerId: S, amount: 40000, status: 'payment_pending', paymentStatus: 'pending',
  items: [{ productId: P, id: P, title: 'Redio', price: 20000, qty: 2, quantity: 2, sellerId: S }], itemTitle: 'Coupon test order', date: new Date().toISOString() }, extra || {}));
const red = async (code, n) => (await db.doc('coupon_redemptions/' + code + '__' + oid(n)).get()).data() || {};
const usedCount = async (code) => Number(((await db.doc('coupons/' + code).get()).data() || {}).usedCount || 0);

console.log('\nCOUPON REDEMPTION — emulator');

// ---- apply: authorisation, eligibility and server-side split ----
await order(1, 'b1');
await order(2, 'b1');
await order(3, 'b1');
await test('apply: only the buyer of the order may apply a coupon', async () => {
  const r = await call('couponApply', STR, { orderId: oid(1), code: CODE });
  eq(r.code, 'permission-denied', 'stranger refused');
  eq((await db.doc('orders/' + oid(1)).get()).data().amount, 40000, 'order untouched');
});
await test('apply: services are refused (no split-aware settlement for services yet)', async () => {
  await order('svc', 'b1', { collectionName: 'services' });
  const r = await call('couponApply', buyers.b1, { orderId: oid('svc'), code: CODE });
  eq(r.code, 'failed-precondition', 'refused'); ok(/coupon_services_not_supported/.test(r.message), r.message);
});
await test('apply: negotiated orders are refused', async () => {
  await order('neg', 'b1', { negotiationId: 'n1' });
  const r = await call('couponApply', buyers.b1, { orderId: oid('neg'), code: CODE });
  ok(/coupon_negotiation_not_supported/.test(r.message || ''), r.message);
});
await test('apply: unknown coupon code', async () => {
  const r = await call('couponApply', buyers.b1, { orderId: oid(1), code: 'NOPE' + T });
  ok(/coupon_not_found/.test(r.message || ''), r.message);
});
await test('apply: campaign split not configured (sum != 100) is refused', async () => {
  await order('bad', 'b1');
  const r = await call('couponApply', buyers.b1, { orderId: oid('bad'), code: CODE_BAD });
  ok(/coupon_split_not_configured/.test(r.message || ''), r.message);
});
await test('apply: discount larger than the order is refused', async () => {
  await order('big', 'b1');
  const r = await call('couponApply', buyers.b1, { orderId: oid('big'), code: CODE_FIX });
  ok(/coupon_exceeds_order/.test(r.message || ''), r.message);
});
await test('apply: server computes discount, split and payable (10% of 40,000 = 4,000; 60/40 split)', async () => {
  const r = await call('couponApply', buyers.b1, { orderId: oid(1), code: CODE });
  ok(r.ok, JSON.stringify(r));
  eq(r.data.grossTSh, 40000, 'gross'); eq(r.data.discountTSh, 4000, 'discount');
  eq(r.data.platformTSh, 2400, 'platform share'); eq(r.data.sellerTSh, 1600, 'seller share');
  eq(r.data.payableTSh, 36000, 'payable');
  const o = (await db.doc('orders/' + oid(1)).get()).data();
  eq(o.amount, 36000, 'order amount now the payable'); eq(o.couponOriginalAmount, 40000, 'original kept for release');
  const rd = await red(CODE, 1);
  eq(rd.status, 'reserved', 'redemption reserved'); eq(rd.buyerUid, buyers.b1, 'buyer recorded');
  eq(await usedCount(CODE), 0, 'reserved does not consume maxUses');
});
await test('apply: idempotent retry returns the same numbers and creates nothing new', async () => {
  const r = await call('couponApply', buyers.b1, { orderId: oid(1), code: CODE });
  ok(r.ok && r.data.already === true, JSON.stringify(r)); eq(r.data.payableTSh, 36000, 'same payable');
  eq((await db.collection('coupon_redemptions').where('code', '==', CODE).get()).size, 1, 'one redemption');
});
await test('apply: a second order of the same buyer with the same coupon is refused (single use per buyer)', async () => {
  const r = await call('couponApply', buyers.b1, { orderId: oid(2), code: CODE });
  ok(/coupon_already_used/.test(r.message || ''), r.message);
});
await test('apply: an order can carry only one coupon', async () => {
  const r = await call('couponApply', buyers.b1, { orderId: oid(1), code: CODE_EXP });
  ok(/coupon_already_on_order/.test(r.message || ''), r.message);
});

// ---- tampering: client amounts are never trusted ----
await test('wallet: a client-sent pre-coupon total is refused and nothing is debited', async () => {
  const r = await call('orderWalletPay', buyers.b1, { orderIds: [oid(1)], expectedTotal: 40000 });
  eq(r.ok, false, 'refused'); eq(await bal(buyers.b1), 100000, 'no debit');
});
await test('wallet: a forged/lowered stored order amount is refused before any debit (PRICE_CHANGED)', async () => {
  await db.doc('orders/' + oid(1)).update({ amount: 30000 });
  const r = await call('orderWalletPay', buyers.b1, { orderIds: [oid(1)] });
  ok(/PRICE_CHANGED/.test(r.message || ''), r.message); eq(await bal(buyers.b1), 100000, 'no debit');
  await db.doc('orders/' + oid(1)).update({ amount: 36000 });
});

// ---- Wallet path: pay, idempotency, settlement, release ----
let walletRef = null;
await test('wallet: pays the server payable (36,270), coupon paid, maxUses consumed once', async () => {
  const r = await call('orderWalletPay', buyers.b1, { orderIds: [oid(1)], expectedTotal: 36000 });
  ok(r.ok, JSON.stringify(r)); eq(r.data.applied, 36000, 'applied'); eq(r.data.refunded, 0, 'no refund');
  eq(await bal(buyers.b1), 100000 - 36000, 'buyer debited the payable only, not the gross');
  const o = (await db.doc('orders/' + oid(1)).get()).data();
  eq(o.status, 'held', 'held'); eq(o.paymentVerified, true, 'verified');
  const h = (await db.doc('escrow_holds/order_' + oid(1)).get()).data(); eq(h.amount, 36000, 'hold amount');
  eq((await red(CODE, 1)).status, 'paid', 'redemption paid'); eq(await usedCount(CODE), 1, 'usedCount 1');
  walletRef = o.paymentRef;
});
await test('wallet: replaying the payment does not debit or consume the coupon again', async () => {
  const r = await call('orderWalletPay', buyers.b1, { orderIds: [oid(1)] });
  ok(r.ok && r.data.already === true, JSON.stringify(r));
  eq(await bal(buyers.b1), 100000 - 36000, 'no double debit'); eq(await usedCount(CODE), 1, 'no double count');
});
await test('apply after payment is refused', async () => {
  const r = await call('couponApply', buyers.b1, { orderId: oid(1), code: CODE });
  ok(r.ok === false, 'refused'); ok(/failed-precondition|already|Oda/.test((r.code || '') + (r.message || '')), r.message);
});
await test('release after payment is refused (coupon_already_paid)', async () => {
  const r = await call('couponRelease', buyers.b1, { orderId: oid(1) });
  ok(/coupon_already_paid/.test(r.message || ''), r.message);
});
await test('escrow release: seller gets payable - platform fee + platform-funded share (seller pays only its 40%)', async () => {
  const code = await call('orderDeliveryCodeIssue', buyers.b1, { orderId: oid(1) }); ok(code.ok, JSON.stringify(code));
  ok((await call('orderConfirmDelivery', S, { orderId: oid(1), code: code.data.code })).ok, 'confirm');
  const before = await bal(S);
  const r = await call('escrowRelease', buyers.b1, { orderId: oid(1) }); ok(r.ok, JSON.stringify(r));
  const o = (await db.doc('orders/' + oid(1)).get()).data();
  const fee = Number(r.data && r.data.split && r.data.split.platformFee);
  ok(Number.isFinite(fee), 'platform fee reported: ' + JSON.stringify(r.data));
  eq(o.sellerEarned, 36000 - fee - 0 + 2400, 'sellerEarned formula');
  eq((await bal(S)) - before, o.sellerEarned, 'seller credited exactly sellerEarned');
});

// ---- Single-use per buyer / maxUses ----
await test('single-use: buyer b1 cannot apply the same coupon to a new order after paying', async () => {
  const r = await call('couponApply', buyers.b1, { orderId: oid(3), code: CODE });
  ok(/coupon_already_used/.test(r.message || ''), r.message);
});
await order(4, 'b2');
await test('maxUses: other buyers still use the campaign (usedCount 1 of 3)', async () => {
  const r = await call('couponApply', buyers.b2, { orderId: oid(4), code: CODE }); ok(r.ok, JSON.stringify(r));
  eq(r.data.payableTSh, 36000, 'same server math for a second buyer');
});
// ---- PesaPal path ----
await order(5, 'b3');
await test('PesaPal: apply then a settlement at the GROSS amount is not paid (amount mismatch)', async () => {
  ok((await call('couponApply', buyers.b3, { orderId: oid(5), code: CODE })).ok, 'apply');
  const tid = 'SKH_cpA_' + T;
  await db.doc('orders/' + oid(5)).update({ paymentRef: tid, paymentMethod: 'pesapal' });
  const out = await R.settlePesaPalPayment({ paid: true, trackingId: tid, merchantReference: tid, amount: 40000, currency: 'TZS', method: 'pesapal' }, 'test');
  eq(out.settled.length, 0, 'nothing settled at the gross amount');
  eq((await db.doc('orders/' + oid(5)).get()).data().status, 'payment_pending', 'order still unpaid');
  eq((await red(CODE, 5)).status, 'reserved', 'redemption still reserved'); eq(await usedCount(CODE), 1, 'usedCount unchanged');
});
await test('PesaPal: a PENDING/FAILED status (not paid) settles nothing and keeps the reservation', async () => {
  const out = await R.settlePesaPalPayment({ paid: false, trackingId: 'SKH_cpA_' + T, merchantReference: 'SKH_cpA_' + T, amount: 36000, currency: 'TZS' }, 'test');
  eq(out.settled.length, 0, 'nothing settled');
  eq((await red(CODE, 5)).status, 'reserved', 'reserved'); eq(await usedCount(CODE), 1, 'usedCount unchanged');
});
await test('PesaPal: an OVERPAYMENT (gross) is routed to price review, not settled', async () => {
  const tid = 'SKH_cpO_' + T;
  await order(11, 'b7');
  ok((await call('couponApply', buyers.b7, { orderId: oid(11), code: CODE_OVR })).ok, 'apply');
  await db.doc('orders/' + oid(11)).update({ paymentRef: tid, paymentMethod: 'pesapal' });
  const out = await R.settlePesaPalPayment({ paid: true, trackingId: tid, merchantReference: tid, amount: 40000, currency: 'TZS', method: 'pesapal' }, 'test');
  eq(out.settled.length, 0, 'not settled'); const o = (await db.doc('orders/' + oid(11)).get()).data();
  eq(o.paymentStatus, 'price_review', 'review'); eq(o.paymentVerified, undefined, 'not verified');
});
await test('PesaPal: COMPLETED at the payable amount settles, marks the redemption paid, consumes maxUses', async () => {
  const tid = 'SKH_cpA_' + T;
  const out = await R.settlePesaPalPayment({ paid: true, trackingId: tid, merchantReference: tid, amount: 36000, currency: 'TZS', method: 'pesapal' }, 'test');
  ok(out.settled.length >= 1, 'settled: ' + JSON.stringify(out));
  eq((await db.doc('orders/' + oid(5)).get()).data().paymentVerified, true, 'verified');
  eq((await red(CODE, 5)).status, 'paid', 'redemption paid'); eq(await usedCount(CODE), 2, 'usedCount 2');
});
await test('PesaPal: replayed IPN/status for the same transaction is idempotent', async () => {
  const tid = 'SKH_cpA_' + T;
  await R.settlePesaPalPayment({ paid: true, trackingId: tid, merchantReference: tid, amount: 36000, currency: 'TZS', method: 'pesapal' }, 'replay');
  eq(await usedCount(CODE), 2, 'no double count');
});
// maxUses: 2 paid (b1 wallet, b3 PesaPal) + b2 live reservation = 3 = cap, so the next buyer is refused
await test('maxUses: a new buyer is refused once paid uses + live reservations reach the cap', async () => {
  await order(6, 'b4');
  const r = await call('couponApply', buyers.b4, { orderId: oid(6), code: CODE });
  ok(/coupon_exhausted/.test(r.message || ''), r.message);
  eq((await db.doc('orders/' + oid(6)).get()).data().amount, 40000, 'order untouched');
});

// ---- Expired reservation & release ----
await test('expiry: an expired reservation no longer holds a slot; payment after expiry is refused', async () => {
  await order(8, 'b6');
  ok((await call('couponApply', buyers.b6, { orderId: oid(8), code: CODE_EXP })).ok, 'b6 reserves the only slot');
  await db.doc('coupon_redemptions/' + CODE_EXP + '__' + oid(8)).update({ expiresAtMs: Date.now() - 1000 });
  await order(9, 'b7');
  const other = await call('couponApply', buyers.b7, { orderId: oid(9), code: CODE_EXP });
  ok(other.ok, 'expired slot is free: ' + JSON.stringify(other));
  // b6 tries to pay after expiry: must not charge the discounted price
  const pay = await call('orderWalletPay', buyers.b6, { orderIds: [oid(8)] });
  ok(/coupon_expired|PRICE_CHANGED/.test(pay.message || ''), pay.message);
  eq(await bal(buyers.b6), 100000, 'no debit after expiry');
});
await test('release: an unpaid order can drop its coupon; amount returns to the gross; slot is freed', async () => {
  await order(10, 'b8');
  ok((await call('couponApply', buyers.b8, { orderId: oid(10), code: CODE_REL })).ok, 'apply');
  const r = await call('couponRelease', buyers.b8, { orderId: oid(10) }); ok(r.ok, JSON.stringify(r));
  const o = (await db.doc('orders/' + oid(10)).get()).data();
  eq(o.amount, 40000, 'gross restored'); eq(o.couponRedemptionId, undefined, 'coupon fields removed');
  eq((await red(CODE_REL, 10)).status, 'released', 'redemption released');
  // the slot is free again, and a re-apply works
  ok((await call('couponApply', buyers.b8, { orderId: oid(10), code: CODE_REL })).ok, 're-apply after release');
});
await test('release: only the buyer may release', async () => {
  const r = await call('couponRelease', STR, { orderId: oid(10) });
  eq(r.code, 'permission-denied', 'stranger refused');
});

// ---- Rules: browsers cannot write coupon money fields or redemptions ----
await test('rules: a browser cannot write coupon money fields on an order, nor coupon_redemptions', async () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  ok((await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}:securityRules`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } }) })).ok, 'rules load');
  const su = await (await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cp' + T + '@rules.test', password: 'secret123', returnSecureToken: true }) })).json();
  await db.doc('orders/rc' + T).set({ buyerId: su.localId, sellerId: S, amount: 1000, status: 'payment_pending' });
  const patch = (path, body, mask) => fetch(`http://${FS_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/${path}?${mask.map(f => 'updateMask.fieldPaths=' + f).join('&')}`, { method: 'PATCH', headers: { authorization: 'Bearer ' + su.idToken, 'content-type': 'application/json' }, body: JSON.stringify({ fields: body }) }).then(r => r.status);
  eq(await patch('orders/rc' + T, { amount: { integerValue: '1' } }, ['amount']), 403, 'amount');
  eq(await patch('orders/rc' + T, { couponDiscountTSh: { integerValue: '99999' } }, ['couponDiscountTSh']), 403, 'coupon discount');
  eq(await patch('orders/rc' + T, { couponRedemptionId: { stringValue: 'x' } }, ['couponRedemptionId']), 403, 'redemption id');
  eq(await patch('coupon_redemptions/x' + T, { status: { stringValue: 'paid' } }, ['status']), 403, 'redemption write');
  eq(await patch('coupons/' + CODE, { usedCount: { integerValue: '0' } }, ['usedCount']), 403, 'coupon write');
});

console.log(`\nCOUPON REDEMPTION: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
await admin.app().delete();
