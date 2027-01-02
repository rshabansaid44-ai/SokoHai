#!/usr/bin/env node
/* [PAYMENT AUDIT R17 2026-12-29] PesaPal flows against a LOCAL HTTP stub (never the live provider).
 *   PESAPAL_BASE_URL -> http://127.0.0.1:<random port>/v3 (host is not pay.pesapal.com, so pesapalLiveGuard is not triggered).
 *
 * Result kinds:
 *   PASS    behaviour is correct and verified.
 *   DEFECT  the defect described in PAYMENT_FINDINGS.md was REPRODUCED (expected behaviour is the opposite).
 *           A DEFECT is NOT a pass: it is listed in the summary and does not hide anything.
 *   FAIL    unexpected result (test or product error).
 *
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_pesapal_local_stub.mjs"
 * Exit code: 1 only on FAIL/ERROR. DEFECT lines are reported separately. */
import { createRequire } from 'node:module';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (!FS_HOST || !AUTH_HOST) {
  console.error('BLOCKED: FIRESTORE_EMULATOR_HOST na FIREBASE_AUTH_EMULATOR_HOST zinahitajika.\n' +
    '  Endesha: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_pesapal_local_stub.mjs"');
  process.exit(2);
}
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
process.env.GCLOUD_PROJECT = PROJECT;
process.env.GOOGLE_CLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: PROJECT + '.appspot.com' });
process.env.PESAPAL_CONSUMER_KEY = 'stub-key';
process.env.PESAPAL_CONSUMER_SECRET = 'stub-secret';
process.env.PESAPAL_REDIRECT_URL = 'https://sokohai.com/payment-return';
process.env.ADMIN_EMAILS = 'admin@sokohai.test';

/* ---------- LOCAL PesaPal stub (real HTTP server) ---------- */
const PP = new Map();      // trackingId -> { amount, status_code, merchant_reference }
const FAULT = new Map();   // trackingId -> { delayMs } | { http: 503|404 }
const LOG = [];            // request log (method + path only)
const SUBMITS = { n: 0 };  // SubmitOrderRequest calls reaching the provider
const stub = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const u = new URL(req.url, 'http://stub');
  LOG.push(req.method + ' ' + u.pathname);
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (u.pathname === '/v3/api/Auth/RequestToken') {
    return send(200, { token: 'stub-token', expiryDate: new Date(Date.now() + 300000).toISOString(), status: '200' });
  }
  if (req.headers.authorization !== 'Bearer stub-token') return send(401, { error: { message: 'unauthorised' } });
  if (u.pathname === '/v3/api/Transactions/SubmitOrderRequest') {
    const b = JSON.parse(body || '{}'); SUBMITS.n++;
    PP.set(b.id, { amount: b.amount, status_code: 0, merchant_reference: b.id });   // pending until markPaid()
    return send(200, { order_tracking_id: b.id, redirect_url: 'https://stub.invalid/pay/' + b.id, status: '200' });
  }
  if (u.pathname === '/v3/api/Transactions/GetTransactionStatus') {
    const id = u.searchParams.get('orderTrackingId') || '';
    const f = FAULT.get(id);
    if (f && f.delayMs) await new Promise(r => setTimeout(r, f.delayMs));
    if (f && f.http) return send(f.http, { error: { message: 'stub fault ' + f.http }, status: String(f.http) });
    const t = PP.get(id);
    if (!t) return send(200, { status_code: 0, payment_status_description: 'INVALID', order_tracking_id: id, amount: 0, currency: 'TZS', status: '200' });
    return send(200, { status_code: t.status_code, payment_status_description: t.status_code === 1 ? 'Completed' : 'Failed',
      order_tracking_id: id, merchant_reference: t.merchant_reference, amount: t.amount, currency: 'TZS', status: '200' });
  }
  return send(404, { error: { message: 'stub: unknown route' } });
});
await new Promise(r => stub.listen(0, '127.0.0.1', r));
const STUB_PORT = stub.address().port;
process.env.PESAPAL_BASE_URL = 'http://127.0.0.1:' + STUB_PORT + '/v3';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin');
const db = admin.firestore();

