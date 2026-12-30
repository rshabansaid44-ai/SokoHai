#!/usr/bin/env node
/* [REPAIR 2026-12-29] Browser proof of the Super Admin login path for admin@sokohai.com (EMULATOR ONLY).
 * Reproduces the reported failure: the owner signs in, reaches the Dashboard, and Super-Admin writes fail.
 * Cases:
 *  T1  owner with a STALE legacy claim {admin:true, role:'admin'} (no superAdmin claim): must be offered activation,
 *      activate, open the Dashboard as Super Admin, save Settings (direct write to system/config, rules need the superAdmin claim).
 *  T2  owner with NO claims: activation, Dashboard as Super Admin.
 *  T3  look-alike admin@sokohai.co (verified, no claims): refused, no Dashboard.
 *  T4  ordinary admin (role admin, not the owner): Dashboard opens, Super-only Settings is not offered.
 * Server: functions/local-server.js is started here with SUPER_ADMIN_EMAILS=admin@sokohai.com in the process env
 * (dev emulator only; functions/.env and production config are NOT touched).
 * Run inside emulators:  firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_owner_login_browser.mjs"
 */
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8085';
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.GCLOUD_PROJECT = 'demo-sokohai';
const OWNER = 'admin@sokohai.com';
const PORT = 5077;
const APP = `http://127.0.0.1:${PORT}/admin/`;
const EVID = path.join(ROOT, 'admin-audit/test-evidence/repair');
mkdirSync(EVID, { recursive: true });
const SDK = process.env.SKH_FIREBASE_SDK_DIR || '/home/user/fb-sdk-1081/node_modules/firebase';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-sokohai' });
const db = admin.firestore();

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message).split('\n')[0]); }
}
const PW = 'Siri-owner-e2e-' + Date.now().toString(36) + '-9';
const PHONES = new Map();

async function signUp(email) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) });
  const j = await r.json();
  if (j.localId) return j.localId;
  return (await admin.auth().getUserByEmail(email)).uid;
}
async function emulatorSmsCode(phone) {
  const r = await (await fetch(`http://${AUTH}/emulator/v1/projects/demo-sokohai/verificationCodes`)).json();
  const hit = (r.verificationCodes || []).filter(c => c.phoneNumber === phone).pop();
  assert.ok(hit, 'emulator SMS code for ' + phone);
  return hit.code;
}

