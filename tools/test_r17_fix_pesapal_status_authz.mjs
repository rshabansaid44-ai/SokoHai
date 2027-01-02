#!/usr/bin/env node
/* [R17 FIX F-04 2026-12-29] pesapalTransactionStatus authorisation + minimal payload.
 * Before fix: any signed-in user, with any orderTrackingId, gets the raw PesaPal payload back and
 *             triggers settlement for a paid transaction.
 * After fix:  only the initiator (ppinit_ record) or an admin may query; a stranger is denied
 *             before any settlement; the response carries a whitelisted status subset only.
 * Local PesaPal HTTP stub only (never the live provider). Emulator only.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_r17_fix_pesapal_status_authz.mjs" */
import { createRequire } from 'node:module';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BLOCKED: emulators required'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
process.env.GCLOUD_PROJECT = PROJECT; process.env.GOOGLE_CLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: PROJECT + '.appspot.com' });
process.env.PESAPAL_CONSUMER_KEY = 'stub-key'; process.env.PESAPAL_CONSUMER_SECRET = 'stub-secret';
process.env.ADMIN_EMAILS = 'admin@sokohai.test';
const PP = new Map();
const stub = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const u = new URL(req.url, 'http://stub');
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (u.pathname === '/v3/api/Auth/RequestToken') return send(200, { token: 'stub-token', expiryDate: new Date(Date.now() + 300000).toISOString(), status: '200' });
  if (req.headers.authorization !== 'Bearer stub-token') return send(401, { error: { message: 'unauthorised' } });
  if (u.pathname === '/v3/api/Transactions/GetTransactionStatus') {
    const id = u.searchParams.get('orderTrackingId') || ''; const t = PP.get(id);
    if (!t) return send(200, { status_code: 0, payment_status_description: 'INVALID', order_tracking_id: id, amount: 0, currency: 'TZS', status: '200' });
    return send(200, { status_code: t.status_code, payment_status_description: 'Completed', status_description: 'Completed', order_tracking_id: id,
      merchant_reference: t.merchant_reference, amount: t.amount, currency: 'TZS', payment_account: '2557XXXXXXXX', confirmation_code: 'CONF-F4', status: '200' });
  }
  return send(404, { error: { message: 'stub: unknown route' } });
});
await new Promise(r => stub.listen(0, '127.0.0.1', r));
process.env.PESAPAL_BASE_URL = 'http://127.0.0.1:' + stub.address().port + '/v3';
const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const db = require('firebase-admin').firestore();
let pass = 0, fail = 0;
async function test(n, f) { try { await f(); pass++; console.log('  PASS ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ': ' + (e && e.message)); } }
const ok = (c, m) => { if (!c) throw new Error(m); };
async function st(uid, email, tid) {
  const token = { uid, email: email || (uid + '@u.test'), email_verified: true };
  try { return { ok: true, data: await fns.pesapalTransactionStatus.run({ data: { orderTrackingId: tid }, auth: { uid, token }, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e.code || '', message: e.message || '' }; }
}
const u = Date.now().toString(36);
const TID = 'TXF4' + u, NOINIT = 'TXNOINIT' + u, BUYER = 'buyF4' + u, EVE = 'eveF4' + u, ADM = 'adminF4' + u;
PP.set(TID, { amount: 5000, status_code: 1, merchant_reference: TID });
PP.set(NOINIT, { amount: 5000, status_code: 1, merchant_reference: NOINIT });
await db.doc('escrow_holds/ppinit_' + TID).set({ uid: BUYER, amount: 5000 });
const OID = 'oF4' + u;
await db.doc('orders/' + OID).set({ buyerId: BUYER, sellerId: 'sellerF4' + u, amount: 5000, status: 'pending', paymentRef: TID, paymentVerified: false });

console.log('\n[F-04] pesapalTransactionStatus authorisation and payload');
await test('initiator (buyer) gets a status result', async () => {
  const r = await st(BUYER, null, TID);
  ok(r.ok && r.data && r.data.ok === true, 'buyer denied: ' + JSON.stringify(r));
});
await test('initiator payload is a whitelisted subset (no amount, merchant_reference, payment_account, confirmation_code)', async () => {
  const r = await st(BUYER, null, TID);
  const raw = (r.data && r.data.raw) || {};
  const bad = ['amount', 'merchant_reference', 'payment_account', 'confirmation_code'].filter(k => k in raw);
  ok(bad.length === 0, 'raw still carries: ' + bad.join(','));
  ok(raw.status_code === 1 && raw.payment_status_description === 'Completed', 'status fields missing (client needs them)');
});
await test('stranger is denied and gets no raw payload', async () => {
  const r = await st(EVE, null, TID);
  ok(!r.ok && r.code === 'permission-denied', 'stranger not denied: ' + JSON.stringify(r).slice(0, 200));
});
await test('stranger call does not change the order (no settlement triggered)', async () => {
  // Fresh transaction + order so the snapshot is taken BEFORE any call (the buyer's own call may settle legitimately).
  const T2 = 'TXF4B' + u, O2 = 'oF4b' + u;
  PP.set(T2, { amount: 5000, status_code: 1, merchant_reference: T2 });
  await db.doc('escrow_holds/ppinit_' + T2).set({ uid: BUYER, amount: 5000 });
  await db.doc('orders/' + O2).set({ buyerId: BUYER, sellerId: 'sellerF4b' + u, amount: 5000, status: 'pending', paymentRef: T2, paymentVerified: false });
  const snap = JSON.stringify((await db.doc('orders/' + O2).get()).data());
  await st(EVE, null, T2);
  const after = JSON.stringify((await db.doc('orders/' + O2).get()).data());
  ok(after === snap, 'order changed by a stranger call: ' + after.slice(0, 160));
});
await test('paid transaction without a ppinit record is denied to non-admins (fail-closed read)', async () => {
  const r = await st(EVE, null, NOINIT);
  ok(!r.ok && r.code === 'permission-denied', 'no-ppinit tx not denied: ' + JSON.stringify(r).slice(0, 200));
});
await test('admin can still query any transaction', async () => {
  const r = await st(ADM, 'admin@sokohai.test', TID);
  ok(r.ok && r.data && r.data.ok === true, 'admin denied: ' + JSON.stringify(r).slice(0, 200));
});

stub.close();
console.log('\nR17 FIX F-04 PESAPAL STATUS AUTHZ: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
