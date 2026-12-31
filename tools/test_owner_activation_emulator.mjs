#!/usr/bin/env node
/* [REPAIR 2026-12-29] Regression: who may activate Super Admin claims (server truth), emulator only.
 * Real Auth-emulator accounts; the callables run exactly as Cloud Functions runs them (auth = {uid, token}).
 * SUPER_ADMIN_EMAILS is set only inside this process (dev emulator), never in functions/.env or production.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_owner_activation_emulator.mjs"
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BLOCKED: emulators required.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* only.'); process.exit(2); }
const OWNER = 'admin@sokohai.com';
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off';
process.env.SUPER_ADMIN_EMAILS = OWNER; process.env.ADMIN_EMAILS = '';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PW = 'Siri-activation-' + Date.now().toString(36) + '-9';
const decode = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message)); }
}
const ok = (c, m) => { if (!c) throw new Error(m); };

async function account(email, verified, claims) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) });
  const j = await r.json();
  const uid = j.localId || (await admin.auth().getUserByEmail(email)).uid;
  // Set password + verification explicitly: the same address may already exist in this emulator session (other suites).
  await admin.auth().updateUser(uid, { password: PW, emailVerified: verified, disabled: false });
  await admin.auth().setCustomUserClaims(uid, claims || null);
  const si = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) });
  const idToken = (await si.json()).idToken;
  return { uid, idToken, token: decode(idToken) };
}
async function call(name, acct, data) {
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') return { ok: false, code: 'missing', message: name };
  const auth = acct ? { uid: acct.uid, token: acct.token } : undefined;
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
const claimsOf = async (uid) => (await admin.auth().getUser(uid)).customClaims || {};
const T = Date.now().toString(36);

async function main() {
  console.log('== activation (adminActivateMyClaims) ==');
  const owner = await account(OWNER, true, null);
  await test('owner (verified, no claims) activates to superAdmin', async () => {
    const r = await call('adminActivateMyClaims', owner);
    ok(r.ok && r.data.role === 'superAdmin' && r.data.changed === true, JSON.stringify(r));
    const c = await claimsOf(owner.uid);
    ok(c.superAdmin === true && c.role === 'superAdmin' && c.admin === true, 'claims=' + JSON.stringify(c));
  });
  await test('owner with a STALE legacy role:admin claim gets the superAdmin claim', async () => {
    const o2 = await account(OWNER, true, { admin: true, role: 'admin' });
    const r = await call('adminActivateMyClaims', o2);
    ok(r.ok && r.data.changed === true && r.data.role === 'superAdmin', JSON.stringify(r));
    const c = await claimsOf(o2.uid);
    ok(c.superAdmin === true && c.role === 'superAdmin', 'claims=' + JSON.stringify(c));
  });
  await test('owner with UNVERIFIED e-mail cannot activate (failed-precondition, no claim written)', async () => {
    const acc = await account(OWNER, false, null);
    const r = await call('adminActivateMyClaims', acc);
    ok(!r.ok && r.code === 'failed-precondition', JSON.stringify(r));
    ok(!(await claimsOf(acc.uid)).superAdmin, 'unverified owner got superAdmin');
  });
  await test('look-alike admin@sokohai.co cannot activate (permission-denied)', async () => {
    const acc = await account('admin-' + T + '@sokohai.co', true, null);
    const r = await call('adminActivateMyClaims', acc);
    ok(!r.ok && r.code === 'permission-denied', JSON.stringify(r));
    ok(!(await claimsOf(acc.uid)).superAdmin && !(await claimsOf(acc.uid)).admin, 'look-alike got claims');
  });
  await test('ordinary user with no claims cannot activate (permission-denied)', async () => {
    const acc = await account('buyer-' + T + '@example.test', true, null);
    const r = await call('adminActivateMyClaims', acc);
    ok(!r.ok && r.code === 'permission-denied', JSON.stringify(r));
    ok(!(await claimsOf(acc.uid)).admin, 'buyer got admin');
  });
  await test('ordinary admin (role admin, not owner) activates only to admin, never superAdmin', async () => {
    const acc = await account('staff-' + T + '@example.test', true, { admin: true, role: 'admin' });
    const r = await call('adminActivateMyClaims', acc);
    ok(r.ok && r.data.role === 'admin', JSON.stringify(r));
    const c = await claimsOf(acc.uid);
    ok(c.superAdmin !== true && c.role !== 'superAdmin', 'ordinary admin escalated: ' + JSON.stringify(c));
  });
  await test('ordinary admin cannot self-promote with adminSetRole (permission-denied, no claim change)', async () => {
    const acc = await account('staff2-' + T + '@example.test', true, { admin: true, role: 'admin' });
    acc.token.firebase = { sign_in_second_factor: 'phone' };   // MFA present, so the refusal is the ROLE rule, not MFA
    const r = await call('adminSetRole', acc, { uid: acc.uid, role: 'superAdmin', reason: 'Jaribio la kujipandisha cheo ' + T });
    ok(!r.ok && r.code === 'permission-denied', 'self-promotion must be refused as permission-denied: ' + JSON.stringify(r));
    ok((await claimsOf(acc.uid)).superAdmin !== true, 'ordinary admin got superAdmin');
  });

  console.log('== setup status (what the owner is told) ==');
  await test('setup status: Super Admin item needs SUPER_ADMIN_EMAILS (ADMIN_EMAILS alone is not OK)', async () => {
    const saved = process.env.SUPER_ADMIN_EMAILS;
    process.env.SUPER_ADMIN_EMAILS = ''; process.env.ADMIN_EMAILS = 'someone@example.test';
    const adminAcc = await account('setup-' + T + '@example.test', true, { admin: true, superAdmin: true, role: 'superAdmin' });
    const r = await call('adminSetupStatus', adminAcc, {});
    process.env.SUPER_ADMIN_EMAILS = saved; process.env.ADMIN_EMAILS = '';
    ok(r.ok, JSON.stringify(r));
    const item = (r.data.items || []).find(i => i.key === 'admins');
    ok(item && item.ok === false, 'admins item must be NOT ok when only ADMIN_EMAILS is set: ' + JSON.stringify(item));
  });
  await test('setup status: Super Admin item OK when SUPER_ADMIN_EMAILS is configured', async () => {
    const adminAcc = await account('setup2-' + T + '@example.test', true, { admin: true, superAdmin: true, role: 'superAdmin' });
    const r = await call('adminSetupStatus', adminAcc, {});
    ok(r.ok, JSON.stringify(r));
    const item = (r.data.items || []).find(i => i.key === 'admins');
    ok(item && item.ok === true, 'admins item should be OK: ' + JSON.stringify(item));
  });

  console.log(`\nOWNER_ACTIVATION: ${pass} passed, ${fail} failed`);
  return fail;
}
main().then((f) => process.exit(f ? 1 : 0)).catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
