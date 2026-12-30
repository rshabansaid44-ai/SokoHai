#!/usr/bin/env node
/* [OWNER 2026-12-29] Owner / Super Admin = admin@sokohai.com — emulator proof of the SERVER authority.
 * The address is NOT in source code. In production it belongs in functions/.env.<project> as SUPER_ADMIN_EMAILS
 * (owner-controlled, not changed here). This test sets SUPER_ADMIN_EMAILS only inside this process to simulate that config.
 * Checks: verified owner email -> Super Admin; unverified / look-alike emails -> not; owner without MFA refused;
 * ordinary admins cannot grant themselves or anyone Super Admin, nor change the owner's role; owner sees the Control Center.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_owner_super_admin_emulator.mjs" */
import './lib/synthetic_auth.mjs'; // [SECURITY HARDENING PHASE 1] test harness: synthetic-uid Auth lookups
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BLOCKED: emulators required.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* only.'); process.exit(2); }
const OWNER_EMAIL = 'admin@sokohai.com';
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off'; process.env.SUPER_ADMIN_EMAILS = OWNER_EMAIL; process.env.ADMIN_EMAILS = '';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const authz = require(path.join(ROOT, 'functions', 'authz.js'));
const cp = require(path.join(ROOT, 'functions', 'control-plane.js'));

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message)); }
}
const ok = (c, m) => { if (!c) throw new Error(m); };
const T = Date.now().toString(36);
const MFA = { firebase: { sign_in_second_factor: 'totp' } };
const OWNER_UID = 'owner-' + T;
const owner = { uid: OWNER_UID, token: { uid: OWNER_UID, email: OWNER_EMAIL, email_verified: true, ...MFA } };
const ownerNoMfa = { uid: OWNER_UID, token: { uid: OWNER_UID, email: OWNER_EMAIL, email_verified: true } };
const ownerUnverified = { uid: 'ou-' + T, token: { uid: 'ou-' + T, email: OWNER_EMAIL, email_verified: false, ...MFA } };
const lookalike = { uid: 'la-' + T, token: { uid: 'la-' + T, email: 'admin@sokohai.co', email_verified: true, ...MFA } };
const lookalike2 = { uid: 'la2-' + T, token: { uid: 'la2-' + T, email: 'owner@sokohai.com', email_verified: true, ...MFA } };
const finance = { uid: 'fin-' + T, token: { uid: 'fin-' + T, role: 'financeAdmin', ...MFA } };
const plainAdmin = { uid: 'adm-' + T, token: { uid: 'adm-' + T, admin: true, ...MFA } };
const user = { uid: 'usr-' + T, token: { uid: 'usr-' + T, email: 'buyer-' + T + '@example.test', email_verified: true } };
const otherSuper = { uid: 'sa-' + T, token: { uid: 'sa-' + T, email: 'other-super-' + T + '@example.test', email_verified: true, superAdmin: true, ...MFA } };
const REASON = 'Majaribio ya mmiliki wa mfumo ' + T + ' sababu ya kutosha';