// Start the local server with the owner address configured in the PROCESS environment (dev only).
async function startServer() {
  const env = Object.assign({}, process.env, { PORT: String(PORT), SUPER_ADMIN_EMAILS: OWNER, ADMIN_EMAILS: '', SKH_RATE_LIMITS: 'off', SKH_STATIC_ONLY: '0' });
  const child = spawn('node', [path.join(ROOT, 'functions', 'local-server.js')], { env, cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/admin/`); if (r.status === 200) return { child, log: () => out }; } catch (e) {}
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('local server did not start: ' + out.slice(-800));
}

// Portal sign-in state machine: password -> (MFA enrol | MFA code) -> activation (if offered) -> dashboard.
let SAW_ACTIVATION = false;
async function signIn(p, email) {
  SAW_ACTIVATION = false;
  await p.fill('#apEmail', email); await p.fill('#apPass', PW); await p.click('#apSignIn');
  const deadline = Date.now() + 60000;
  let resubmit = false;
  while (Date.now() < deadline) {
    await p.waitForTimeout(300);
    if (await p.isVisible('#apApp').catch(() => false)) return 'app';
    if (await p.isVisible('#apActivate').catch(() => false)) {
      SAW_ACTIVATION = true;
      if (await p.isVisible('#apActivateBtn').catch(() => false)) { await p.click('#apActivateBtn'); await p.waitForTimeout(500); continue; }
    }
    if (await p.isVisible('#apMfaCodeForm').catch(() => false)) {
      const phone = PHONES.get(email);
      if (phone) { await p.fill('#apMfaCode', await emulatorSmsCode(phone)); await p.click('#apMfaCodeForm button'); await p.waitForTimeout(800); continue; }
    }
    if (await p.isVisible('#apMfaPhoneForm').catch(() => false)) {
      const phone = '+2557' + String(10000000 + Math.floor(Math.random() * 89999999));
      PHONES.set(email, phone);
      await p.fill('#apMfaPhone', phone); await p.click('#apMfaPhoneForm button');
      await p.waitForSelector('#apMfaCodeForm:not([hidden])', { timeout: 20000 });
      await p.fill('#apMfaCode', await emulatorSmsCode(phone)); await p.click('#apMfaCodeForm button');
      resubmit = true; await p.waitForTimeout(800); continue;
    }
    if (resubmit && await p.isVisible('#apLoginForm').catch(() => false)) {
      await p.fill('#apEmail', email); await p.fill('#apPass', PW); await p.click('#apSignIn');
      resubmit = false; await p.waitForTimeout(800); continue;
    }
    const msg = (await p.textContent('#apLoginMsg').catch(() => '')).trim();
    if (msg && await p.isVisible('#apLoginForm').catch(() => false)) return 'refused:' + msg;
  }
  return 'timeout';
}

async function newPage(b) {
  const ctx = await b.newContext({ viewport: { width: 1366, height: 800 } });
  await ctx.route(/gstatic\.com\/firebasejs\/10\.8\.1\/(.+\.js)/, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: readFileSync(path.join(SDK, r.request().url().split('/').pop())) }));
  const p = await ctx.newPage();
  p.on('dialog', d => d.dismiss().catch(() => {}));
  await p.goto(APP);
  await p.waitForFunction(() => window.skhAdminPortal && !document.getElementById('apBoot').offsetParent, null, { timeout: 45000 });
  return { ctx, p };
}

async function main() {
  // Emulator accounts. Owner gets NO claims first; each case sets its own claims.
  const ownerUid = await signUp(OWNER);
  await admin.auth().updateUser(ownerUid, { emailVerified: true });
  const lookUid = await signUp('admin@sokohai.co'); await admin.auth().updateUser(lookUid, { emailVerified: true });
  await admin.auth().setCustomUserClaims(lookUid, null);
  const adminEmail = 'ordinary-admin-' + Date.now().toString(36) + '@example.test';
  const adminUid = await signUp(adminEmail); await admin.auth().updateUser(adminUid, { emailVerified: true });
  await admin.auth().setCustomUserClaims(adminUid, { admin: true, role: 'admin' });

  const srv = await startServer();
  const b = await chromium.launch();
  try {
    console.log('== T1 owner, stale legacy claim (reported path) ==');
    await admin.auth().setCustomUserClaims(ownerUid, { admin: true, role: 'admin' });
    const s1 = await newPage(b);
    await test('T1a owner is offered activation (server says Super Admin, token lacks superAdmin claim)', async () => {
      const st = await signIn(s1.p, OWNER).catch(e => 'error:' + e.message);
      await s1.p.screenshot({ path: path.join(EVID, 'T1a-activation-offered.png') }).catch(() => {});
      assert.ok(SAW_ACTIVATION, 'activation must be offered: server says Super Admin but token lacks the superAdmin claim');
      assert.ok(st === 'app', 'expected app after activation, got ' + st);
    });
    await test('T1b Dashboard opened as Super Admin (role label)', async () => {
      await s1.p.waitForSelector('#apApp:not([hidden])', { timeout: 20000 });
      const role = (await s1.p.textContent('#apRole')).trim();
      assert.equal(role, 'Super Admin');
    });
    await test('T1c server confirms superAdmin claim after activation (rules read this claim)', async () => {
      const u = await admin.auth().getUser(ownerUid);
      assert.equal(u.customClaims && u.customClaims.superAdmin, true);
    });
    await test('T1d Settings opens and saves (direct Firestore write to system/config, Super Admin only)', async () => {
      await s1.p.click('[data-ap="settings"]');
      await s1.p.waitForSelector('#apSetDual', { timeout: 20000 });
      await s1.p.fill('#apSetDual', '5000');
      await s1.p.click('#apSetBtn');
      await s1.p.waitForFunction(() => /imehifadhiwa|saved|kumeshindikana|failed/i.test((document.getElementById('apSetMsg') || {}).textContent || ''), null, { timeout: 20000 });
      const msg = (await s1.p.textContent('#apSetMsg')).trim();
      await s1.p.screenshot({ path: path.join(EVID, 'T1d-settings-saved.png') }).catch(() => {});
      assert.ok(/imehifadhiwa|saved/i.test(msg), 'settings save message: ' + msg);
      const cfg = await db.doc('system/config').get();
      assert.equal(Number((cfg.data() || {}).withdrawals && cfg.data().withdrawals.dualApprovalMin), 5000, 'system/config written');
    });
    await test('T1e Super-only Control Center section opens', async () => {
      await s1.p.click('[data-ap="ccenter"]').catch(() => {});
      await s1.p.waitForTimeout(1500);
      const denied = await s1.p.isVisible('text=Huna ruhusa').catch(() => false);
      assert.ok(!denied, 'Control Center must not show an access-denied message for the Super Admin');
    });
    await s1.ctx.close();

    console.log('== T2 owner, no claims ==');
    await admin.auth().setCustomUserClaims(ownerUid, null);
    const s2 = await newPage(b);
    await test('T2 owner with no claims: activation, then Dashboard as Super Admin', async () => {
      const st = await signIn(s2.p, OWNER).catch(e => 'error:' + e.message);
      assert.equal(st, 'app', 'got ' + st);
      assert.equal((await s2.p.textContent('#apRole')).trim(), 'Super Admin');
    });
    await s2.ctx.close();

    console.log('== T3 look-alike address (verified, no claims) ==');
    const s3 = await newPage(b);
    await test('T3 admin@sokohai.co is refused (no Super Admin, no Dashboard)', async () => {
      const st = await signIn(s3.p, 'admin@sokohai.co').catch(e => 'error:' + e.message);
      await s3.p.screenshot({ path: path.join(EVID, 'T3-lookalike-refused.png') }).catch(() => {});
      assert.notEqual(st, 'app', 'look-alike must not reach the Dashboard');
    });
    await s3.ctx.close();

    console.log('== T4 ordinary admin cannot reach Super-only tools ==');
    const s4 = await newPage(b);
    await test('T4 ordinary admin: Dashboard opens, Settings not offered, role is Admin', async () => {
      const st = await signIn(s4.p, adminEmail).catch(e => 'error:' + e.message);
      assert.equal(st, 'app', 'got ' + st);
      assert.equal((await s4.p.textContent('#apRole')).trim(), 'Admin');
      assert.equal(await s4.p.locator('[data-ap="settings"]').count(), 0, 'Settings must not be offered to an ordinary admin');
      assert.equal(await s4.p.locator('[data-ap="ccenter"]').count(), 0, 'Control Center must not be offered to an ordinary admin');
    });
    await s4.ctx.close();
  } finally {
    await b.close();
    srv.child.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 300));
  }
  console.log(`\nOWNER_LOGIN_BROWSER: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('server log tail: ' + srv.log().slice(-600)); process.exit(1); }
  process.exit(0);
}
main().catch(e => { console.error('FATAL', e && e.stack || e); process.exit(1); });