/* ---------- harness ---------- */
const results = [];
let group = '';
function assert(c, msg) { if (!c) throw new Error('assert: ' + msg); }
function eq(a, b, msg) { if (a !== b) throw new Error('assert: ' + msg + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); }
async function run(name, kind, fn) {
  if (kind === 'fixed') {
    // [R17 2026-12-29] The defect was reproduced before the fix and must now NOT reproduce on this route.
    // FIXED only when fn throws an EXPECTED refusal (a typed refusal code or NOT_REPRODUCED).
    // fn returning = defect still reproduces -> FAIL. Any other error -> FAIL (never silently counted as fixed).
    const FIXED_RE = /permission-denied|failed-precondition|unavailable|REQUEST_KEY_REUSED|NOT_REPRODUCED/;
    try { await fn(); }
    catch (e) {
      const msg = String((e && e.message) || e);
      if (FIXED_RE.test(msg)) { results.push({ group, name, status: 'FIXED', detail: '' }); console.log('  FIXED ' + name); return; }
      results.push({ group, name, status: 'FAIL', detail: 'unexpected error: ' + msg }); console.log('  FAIL ' + name + '\n       unexpected error: ' + msg); return;
    }
    results.push({ group, name, status: 'FAIL', detail: 'defect still reproduces after fix' });
    console.log('  FAIL ' + name + '\n       defect still reproduces after fix');
    return;
  }
  try {
    const detail = await fn();
    const status = kind === 'defect' ? 'DEFECT' : (kind === 'fixed' ? 'FIXED' : 'PASS');
    results.push({ group, name, status, detail: detail || '' });
    console.log('  ' + status + ' ' + name + (detail ? '\n       ' + detail : ''));
  } catch (e) {
    results.push({ group, name, status: 'FAIL', detail: (e && e.message) || String(e) });
    console.log('  FAIL ' + name + '\n       ' + ((e && e.message) || e));
  }
}
// kind 'defect': the callback returns a description when the defect is reproduced, and throws when it is not.
async function call(name, uid, data) {
  try {
    const r = await fns[name].run({ data: data || {}, auth: { uid, token: { uid, email: uid + '@t.test', email_verified: true } },
      rawRequest: { headers: {} }, acceptsStreaming: false });
    return { ok: true, data: r };
  } catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
async function expectOk(name, uid, data) {
  const r = await call(name, uid, data);
  assert(r.ok, name + ' failed: ' + r.code + ' ' + r.message);
  return r.data;
}
async function expectErr(name, uid, data, codes) {
  const r = await call(name, uid, data);
  if (r.ok) throw new Error('assert: ' + name + ' should be refused but succeeded: ' + String(JSON.stringify(r.data) || '').slice(0, 160));
  if (codes) assert(codes.includes(r.code), name + ' refused with ' + r.code + ' (' + r.message + '), want ' + codes.join('|'));
  return r;
}

async function callTok(name, auth, data) {
  try { const r = await fns[name].run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }); return { ok: true, data: r }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
const ipnCall = async (query) => {
  const res = { statusCode: 0, body: '', set() { return this; }, status(c) { this.statusCode = c; return this; }, type() { return this; }, send(b) { this.body = b; return this; } };
  await fns.pesapalIpn({ method: 'POST', query, body: {}, headers: {} }, res);
  return res;
};
const RUN = 'r' + Date.now().toString(36);
let seq = 0;
const nid = (p) => p + '_' + RUN + '_' + (++seq);
const uidOf = (p) => nid('u' + p);
async function mkUser(uid, bal) { await db.doc('users/' + uid).set({ uid, fullName: uid, walletBalance: bal || 0 }, { merge: true }); }
async function mkOrder(oid, { buyer, seller, amount, ref }) {
  // pricedByServer: the server-side price (negotiation / server-created order) is the lower bound used by settlement.
  await db.doc('orders/' + oid).set({ buyerId: buyer, sellerId: seller, amount, unitPrice: amount, quantity: 1,
    status: 'payment_pending', paymentStatus: 'pending', paymentVerified: false, paymentRef: ref || null,
    pricedByServer: true, priceSource: 'test_fixture', commerceType: 'product', itemTitle: 'Test', orderNumber: oid });
}
const holdOf = async (oid) => (await db.doc('escrow_holds/order_' + oid).get()).data() || null;
const orderOf = async (oid) => (await db.doc('orders/' + oid).get()).data() || {};
async function checkout(uid, tid, amount, extra) {
  const r = await expectOk('pesapalCheckout', uid, Object.assign({ orderTrackingId: tid, amount, description: 'test', merchantReference: tid }, extra || {}));
  return r;
}
const markPaid = (tid, amount) => PP.set(tid, { amount, status_code: 1, merchant_reference: tid });
const markFailed = (tid, amount) => PP.set(tid, { amount, status_code: 2, merchant_reference: tid });
async function setPpinit(tid, fields) { await db.doc('escrow_holds/ppinit_' + tid).set(fields, { merge: true }); }

/* ---------- Firestore read-failure injection (only for escrow_holds/ppinit_*.get) ---------- */
let injectPpinitReadFailure = false;
let injectPpinitCreateFailure = false;   // [R17 F-07] simulates a failed ppinit_ write
const origCollection = db.collection.bind(db);
db.collection = function (name) {
  const c = origCollection(name);
  if (name !== 'escrow_holds') return c;
  const origDoc = c.doc.bind(c);
  c.doc = (id) => {
    const r = origDoc(id);
    if (injectPpinitReadFailure && String(id).startsWith('ppinit_')) {
      r.get = () => Promise.reject(new Error('injected: Firestore read failure'));
    }
    if (injectPpinitCreateFailure && String(id).startsWith('ppinit_')) {
      r.create = () => Promise.reject(new Error('injected: Firestore write failure'));
    }
    return r;
  };
  return c;
};

async function main() {
  console.log('PesaPal local stub on http://127.0.0.1:' + STUB_PORT + '/v3 (live host NOT used)');

  group = 'settlement & ownership';
  console.log('\n[' + group + ']');
  {
    const A = uidOf('a'), B = uidOf('b'), Z = uidOf('z');
    await mkUser(A); await mkUser(B); await mkUser(Z);

    await run('T01 valid transaction: owner pays, order is held (escrow) once', 'pass', async () => {
      const tid = nid('TX1'), oid = nid('O1');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const r = await expectOk('pesapalTransactionStatus', A, { orderTrackingId: tid });
      eq(r.paid, true, 'paid');
      assert(r.settled.indexOf('order_' + oid) !== -1, 'order settled: ' + JSON.stringify(r.settled));
      eq((await orderOf(oid)).paymentStatus, 'paid', 'order paymentStatus');
      eq((await holdOf(oid)).payerUid, A, 'hold payer');
      return 'settled ' + r.settled.join(',');
    });

    await run('T02 invalid transaction: provider says FAILED -> nothing settled', 'pass', async () => {
      const tid = nid('TX2'), oid = nid('O2');
      await checkout(A, tid, 5000); markFailed(tid, 5000);
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const r = await expectOk('pesapalTransactionStatus', A, { orderTrackingId: tid });
      eq(r.paid, false, 'paid');
      eq(r.settled.length, 0, 'settled');
      eq((await orderOf(oid)).paymentStatus, 'pending', 'order untouched');
    });

    await run('T03 amount mismatch: PesaPal paid 3000 for an order priced 5000 -> not settled', 'pass', async () => {
      const tid = nid('TX3'), oid = nid('O3');
      await checkout(A, tid, 3000); markPaid(tid, 3000);
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const r = await expectOk('pesapalTransactionStatus', A, { orderTrackingId: tid });
      eq(r.settled.length, 0, 'settled');
      eq((await orderOf(oid)).paymentStatus, 'pending', 'order not paid');
    });

    await run('T04 wrong initiator: tx started by X, order bought by A -> payer_not_initiator', 'pass', async () => {
      const X = uidOf('x'); await mkUser(X);
      const tid = nid('TX4'), oid = nid('O4');
      await checkout(X, tid, 5000); markPaid(tid, 5000);
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      // [R17 F-04] Security property: refused with permission-denied (current), or ok with no settlement and no raw payload.
      const r = await call('pesapalTransactionStatus', A, { orderTrackingId: tid });
      if (r.ok) { eq((r.data.settled || []).length, 0, 'settled'); assert(r.data.raw === undefined || Object.keys(r.data.raw).indexOf('amount') === -1, 'raw payload leaked'); }
      else eq(r.code, 'permission-denied', 'refusal code');
      eq((await orderOf(oid)).paymentStatus, 'pending', 'order not paid');
    });

    await run('T05 F-1 (status route): no ppinit record -> unrelated caller is refused', 'fixed', async () => {
      const tid = nid('TX5'), oid = nid('O5');
      markPaid(tid, 5000);                       // paid at PesaPal, never created through pesapalCheckout
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const r = await expectOk('pesapalTransactionStatus', Z, { orderTrackingId: tid });   // Z is not the buyer
      assert(r.settled.indexOf('order_' + oid) !== -1, 'expected the defect to settle, got ' + JSON.stringify(r.settled));
      return 'REPRODUCED: caller Z (not buyer A) settled order ' + oid + ' with no ppinit record';
    });

    await run('T06 F-1b (status route): ppinit read failure -> refused, no settlement', 'fixed', async () => {
      const X = uidOf('x6'); await mkUser(X);
      const tid = nid('TX6'), oid = nid('O6');
      await checkout(X, tid, 5000); markPaid(tid, 5000);       // the record exists and names X
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      injectPpinitReadFailure = true;
      let r;
      try { r = await expectOk('pesapalTransactionStatus', A, { orderTrackingId: tid }); }
      finally { injectPpinitReadFailure = false; }
      assert(r.settled.indexOf('order_' + oid) !== -1, 'expected the defect to settle, got ' + JSON.stringify(r.settled));
      return 'REPRODUCED: with ppinit read failing, buyer A settled although the payment was started by X';
    });

    await run('T07 duplicate IPN / replayed callback: second settlement is a no-op', 'pass', async () => {
      // reuses T01's transaction: it was already settled, so a replay must settle nothing and not change the hold
      const tid = nid('TX7'), oid = nid('O7');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const first = await expectOk('pesapalTransactionStatus', A, { orderTrackingId: tid });
      eq(first.settled.length, 1, 'first settles once');
      const h1 = await holdOf(oid);
      const second = await expectOk('pesapalTransactionStatus', A, { orderTrackingId: tid });
      eq(second.settled.length, 0, 'replay settles nothing');
      const h2 = await holdOf(oid);
      eq(h2.amount, h1.amount, 'hold amount unchanged');
      eq(h2.verifiedAt, h1.verifiedAt, 'hold not rewritten');
    });

    await run('T07b duplicate IPN through the real pesapalIpn HTTP handler (ack 200 both times, settled once)', 'pass', async () => {
      const tid = nid('TX7B'), oid = nid('O7B');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const hit = () => new Promise((resolve, reject) => {
        const res = { statusCode: 0, body: '', set() { return this; }, status(c) { this.statusCode = c; return this; },
          type() { return this; }, send(b) { this.body = b; resolve(this); return this; } };
        const req = { method: 'POST', query: { OrderTrackingId: tid, OrderNotificationType: 'IPNCHANGE' }, body: {}, headers: {} };
        Promise.resolve(fns.pesapalIpn(req, res)).catch(reject);
      });
      const r1 = await hit(), r2 = await hit();
      eq(r1.statusCode, 200, 'ack 1'); eq(r2.statusCode, 200, 'ack 2');
      eq(JSON.parse(r2.body).orderTrackingId, tid, 'ack echoes tracking id');
      const ev = (await db.collection('pesapal_ipn_events').where('orderTrackingId', '==', tid).get()).docs.map(d => d.data());
      eq(ev.length, 2, 'two IPN audit rows');
      const settled = ev.map(e => e.settledCount).sort();
      eq(JSON.stringify(settled), JSON.stringify([0, 1]), 'exactly one IPN settled the order');
      eq((await orderOf(oid)).paymentStatus, 'paid', 'order paid once');
    });

    await run('T08 concurrent duplicate settlement (3 parallel callbacks) -> paid exactly once', 'pass', async () => {
      const tid = nid('TX8'), oid = nid('O8');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const rs = await Promise.all([1, 2, 3].map(() => call('pesapalTransactionStatus', A, { orderTrackingId: tid })));
      assert(rs.every(r => r.ok), 'all three calls must succeed: ' + JSON.stringify(rs.filter(r => !r.ok)));
      const total = rs.reduce((n, r) => n + r.data.settled.length, 0);
      eq(total, 1, 'settled across calls');
      eq((await orderOf(oid)).paymentStatus, 'paid', 'order paid');
    });

    await run('T12 F-2 (status route): another user\'s transaction -> refused, no provider payload', 'fixed', async () => {
      const tid = nid('TX12');
      await checkout(A, tid, 5000); markPaid(tid, 5000);      // A's payment
      const r = await expectOk('pesapalTransactionStatus', Z, { orderTrackingId: tid });   // Z is not the initiator
      assert(r.raw && r.raw.amount === 5000, 'expected raw provider payload to be returned');
      return 'REPRODUCED: non-owner Z received raw PesaPal payload (amount ' + r.raw.amount + ', merchant_reference ' + r.raw.merchant_reference + ')';
    });
  }

  group = 'provider failures & retries';
  console.log('\n[' + group + ']');
  {
    const A = uidOf('pa'), B = uidOf('pb'); await mkUser(A); await mkUser(B);

    await run('T09 provider timeout (16 s > 15 s deadline) -> typed unavailable, nothing paid', 'pass', async () => {
      const tid = nid('TX9'), oid = nid('O9');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      FAULT.set(tid, { delayMs: 16000 });
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      const r = await expectErr('pesapalTransactionStatus', A, { orderTrackingId: tid }, ['unavailable']);
      assert(/PAYMENT_PROVIDER_UNAVAILABLE/.test(r.message), 'message: ' + r.message);
      FAULT.delete(tid);
      eq((await orderOf(oid)).paymentStatus, 'pending', 'order not paid on timeout');
      return 'code=' + r.code;
    });

    await run('T10 provider unavailable (HTTP 503) -> typed unavailable, nothing paid', 'pass', async () => {
      const tid = nid('TX10'), oid = nid('O10');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      FAULT.set(tid, { http: 503 });
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      await expectErr('pesapalTransactionStatus', A, { orderTrackingId: tid }, ['unavailable']);
      FAULT.delete(tid);
      eq((await orderOf(oid)).paymentStatus, 'pending', 'order not paid on 503');
    });

    await run('T11 settlement retry: outage in sweep, then success -> settled once, no second settlement', 'pass', async () => {
      const tid = nid('TX11'), oid = nid('O11');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      await setPpinit(tid, { createdAt: new Date(Date.now() - 3600e3).toISOString(), reconcileState: 'open', reconcileAttempts: 0 });
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      FAULT.set(tid, { http: 503 });
      const s1 = await fns._pesapalReconcileForTest(Date.now());
      assert(s1.unavailable >= 1, 'sweep 1 should see outage: ' + JSON.stringify(s1));
      eq((await db.doc('escrow_holds/ppinit_' + tid).get()).data().reconcileState, 'open', 'still open after outage');
      FAULT.delete(tid);
      const s2 = await fns._pesapalReconcileForTest(Date.now());
      assert(s2.settled >= 1, 'sweep 2 should settle: ' + JSON.stringify(s2));
      eq((await orderOf(oid)).paymentStatus, 'paid', 'order paid after retry');
      const s3 = await fns._pesapalReconcileForTest(Date.now());
      eq((await db.doc('escrow_holds/ppinit_' + tid).get()).data().reconcileState, 'settled', 'record settled');
      eq((await holdOf(oid)).payerUid, A, 'single hold, payer unchanged after 3rd sweep');
      eq(s3.settled, 0, 'third sweep settles nothing new');
      await setPpinit(tid, { reconcileState: 'settled' });
    });

    await run('T13 F-4 sweep: PesaPal 404 (transient) for a PAID tx during 48h sweep -> record stays open, never expired', 'fixed', async () => {
      const tid = nid('TX13'), oid = nid('O13');
      await checkout(A, tid, 5000); markPaid(tid, 5000);
      await setPpinit(tid, { createdAt: new Date(Date.now() - 49 * 3600e3).toISOString(), reconcileState: 'open', reconcileAttempts: 0 });
      await mkOrder(oid, { buyer: A, seller: B, amount: 5000, ref: tid });
      FAULT.set(tid, { http: 404 });
      await fns._pesapalReconcileForTest(Date.now());
      FAULT.delete(tid);
      const st = (await db.doc('escrow_holds/ppinit_' + tid).get()).data().reconcileState;
      if (st === 'expired_unpaid') return 'REPRODUCED: provider 404 (transient) on a paid tx -> reconcileState=expired_unpaid, order still unpaid';
      if (st !== 'open') return 'REPRODUCED: unexpected state ' + st;
      throw new Error('NOT_REPRODUCED: sweep kept reconcileState=open on provider 404');
    });

    await run('T13b sweep: provider CONFIRMS not paid (HTTP 200) after 48h -> expired_unpaid (business rule kept)', 'pass', async () => {
      const tid = nid('TX13B');
      await checkout(A, tid, 5000);                 // provider holds it as status 0 (not paid), answers 200
      await setPpinit(tid, { createdAt: new Date(Date.now() - 49 * 3600e3).toISOString(), reconcileState: 'open', reconcileAttempts: 0 });
      await fns._pesapalReconcileForTest(Date.now());
      eq((await db.doc('escrow_holds/ppinit_' + tid).get()).data().reconcileState, 'expired_unpaid', 'state');
    });
  }

  group = 'wallet / entitlements (consumers of the same ownership check)';
  console.log('\n[' + group + ']');
  {
    await run('T14 F-02 walletAdjust: deposit with a tx that has NO ppinit -> refused, caller not credited', 'fixed', async () => {
      const Z = uidOf('wz'); await mkUser(Z, 0);
      const tid = nid('TX14');
      markPaid(tid, 5000);                         // paid at PesaPal, no SokoHai initiator record
      const r = await call('walletAdjust', Z, { docId: Z, amountTSh: 5000, type: 'deposit', orderTrackingId: tid });
      if (r.ok) return 'REPRODUCED: caller ' + Z + ' credited wallet 5000 from a transaction with no SokoHai initiator record';
      eq((await db.doc('users/' + Z).get()).data().walletBalance, 0, 'balance unchanged');
      throw new Error('NOT_REPRODUCED: walletAdjust refused (' + r.code + ')');
    });

    await run('T15 walletAdjust deposit with a tx started by ANOTHER user -> permission-denied', 'pass', async () => {
      const X = uidOf('wx'), Z = uidOf('wz2'); await mkUser(X); await mkUser(Z);
      const tid = nid('TX15');
      await checkout(X, tid, 5000); markPaid(tid, 5000);
      await expectErr('walletAdjust', Z, { docId: Z, amountTSh: 5000, type: 'deposit', orderTrackingId: tid }, ['permission-denied']);
      eq((await db.doc('users/' + Z).get()).data().walletBalance, 0, 'balance unchanged');
    });

    await run('T16 walletAdjust deposit amount != paid amount -> refused, nothing credited', 'pass', async () => {
      const Z = uidOf('wz3'); await mkUser(Z, 0);
      const tid = nid('TX16');
      await checkout(Z, tid, 5000); markPaid(tid, 5000);
      await expectErr('walletAdjust', Z, { docId: Z, amountTSh: 9000, type: 'deposit', orderTrackingId: tid }, ['failed-precondition']);
      eq((await db.doc('users/' + Z).get()).data().walletBalance, 0, 'balance unchanged');
    });

    await run('T17 withdrawal duplicate (same requestKey, same amount) -> debited once', 'pass', async () => {
      const W = uidOf('w'); await mkUser(W, 100000);
      const data = { amountTSh: 10000, channel: 'mobile', account: '255712345678', requestKey: 'K_' + RUN };
      const a = await expectOk('withdrawalRequest', W, data);
      const b = await expectOk('withdrawalRequest', W, data);
      eq(a.already, undefined, 'first is new');
      eq(b.already, true, 'second is already');
      eq((await db.doc('users/' + W).get()).data().walletBalance, 90000, 'debited once');
    });

    await run('T18 F-6 (withdrawal): same requestKey, different amount -> REQUEST_KEY_REUSED', 'fixed', async () => {
      const W = uidOf('w2'); await mkUser(W, 100000);
      const key = 'K2_' + RUN;
      await expectOk('withdrawalRequest', W, { amountTSh: 10000, channel: 'mobile', account: '255712345678', requestKey: key });
      const b = await expectOk('withdrawalRequest', W, { amountTSh: 20000, channel: 'mobile', account: '255799999999', requestKey: key });
      assert(b.already === true, 'expected already:true');
      eq(b.amount, 10000, 'returned amount is the original');
      eq((await db.doc('users/' + W).get()).data().walletBalance, 90000, 'no second debit');
      return 'REPRODUCED: caller asked 20000 to 255799999999, got already:true amount 10000; no mismatch error';
    });

    await run('T19 F-07 checkout: ppinit_ write fails -> refused BEFORE any provider order is created', 'fixed', async () => {
      const A2 = uidOf('a19'); await mkUser(A2);
      const tid = nid('TX19'); const before = SUBMITS.n;
      injectPpinitCreateFailure = true;
      let r;
      try { r = await call('pesapalCheckout', A2, { orderTrackingId: tid, amount: 5000, description: 'test', merchantReference: tid }); }
      finally { injectPpinitCreateFailure = false; }
      if (r.ok) return 'REPRODUCED: checkout returned a payment redirect although the ppinit_ record was NOT written (provider orders submitted: ' + (SUBMITS.n - before) + ')';
      if (SUBMITS.n !== before) return 'REPRODUCED: provider order submitted before the record was written';
      throw new Error('NOT_REPRODUCED: checkout refused (' + r.code + ') and no provider order was created');
    });

    await run('T19b checkout: ppinit_ written BEFORE the provider order, redirect returned, record links the tracking id', 'pass', async () => {
      const A3 = uidOf('a19b'); await mkUser(A3);
      const tid = nid('TX19B');
      const r = await expectOk('pesapalCheckout', A3, { orderTrackingId: tid, amount: 5000, description: 'test', merchantReference: tid });
      assert(r.redirectUrl, 'redirect url');
      const rec = (await db.doc('escrow_holds/ppinit_' + tid).get()).data();
      eq(rec.uid, A3, 'initiator uid'); eq(rec.reconcileState, 'open', 'reconcile state');
      eq(rec.pesapalTrackingId, tid, 'provider tracking id linked');
    });

    await run('T20 F-01/R-01 IPN: paid PesaPal tx with NO ppinit_ record is NOT settled; parked for admin review', 'pass', async () => {
      const B20 = uidOf('b20'), S20 = uidOf('s20'); await mkUser(B20); await mkUser(S20);
      const tid = nid('TX20'), oid = nid('O20');
      markPaid(tid, 5000);                          // paid at PesaPal; no SokoHai checkout record exists
      await mkOrder(oid, { buyer: B20, seller: S20, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid, OrderNotificationType: 'IPNCHANGE' });
      assert((await holdOf(oid)) === null, 'no escrow hold without ppinit_');
      eq((await orderOf(oid)).paymentVerified, false, 'order stays unpaid');
      const rv = (await db.doc('payment_reviews/unmatched_' + tid).get()).data() || {};
      eq(rv.state, 'UNAPPLIED', 'review parked');
      return 'parked payment_reviews/unmatched_' + tid + ' state=' + rv.state;
    });

    await run('T21 F-01 admin link: non-admin caller refused, nothing settled', 'pass', async () => {
      const B = uidOf('b21'), S = uidOf('s21'), X = uidOf('x21'); await mkUser(B); await mkUser(S); await mkUser(X);
      const tid = nid('TX21'), oid = nid('O21');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      const r = await callTok('pesapalAdminLink', { uid: X, token: { uid: X, email: X + '@t.test', email_verified: true, firebase: { sign_in_second_factor: 'totp' } } },
        { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: B, reason: 'buyer confirmed by phone call', evidence: 'support ticket 123' });
      assert(!r.ok && r.code === 'permission-denied', 'non-admin refused: ' + r.code + ' ' + r.message);
      assert((await holdOf(oid)) === null, 'nothing settled');
    });

    await run('T22 F-01 admin link without MFA second factor -> refused, nothing settled', 'pass', async () => {
      const B = uidOf('b22'), S = uidOf('s22'); await mkUser(B); await mkUser(S);
      const tid = nid('TX22'), oid = nid('O22'); const ADM = uidOf('adm22');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      const r = await callTok('pesapalAdminLink', { uid: ADM, token: { uid: ADM, admin: true, email: 'a@t.test', email_verified: true } },
        { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: B, reason: 'buyer confirmed by phone call', evidence: 'support ticket 123' });
      assert(!r.ok && r.code === 'failed-precondition', 'MFA required: ' + r.code + ' ' + r.message);
      assert((await holdOf(oid)) === null, 'nothing settled without MFA');
    });

    await run('T23 F-01 admin link: short reason / missing evidence -> invalid-argument', 'pass', async () => {
      const B = uidOf('b23'), S = uidOf('s23'); await mkUser(B); await mkUser(S);
      const tid = nid('TX23'), oid = nid('O23'); const ADM = uidOf('adm23');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      const tok = { uid: ADM, token: { uid: ADM, admin: true, email: 'a@t.test', email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
      const r1 = await callTok('pesapalAdminLink', tok, { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: B, reason: 'short', evidence: 'support ticket 123' });
      assert(!r1.ok && r1.code === 'invalid-argument', 'short reason refused: ' + r1.code);
      const r2 = await callTok('pesapalAdminLink', tok, { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: B, reason: 'buyer confirmed by phone call', evidence: '' });
      assert(!r2.ok && r2.code === 'invalid-argument', 'missing evidence refused: ' + r2.code);
      assert((await holdOf(oid)) === null, 'nothing settled');
    });

    await run('T24 F-01 admin link: target owned by the named buyer, live PesaPal verification -> settled once, review LINKED', 'pass', async () => {
      const B = uidOf('b24'), S = uidOf('s24'); await mkUser(B); await mkUser(S);
      const tid = nid('TX24'), oid = nid('O24'); const ADM = uidOf('adm24');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      assert((await holdOf(oid)) === null, 'parked first');
      const tok = { uid: ADM, token: { uid: ADM, admin: true, email: 'a@t.test', email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
      const r = await callTok('pesapalAdminLink', tok, { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: B,
        reason: 'buyer confirmed by phone call', evidence: 'support ticket 123' });
      assert(r.ok, 'link ok: ' + r.code + ' ' + r.message);
      eq(r.data.state, 'LINKED', 'state');
      eq(r.data.settled.length, 1, 'settled exactly once');
      const h = await holdOf(oid);
      assert(h !== null && h.payerUid === B && h.amount === 5000, 'hold for the named buyer');
      eq((await orderOf(oid)).paymentVerified, true, 'order paid');
      const rv = (await db.doc('payment_reviews/unmatched_' + tid).get()).data() || {};
      eq(rv.state, 'LINKED', 'review closed as LINKED');
      return 'linked to ' + rv.linkedTo;
    });

    await run('T25 F-01 admin link: target owned by ANOTHER user -> refused, nothing settled', 'pass', async () => {
      const B = uidOf('b25'), S = uidOf('s25'), OTHER = uidOf('o25'); await mkUser(B); await mkUser(S); await mkUser(OTHER);
      const tid = nid('TX25'), oid = nid('O25'); const ADM = uidOf('adm25');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      const tok = { uid: ADM, token: { uid: ADM, admin: true, email: 'a@t.test', email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
      const r = await callTok('pesapalAdminLink', tok, { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: OTHER,
        reason: 'buyer confirmed by phone call', evidence: 'support ticket 123' });
      assert(!r.ok && r.code === 'failed-precondition', 'owner mismatch refused: ' + r.code);
      assert((await holdOf(oid)) === null, 'nothing settled for a mismatched owner');
    });

    await run('T26 F-01 admin link replayed -> already, no second settlement, no second hold', 'pass', async () => {
      const B = uidOf('b26'), S = uidOf('s26'); await mkUser(B); await mkUser(S);
      const tid = nid('TX26'), oid = nid('O26'); const ADM = uidOf('adm26');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      const tok = { uid: ADM, token: { uid: ADM, admin: true, email: 'a@t.test', email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
      const data = { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: B, reason: 'buyer confirmed by phone call', evidence: 'support ticket 123' };
      const r1 = await callTok('pesapalAdminLink', tok, data); assert(r1.ok, 'first link ok ' + r1.code);
      const h1 = await holdOf(oid);
      const r2 = await callTok('pesapalAdminLink', tok, data);
      assert(r2.ok && r2.data.already === true, 'replay is already: ' + JSON.stringify(r2));
      const h2 = await holdOf(oid);
      eq(h2.verifiedAt, h1.verifiedAt, 'hold not rewritten');
    });

    await run('T27 F-01 admin reject: review REJECTED with refundRequired; a later IPN cannot reopen or settle it', 'pass', async () => {
      const B = uidOf('b27'), S = uidOf('s27'); await mkUser(B); await mkUser(S);
      const tid = nid('TX27'), oid = nid('O27'); const ADM = uidOf('adm27');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      const tok = { uid: ADM, token: { uid: ADM, admin: true, email: 'a@t.test', email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
      const r = await callTok('pesapalAdminLink', tok, { pesapalTrackingId: tid, action: 'reject', reason: 'payer identity could not be confirmed', evidence: 'no match in support log' });
      assert(r.ok && r.data.refundRequired === true, 'rejected: ' + r.code);
      await ipnCall({ OrderTrackingId: tid });
      assert((await holdOf(oid)) === null, 'never settled after reject');
      const rv = (await db.doc('payment_reviews/unmatched_' + tid).get()).data() || {};
      eq(rv.state, 'REJECTED', 'still REJECTED');
    });

    await run('T28 F-11 IPN with merchant reference only (no OrderTrackingId) -> acknowledged, nothing settled', 'pass', async () => {
      const B = uidOf('b28'), S = uidOf('s28'); await mkUser(B); await mkUser(S);
      const tid = nid('TX28'), oid = nid('O28');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await setPpinit(tid, { kind: 'pesapal_init', uid: B, pesapalTrackingId: tid });
      const res = await ipnCall({ OrderMerchantReference: tid });
      eq(res.statusCode, 200, 'ack 200');
      assert((await holdOf(oid)) === null, 'nothing settled from a reference-only IPN');
    });

    await run('T29 R-08 checkout with an orderTrackingId outside PesaPal rules (space, >50 chars) -> invalid-argument, no provider call', 'pass', async () => {
      const A = uidOf('a29'); await mkUser(A);
      const before = SUBMITS.n;
      await expectErr('pesapalCheckout', A, { orderTrackingId: 'bad id!', amount: 1000, description: 'x', merchantReference: 'x' }, ['invalid-argument']);
      await expectErr('pesapalCheckout', A, { orderTrackingId: 'X'.repeat(51), amount: 1000, description: 'x', merchantReference: 'x' }, ['invalid-argument']);
      eq(SUBMITS.n, before, 'no SubmitOrderRequest reached the provider');
    });

    await run('T30 R-08/F-01 ppinit recorded for a DIFFERENT PesaPal transaction does not vouch for this one -> parked, not settled', 'pass', async () => {
      const B = uidOf('b30'), S = uidOf('s30'); await mkUser(B); await mkUser(S);
      const tid = nid('TX30'), oid = nid('O30');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await setPpinit(tid, { kind: 'pesapal_init', uid: B, pesapalTrackingId: 'SOMEONE-ELSE-TX' });
      await ipnCall({ OrderTrackingId: tid });
      assert((await holdOf(oid)) === null, 'mismatched record does not settle');
      const rv = (await db.doc('payment_reviews/unmatched_' + tid).get()).data() || {};
      eq(rv.state, 'UNAPPLIED', 'parked for review');
    });

    /* ---- R-01 / R-08 additional controls (OWNER 2026-12-31) ---- */
    group = 'R-01 / R-08 controls';
    console.log('\n[' + group + ']');
    await run('T31 admin link needs finance.manage: a support-role caller with MFA is refused, nothing settled', 'pass', async () => {
      const B = uidOf('b31'), S = uidOf('s31'); await mkUser(B); await mkUser(S);
      const tid = nid('TX31'), oid = nid('O31'); const SUP = uidOf('sup31');
      markPaid(tid, 5000); await mkOrder(oid, { buyer: B, seller: S, amount: 5000, ref: tid });
      await ipnCall({ OrderTrackingId: tid });
      const tok = { uid: SUP, token: { uid: SUP, role: 'support', email: 's@t.test', email_verified: true, firebase: { sign_in_second_factor: 'totp' } } };
      const r = await callTok('pesapalAdminLink', tok, { pesapalTrackingId: tid, action: 'link', targetKey: 'order_' + oid, initiatorUid: B,
        reason: 'buyer confirmed by phone call', evidence: 'support ticket 123' });
      assert(!r.ok && r.code === 'permission-denied', 'support refused: ' + r.code + ' ' + r.message);
      assert((await holdOf(oid)) === null, 'nothing settled');
      eq(((await db.doc('payment_reviews/unmatched_' + tid).get()).data() || {}).state, 'UNAPPLIED', 'review kept as UNAPPLIED');
    });

    await run('T32 R-08 duplicate: a checkout reference that already has a provider order is refused, no second submit', 'pass', async () => {
      const A = uidOf('a32'); await mkUser(A);
      const tid = nid('REF32');
      await checkout(A, tid, 5000);
      const before = SUBMITS.n;
      const r = await call('pesapalCheckout', A, { orderTrackingId: tid, amount: 5000, description: 'x', merchantReference: tid });
      assert(!r.ok && r.code === 'already-exists', 'duplicate refused: ' + r.code + ' ' + r.message);
      eq(SUBMITS.n, before, 'no second SubmitOrderRequest');
    });

    await run('T33 R-08 tampering: merchantReference with a slash or spaces is refused before any provider call', 'pass', async () => {
      const A = uidOf('a33'); await mkUser(A);
      const before = SUBMITS.n;
      await expectErr('pesapalCheckout', A, { orderTrackingId: nid('OK33'), amount: 1000, description: 'x', merchantReference: 'a/b c' }, ['invalid-argument']);
      eq(SUBMITS.n, before, 'no provider call');
    });

    /* ---- entitlements & wallet: every PesaPal-paid grant needs the caller's own ppinit_ record (F-02/F-03/F-01) ---- */
    group = 'entitlements & wallet (PesaPal)';
    console.log('\n[' + group + ']');
    const FEES_ON = { boost: true, subscription: true, agent_registration: true, deposit: true, commission: true };
    const prevCfg = (await db.doc('system/config').get()).data() || null;
    await db.doc('system/config').set({ fees: FEES_ON }, { merge: true });
    const mkProduct = async (pid, owner) => { await db.doc('products/' + pid).set({ userId: owner, title: 'P', status: 'active', price: 1000, stock: 5 }, { merge: true }); };
    const boostArgs = (pid, tid) => ({ kind: 'boost', collectionName: 'products', itemId: pid, orderTrackingId: tid, targetViews: 1000, boostDays: 3 });

    await run('E01 boost: PesaPal paid, NO ppinit_ record -> refused, product not boosted', 'pass', async () => {
      const A = uidOf('ea1'); await mkUser(A); const pid = nid('PR1'); await mkProduct(pid, A);
      const tid = nid('TXE1'); markPaid(tid, 5000);
      await expectErr('entitlementGrant', A, boostArgs(pid, tid), ['failed-precondition']);
      eq(((await db.doc('products/' + pid).get()).data() || {}).isBoosted, undefined, 'not boosted');
    });

    await run('E02 boost: record owned by the caller -> boosted; the SAME tx cannot pay a second boost (usage cap)', 'pass', async () => {
      const A = uidOf('ea2'); await mkUser(A); const p1 = nid('PR2a'), p2 = nid('PR2b'); await mkProduct(p1, A); await mkProduct(p2, A);
      const tid = nid('TXE2'); markPaid(tid, 2500); await setPpinit(tid, { kind: 'pesapal_init', uid: A, pesapalTrackingId: tid });
      const ok = await expectOk('entitlementGrant', A, boostArgs(p1, tid));
      eq(ok.ok, true, 'first boost granted');
      eq(((await db.doc('products/' + p1).get()).data() || {}).isBoosted, true, 'boosted');
      await expectErr('entitlementGrant', A, boostArgs(p2, tid), ['failed-precondition']);
      eq(((await db.doc('products/' + p2).get()).data() || {}).isBoosted, undefined, 'second product not boosted');
    });

    await run('E03 boost: record belongs to ANOTHER user -> permission-denied, not boosted', 'pass', async () => {
      const A = uidOf('ea3'), B = uidOf('eb3'); await mkUser(A); await mkUser(B); const pid = nid('PR3'); await mkProduct(pid, A);
      const tid = nid('TXE3'); markPaid(tid, 5000); await setPpinit(tid, { kind: 'pesapal_init', uid: B, pesapalTrackingId: tid });
      await expectErr('entitlementGrant', A, boostArgs(pid, tid), ['permission-denied']);
      eq(((await db.doc('products/' + pid).get()).data() || {}).isBoosted, undefined, 'not boosted');
    });

    await run('E04 subscription: PesaPal paid, NO ppinit_ record -> refused, not subscribed', 'pass', async () => {
      const A = uidOf('ea4'); await mkUser(A); const tid = nid('TXE4'); markPaid(tid, 4000);
      await expectErr('entitlementGrant', A, { kind: 'subscription', title: 'MONTHLY PACKAGE', orderTrackingId: tid }, ['failed-precondition']);
      eq(((await db.doc('users/' + A).get()).data() || {}).isSubscribed, undefined, 'not subscribed');
    });

    await run('E05 subscription: record owned by the caller -> subscribed', 'pass', async () => {
      const A = uidOf('ea5'); await mkUser(A); const tid = nid('TXE5'); markPaid(tid, 4000);
      await setPpinit(tid, { kind: 'pesapal_init', uid: A, pesapalTrackingId: tid });
      await expectOk('entitlementGrant', A, { kind: 'subscription', title: 'MONTHLY PACKAGE', orderTrackingId: tid });
      eq(((await db.doc('users/' + A).get()).data() || {}).isSubscribed, true, 'subscribed');
    });

    await run('E06 agent fee: no record -> refused, agent not marked paid; with the caller\'s record -> paid', 'pass', async () => {
      const A = uidOf('ea6'); await mkUser(A); const agentId = nid('AG6');
      await db.doc('agents/' + agentId).set({ userId: A, isPaid: false }, { merge: true });
      const tidNo = nid('TXE6n'); markPaid(tidNo, 3100);
      await expectErr('entitlementGrant', A, { kind: 'agent_registration', agentDocId: agentId, orderTrackingId: tidNo }, ['failed-precondition']);
      eq((await db.doc('agents/' + agentId).get()).data().isPaid, false, 'not paid without record');
      const tid = nid('TXE6'); markPaid(tid, 3100); await setPpinit(tid, { kind: 'pesapal_init', uid: A, pesapalTrackingId: tid });
      await expectOk('entitlementGrant', A, { kind: 'agent_registration', agentDocId: agentId, orderTrackingId: tid });
      eq((await db.doc('agents/' + agentId).get()).data().isPaid, true, 'paid with record');
    });

    await run('E07 serious deposit (deposit_item): no record -> refused, no verified deposit; with record -> verified via pesapal', 'pass', async () => {
      const A = uidOf('ea7'); await mkUser(A); const item = nid('IT7');
      const tidNo = nid('TXE7n'); markPaid(tidNo, 1300);
      await expectErr('entitlementGrant', A, { kind: 'deposit_item', itemId: item, orderTrackingId: tidNo }, ['failed-precondition']);
      const depId = A + '_' + item;
      const d1 = (await db.doc('serious_deposits/' + depId).get()).data() || {};
      assert(d1.verifiedBy !== 'pesapal', 'no pesapal-verified deposit without record');
      const tid = nid('TXE7'); markPaid(tid, 1300); await setPpinit(tid, { kind: 'pesapal_init', uid: A, pesapalTrackingId: tid });
      await expectOk('entitlementGrant', A, { kind: 'deposit_item', itemId: item, orderTrackingId: tid });
      eq((await db.doc('serious_deposits/' + depId).get()).data().verifiedBy, 'pesapal', 'verified with record');
    });

    await run('E08 wallet deposit (walletAdjust): record owned by the caller -> credited once; no record -> refused (F-02)', 'pass', async () => {
      const A = uidOf('ea8'); await mkUser(A, 0);
      const tidNo = nid('TXE8n'); markPaid(tidNo, 5000);
      await expectErr('walletAdjust', A, { docId: A, amountTSh: 5000, type: 'deposit', orderTrackingId: tidNo }, ['failed-precondition']);
      eq((await db.doc('users/' + A).get()).data().walletBalance, 0, 'balance unchanged without record');
      const tid = nid('TXE8'); markPaid(tid, 5000); await setPpinit(tid, { kind: 'pesapal_init', uid: A, pesapalTrackingId: tid });
      await expectOk('walletAdjust', A, { docId: A, amountTSh: 5000, type: 'deposit', orderTrackingId: tid });
      eq((await db.doc('users/' + A).get()).data().walletBalance, 5000, 'credited once');
      await expectErr('walletAdjust', A, { docId: A, amountTSh: 5000, type: 'deposit', orderTrackingId: tid }, ['failed-precondition', 'already-exists']).catch(() => null);
      eq((await db.doc('users/' + A).get()).data().walletBalance, 5000, 'no second credit with the same tx');
    });

    await run('E09 offline-registration commission: agent with record -> credited; no record -> refused (F-02)', 'pass', async () => {
      const A = uidOf('ea9'), M = uidOf('em9'); await mkUser(A, 0); await mkUser(M, 0);
      await db.doc('users/' + M).set({ registeredThroughAgentId: A }, { merge: true });
      const base = { docId: A, amountTSh: 1260, type: 'commission', purpose: 'offline_registration', memberUid: M };
      const tidNo = nid('TXE9n'); markPaid(tidNo, 2100);
      await expectErr('walletAdjust', A, Object.assign({ orderTrackingId: tidNo }, base), ['failed-precondition']);
      eq((await db.doc('users/' + A).get()).data().walletBalance, 0, 'no commission without record');
      const tid = nid('TXE9'); markPaid(tid, 2100); await setPpinit(tid, { kind: 'pesapal_init', uid: A, pesapalTrackingId: tid });
      await expectOk('walletAdjust', A, Object.assign({ orderTrackingId: tid }, base));
      eq((await db.doc('users/' + A).get()).data().walletBalance, 1260, 'commission credited with record');
    });

    await db.doc('system/config').set(prevCfg || {}, { merge: false }).catch(() => null);

  }
}

let fatal = null;
try { await main(); }
catch (e) { fatal = e; console.error('FATAL', e); }
finally { stub.close(); }

const count = (s) => results.filter(r => r.status === s).length;
console.log('\nPESAPAL LOCAL STUB: ' + count('PASS') + ' pass, ' + count('DEFECT') + ' defect reproduced, ' + count('FAIL') + ' fail');
console.log('stub requests: ' + LOG.length + ' (' + [...new Set(LOG)].slice(0, 6).join('; ') + ')');
const defects = results.filter(r => r.status === 'DEFECT');
if (defects.length) { console.log('DEFECTS REPRODUCED:'); defects.forEach(d => console.log('  - ' + d.name.split(':')[0])); }
process.exit(fatal || count('FAIL') ? 1 : 0);