async function call(name, w, data) {
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') throw new Error('callable missing: ' + name);
  // [SECURITY HARDENING PHASE 1] a synthetic token stands for a sign-in made at call time (real ID tokens carry auth_time)
  const auth = w ? { uid: w.uid, token: { ...w.token, auth_time: Math.floor(Date.now() / 1000) } } : undefined;
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
const expectCode = (r, code, m) => ok(!r.ok && r.code === code, (m || '') + ' expected ' + code + ' got ' + JSON.stringify(r).slice(0, 220));
const expectOk = (r, m) => ok(r.ok, (m || '') + ' expected success got ' + JSON.stringify(r).slice(0, 260));

async function main() {
  console.log('== identity: who IS the owner (server-side roleOf) ==');
  await test('owner email, verified → superAdmin via server config (no claim needed)', async () => {
    ok(authz.roleOf(owner) === 'superAdmin' && authz.isSuperAdmin(owner), 'role=' + authz.roleOf(owner));
  });
  await test('owner email NOT verified → NOT superAdmin', async () => {
    ok(authz.roleOf(ownerUnverified) !== 'superAdmin', 'unverified email became ' + authz.roleOf(ownerUnverified));
  });
  await test('look-alike domains (sokohai.co, owner@sokohai.com) → NOT superAdmin', async () => {
    ok(authz.roleOf(lookalike) !== 'superAdmin' && authz.roleOf(lookalike2) !== 'superAdmin', 'look-alike granted super');
  });
  await test('ordinary admin / finance admin / user → NOT superAdmin', async () => {
    for (const w of [plainAdmin, finance, user]) ok(authz.roleOf(w) !== 'superAdmin', w.uid + ' became super');
  });

  console.log('== owner on the Control Center (backend) ==');
  await test('owner WITHOUT MFA refused on ccOverview (failed-precondition)', async () => {
    expectCode(await call('ccOverview', ownerNoMfa, {}), 'failed-precondition');
  });
  await test('owner WITH MFA sees all 14 Control Center modules', async () => {
    const r = await call('ccOverview', owner, {});
    expectOk(r, 'ccOverview');
    ok(Array.isArray(r.data.modules) && r.data.modules.length === 14, 'modules=' + (r.data.modules || []).length);
  });
  await test('owner can change a switch (suspend, then resume) with reason + typed confirm', async () => {
    expectOk(await call('ccModuleSet', owner, { module: 'coupons', action: 'suspend', reason: REASON, confirm: 'coupons' }), 'suspend');
    expectOk(await call('ccModuleSet', owner, { module: 'coupons', action: 'resume', reason: REASON, confirm: 'coupons' }), 'resume');
  });
  await test('owner sets maintenance mode on and off (typed confirmation)', async () => {
    expectOk(await call('ccOverlaySet', owner, { overlay: 'maintenance', active: true, reason: REASON, confirm: 'MAINTENANCE ON', message: 'Majaribio' }), 'on');
    expectOk(await call('ccOverlaySet', owner, { overlay: 'maintenance', active: false, reason: REASON, confirm: 'MAINTENANCE OFF' }), 'off');
  });
  await test('a plain admin and a finance admin are refused on the Control Center', async () => {
    expectCode(await call('ccOverview', plainAdmin, {}), 'permission-denied', 'plain admin overview');
    expectCode(await call('ccOverview', finance, {}), 'permission-denied', 'finance overview');
    expectCode(await call('ccModuleSet', plainAdmin, { module: 'coupons', action: 'suspend', reason: REASON, confirm: 'coupons' }), 'permission-denied', 'plain admin set');
  });

  console.log('== nobody can promote themselves; the owner cannot be demoted by an ordinary admin ==');
  await admin.auth().createUser({ uid: OWNER_UID, email: OWNER_EMAIL, emailVerified: true, password: 'Pw-' + T + '-123456' }).catch(() => {});
  await admin.auth().createUser({ uid: finance.uid, email: 'fin-' + T + '@example.test', emailVerified: true, password: 'Pw-' + T + '-123456' }).catch(() => {});
  await admin.auth().createUser({ uid: plainAdmin.uid, email: 'adm-' + T + '@example.test', emailVerified: true, password: 'Pw-' + T + '-123456' }).catch(() => {});
  await test('ordinary admin cannot make THEMSELVES superAdmin (permission-denied)', async () => {
    expectCode(await call('adminSetRole', plainAdmin, { uid: plainAdmin.uid, role: 'superAdmin', reason: REASON, confirm: plainAdmin.uid }), 'permission-denied');
    expectCode(await call('adminSetRole', finance, { uid: finance.uid, role: 'superAdmin', reason: REASON, confirm: finance.uid }), 'permission-denied');
  });
  await test('ordinary admin cannot grant superAdmin to another user', async () => {
    expectCode(await call('adminSetRole', finance, { uid: user.uid, role: 'superAdmin', reason: REASON, confirm: user.uid }), 'permission-denied');
  });
  await test('ordinary admin cannot change the OWNER role (permission-denied)', async () => {
    expectCode(await call('adminSetRole', finance, { uid: OWNER_UID, role: 'financeAdmin', reason: REASON, confirm: OWNER_UID }), 'permission-denied');
    expectCode(await call('adminSetRole', plainAdmin, { uid: OWNER_UID, role: 'none', reason: REASON, confirm: OWNER_UID }), 'permission-denied');
  });
  await test('another Super Admin cannot demote the OWNER (refused, owner stays Super Admin)', async () => {
    const r = await call('adminSetRole', otherSuper, { uid: OWNER_UID, role: 'financeAdmin', reason: REASON, confirm: OWNER_UID });
    ok(!r.ok, 'another super admin demoted the owner: ' + JSON.stringify(r).slice(0, 200));
    ok(authz.roleOf(owner) === 'superAdmin', 'owner lost Super Admin');
  });
  await test('owner cannot be removed by changing own role (refused)', async () => {
    const r = await call('adminSetRole', owner, { uid: OWNER_UID, role: 'financeAdmin', reason: REASON, confirm: OWNER_UID });
    ok(!r.ok, 'owner changed own role');
  });
  await test('nobody can suspend the owner account (security admin and another Super Admin refused)', async () => {
    expectCode(await call('adminSetAccountStatus', { uid: 'secadm-' + T, token: { uid: 'secadm-' + T, role: 'securityAdmin', ...MFA } }, { uid: OWNER_UID, status: 'suspended', reason: REASON }), 'failed-precondition', 'security admin suspends owner');
    expectCode(await call('adminSetAccountStatus', otherSuper, { uid: OWNER_UID, status: 'suspended', reason: REASON }), 'failed-precondition', 'other super suspends owner');
    const u = await admin.auth().getUser(OWNER_UID);
    ok(u.disabled !== true, 'owner account was disabled');
  });
  await test('unverified owner email gets no privileges from adminSetRole or Control Center', async () => {
    expectCode(await call('ccOverview', ownerUnverified, {}), 'permission-denied', 'unverified owner overview');
  });

  await test('owner email is not hard-coded in production source (only config / tests)', async () => {
    const fs = await import('node:fs');
    for (const f of ['functions/authz.js', 'functions/admin-authority.js', 'functions/control-plane.js', 'functions/index.js', 'js/admin/portal.js']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      ok(src.indexOf(OWNER_EMAIL) === -1, f + ' contains the owner address literal');
    }
  });

  console.log('\nRESULT owner super admin: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
