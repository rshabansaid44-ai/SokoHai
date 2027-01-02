#!/usr/bin/env node
/* [R17 FIX F-06 2026-12-29] Regression: withdrawalRequest requestKey reuse.
 * Before fix: same requestKey with a DIFFERENT amount/account returns {already:true} (silent mismatch).
 * After fix: the reuse with different parameters is rejected (failed-precondition), balance untouched.
 * Same key + same parameters stays idempotent ({already:true}, no second debit).
 * Run (emulator only): FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 GCLOUD_PROJECT=demo-sokohai node tools/test_r17_fix_withdrawal_key_reuse.mjs */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BLOCKED: emulators zinahitajika.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
process.env.GCLOUD_PROJECT = PROJECT; process.env.GOOGLE_CLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: PROJECT + '.appspot.com' });
const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const db = require('firebase-admin').firestore();
let pass = 0, fail = 0;
async function test(n, f) { try { await f(); pass++; console.log('  PASS ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ': ' + (e && e.message)); } }
const ok = (c, m) => { if (!c) throw new Error(m); };
async function wd(uid, data) {
  try { return { ok: true, data: await fns.withdrawalRequest.run({ data, auth: { uid, token: { uid, email: uid + '@u.test', email_verified: true } }, rawRequest: { headers: {} } }) }; }
  catch (e) { return { ok: false, code: e.code || e.httpErrorCode || '', message: e.message }; }
}
const uid = 'wdkey' + Date.now().toString(36);
const key = 'k_' + uid;
await db.doc('users/' + uid).set({ uid, walletBalance: 100000, email: uid + '@u.test' });

console.log('\n[F-06] withdrawalRequest requestKey reuse');
let first;
await test('first request with key K debits once (10,000)', async () => {
  first = await wd(uid, { amountTSh: 10000, channel: 'mobile', account: '0712345678', requestKey: key });
  ok(first.ok && first.data && first.data.ok === true && !first.data.already, 'first request failed: ' + JSON.stringify(first));
});
await test('same key + same parameters is idempotent (already:true, no second debit)', async () => {
  const r = await wd(uid, { amountTSh: 10000, channel: 'mobile', account: '0712345678', requestKey: key });
  ok(r.ok && r.data.already === true, 'expected already:true, got ' + JSON.stringify(r));
});
await test('same key with DIFFERENT amount is rejected (not already:true)', async () => {
  const r = await wd(uid, { amountTSh: 20000, channel: 'mobile', account: '0712345678', requestKey: key });
  ok(!r.ok, 'key reuse with different amount was accepted: ' + JSON.stringify(r));
  ok(r.code === 'failed-precondition' || /REQUEST_KEY_REUSED|failed-precondition/i.test(String(r.code) + ' ' + r.message), 'wrong error: ' + JSON.stringify(r));
});
await test('same key with DIFFERENT account is rejected', async () => {
  const r = await wd(uid, { amountTSh: 10000, channel: 'mobile', account: '0799999999', requestKey: key });
  ok(!r.ok, 'key reuse with different account was accepted: ' + JSON.stringify(r));
});
await test('same key with DIFFERENT channel (method) is rejected', async () => {
  const r = await wd(uid, { amountTSh: 10000, channel: 'bank', account: '0712345678', requestKey: key });
  ok(!r.ok, 'key reuse with different channel was accepted: ' + JSON.stringify(r));
  ok(r.code === 'failed-precondition' || /REQUEST_KEY_REUSED|failed-precondition/i.test(String(r.code) + ' ' + r.message), 'wrong error: ' + JSON.stringify(r));
});
await test('same key, same parameters but same account with spaces (same digits) is idempotent', async () => {
  const r = await wd(uid, { amountTSh: 10000, channel: 'mobile', account: '0712 345 678', requestKey: key });
  ok(r.ok && r.data && r.data.already === true, 'expected idempotent already:true, got ' + JSON.stringify(r));
});
await test('balance debited exactly once (90,000) after all retries', async () => {
  const bal = (await db.doc('users/' + uid).get()).data().walletBalance;
  ok(bal === 90000, 'balance ' + bal + ', expected 90000');
});

console.log('\nR17 FIX F-06 WITHDRAWAL KEY REUSE: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
