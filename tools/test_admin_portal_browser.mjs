#!/usr/bin/env node
/* [ADMIN PORTAL 2026-11-21] /admin/ — separate admin application on the shared backend (Chromium + emulators).
 * Own sign-in (no registration), ordinary users refused, admin sees all sections backed by real data, a limited
 * "support" role sees support only and is refused by the security rules elsewhere, phone layout works.
 * Run: emulators + `node functions/local-server.js` (5055), SKH_FIREBASE_SDK_DIR=<firebase@10.8.1> node tools/test_admin_portal_browser.mjs */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8085';
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.GCLOUD_PROJECT = 'demo-sokohai';
const APP = (process.env.SKH_APP_URL || 'http://127.0.0.1:5055/') + 'admin/';
const require = createRequire(new globalThis.URL('../functions/index.js', import.meta.url));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-sokohai' }); const db = admin.firestore();
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  PASS ' + m); };
const T = Date.now().toString(36), PW = 'Siri-' + T + '-9';
async function signUp(email) { const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) }); const j = await r.json(); return j.localId; }
const E = (k) => 'ap-' + k + '-' + T + '@example.test';
const uUser = await signUp(E('user')), uAdmin = await signUp(E('admin')), uSupport = await signUp(E('support'));
await Promise.all([uUser, uAdmin, uSupport].map(uid => admin.auth().updateUser(uid, { emailVerified: true })));
await admin.auth().setCustomUserClaims(uAdmin, { admin: true, role: 'admin' });
await admin.auth().setCustomUserClaims(uSupport, { role: 'support' });
// [ADMIN-CONSOLE 2026-12-29] super admin (phone MFA) + a seeded open listing report for the moderation test
const uSuper = await signUp(E('super')); await admin.auth().updateUser(uSuper, { emailVerified: true });
await admin.auth().setCustomUserClaims(uSuper, { admin: true, superAdmin: true, role: 'superAdmin' });
await db.doc('users/' + uAdmin).set({ uid: uAdmin, email: E('admin'), displayName: 'Muuzaji wa Portal ' + T, createdAt: new Date().toISOString() }, { merge: true });
await db.doc('listing_reports/apR' + T).set({ status: 'open', reason: 'Bidhaa ya uongo ' + T, productId: 'apP' + T, reportedBy: uUser, createdAt: new Date().toISOString() });
await db.doc('orders/apO' + T).set({ buyerId: uUser, sellerId: uAdmin, itemTitle: 'Oda ya Portal ' + T, amount: 12000, status: 'completed', createdAt: new Date().toISOString() });
// [COUPON 2026-12-29] seeded open delivery request for the delivery hold test
await db.doc('ride_requests/apRide' + T).set({ status: 'searching', orderId: 'apO' + T, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
await db.doc('support_requests/SR-AP' + T.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)).set({ reference: 'SR-AP' + T.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8), uid: uUser, category: 'technical', subject: 'Portal ' + T, description: 'Ombi la majaribio la portal ya utawala.', relatedRef: '', status: 'open', createdAt: new Date().toISOString(), appVersion: '', page: '/' });

const mfaCfg = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v2/projects/demo-sokohai/config?updateMask=mfa.state,mfa.enabledProviders`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' }, body: JSON.stringify({ mfa: { state: 'ENABLED', enabledProviders: ['PHONE_SMS'] } }) });
assert.equal(mfaCfg.status, 200, 'emulator phone MFA config enabled (dev only)');
const b = await chromium.launch();
async function page(w) {
  const ctx = await b.newContext({ viewport: { width: w, height: 800 } });
  if (process.env.SKH_FIREBASE_SDK_DIR) { const sdk = process.env.SKH_FIREBASE_SDK_DIR.replace(/\/?$/, '/'); await ctx.route(/gstatic\.com\/firebasejs\/10\.8\.1\/(.+\.js)/, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: readFileSync(sdk + r.request().url().split('/').pop()) })); }
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.dismiss().catch(() => {}));
  await p.goto(APP); await p.waitForFunction(() => window.skhAdminPortal && !document.getElementById('apBoot').offsetParent, null, { timeout: 45000 });
  return { ctx, p, errs };
}
const MFA_SECRETS = new Map();
function authenticatorCode(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const bytes = [];
  for (const char of String(secret).toUpperCase().replace(/=+$/g, '')) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits -= 8)) & 255); }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, '0');
}
// [ADMIN-CONSOLE 2026-12-29] Emulator-only phone MFA login (dev guard: localhost + emulator + demo-*). Production stays TOTP-only.
const PHONES = new Map();
async function emulatorSmsCode(phone) {
  const r = await (await fetch(`http://${AUTH}/emulator/v1/projects/demo-sokohai/verificationCodes`)).json();
  const hit = (r.verificationCodes || []).filter(c => c.phoneNumber === phone).pop();
  assert.ok(hit, `emulator SMS code available for ${phone}`);
  return hit.code;
}
async function loginPhone(p, who) {
  try { return await loginPhoneInner(p, who); }
  catch (e) {
    const st = await p.evaluate(() => ({ login: (document.getElementById('apLogin') || {}).innerText, msg: (document.getElementById('apLoginMsg') || {}).textContent, mfa: (document.getElementById('apMfaCard') || {}).innerHTML && document.getElementById('apMfaCard').innerText, user: !!(window.skh && window.skh.auth && window.skh.auth.currentUser), mfaEnrolled: window.skh && window.skh.auth && window.skh.auth.currentUser && window.skh.auth.currentUser.multiFactor && window.skh.auth.currentUser.multiFactor.enrolledFactors.length })).catch(() => ({}));
    console.log('  DEBUG loginPhone(' + who + ') state: ' + JSON.stringify(st).slice(0, 900));
    await p.screenshot({ path: 'admin-audit/test-evidence/debug-login-' + who + '.png' }).catch(() => {});
    throw e;
  }
}
async function loginPhoneInner(p, who) {
  await p.fill('#apEmail', E(who)); await p.fill('#apPass', PW); await p.click('#apSignIn');
  await p.waitForFunction(() => !document.getElementById('apBoot').offsetParent && (!document.getElementById('apApp').hidden || document.getElementById('apMfaCard') || document.getElementById('apLoginMsg').textContent), null, { timeout: 20000 });
  if (await p.isVisible('#apApp')) return;
  if ((await p.textContent('#apLoginMsg')).trim()) return; // refused account (e.g. ordinary user): message shown, no MFA
  if (!PHONES.has(who)) {
    // first sign-in after MFA is required: enrol the emulator phone, then sign in again with it
    const phone = '+2557' + String(10000000 + Math.floor(Math.random() * 89999999));
    PHONES.set(who, phone);
    await p.waitForSelector('#apMfaPhoneForm', { timeout: 20000 });
    await p.fill('#apMfaPhone', phone); await p.click('#apMfaPhoneForm button');
    await p.waitForSelector('#apMfaCodeForm:not([hidden])', { timeout: 20000 });
    await p.fill('#apMfaCode', await emulatorSmsCode(phone)); await p.click('#apMfaCodeForm button');
    await p.waitForSelector('#apLoginForm:not([hidden])', { timeout: 20000 });
    await p.fill('#apEmail', E(who)); await p.fill('#apPass', PW); await p.click('#apSignIn');
  }
  await p.waitForSelector('#apMfaCodeForm:not([hidden])', { timeout: 20000 });
  await p.fill('#apMfaCode', await emulatorSmsCode(PHONES.get(who))); await p.click('#apMfaCodeForm button');
  await p.waitForSelector('#apApp:not([hidden])', { timeout: 20000 });
}
async function login(p, who) {
  return loginPhone(p, who);
}
async function loginTotpLegacy(p, who) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await p.fill('#apEmail', E(who)); await p.fill('#apPass', PW); await p.click('#apSignIn');
    await p.waitForFunction(() => !document.getElementById('apBoot').offsetParent && (!document.getElementById('apApp').hidden || document.getElementById('apMfaCard') || document.getElementById('apLoginMsg').textContent), null, { timeout: 20000 });
    if (await p.isVisible('#apApp') || (await p.textContent('#apLoginMsg')).trim()) return;
    const secretNode = p.locator('#apMfaCard .ap-mfa-secret');
    const secret = await secretNode.count() ? await secretNode.textContent() : '';
    if (secret) MFA_SECRETS.set(who, secret.trim());
    const factorSecret = secret || MFA_SECRETS.get(who);
    assert.ok(factorSecret, `MFA factor secret is available for ${who}`);
    await p.fill('#apMfaCode', authenticatorCode(factorSecret));
    await p.click('#apMfaCard form button');
    if (secret) {
      await p.waitForSelector('#apLoginForm:not([hidden])', { timeout: 20000 });
      continue;
    }
    await p.waitForSelector('#apApp:not([hidden])', { timeout: 20000 });
    return;
  }
  throw new Error(`MFA login did not complete for ${who}`);
}

// signed out
{ const { ctx, p, errs } = await page(1366);
  ok(await p.isVisible('#apLoginForm') && !(await p.isVisible('#apApp')), 'signed out: the portal shows its own sign-in page (not the marketplace)');
  ok(!/jisajili|register|sign up|fungua akaunti/i.test(await p.textContent('#apLoginForm')), 'no registration: admin accounts are not self-created');
  ok(await p.evaluate(() => document.querySelector('meta[name="robots"]').content) === 'noindex, nofollow', 'portal is noindex');
  await login(p, 'user'); await p.waitForFunction(() => /haina ruhusa/.test(document.getElementById('apLoginMsg').textContent), null, { timeout: 20000 });
  ok(!(await p.isVisible('#apApp')) && await p.evaluate(() => !window.skh.currentUser), 'an ordinary account is refused and signed out');
  ok(!errs.length, 'no JavaScript errors (sign-in page) ' + errs.slice(0, 2).join(' | '));
  await ctx.close(); }

// admin
{ const { ctx, p, errs } = await page(1366);
  await login(p, 'admin'); await p.waitForSelector('#apApp:not([hidden])', { timeout: 20000 });
  ok((await p.textContent('#apRole')) === 'Admin', 'admin signs in to the portal directly');
  const navTxt = await p.textContent('#apNav');
  ok(['Muhtasari', 'Akaunti', 'Bidhaa', 'Huduma', 'Usafiri', 'Oda', 'SokoPay', 'Minada', 'Live commerce', 'Maombi ya msaada', 'Matukio ya usalama', 'Kumbukumbu za ukaguzi'].every(t => navTxt.includes(t)), 'admin navigation covers users, marketplace, orders, SokoPay, auctions, live, support, security and audit');
  ok(!navTxt.includes('Sera ya malipo'), 'payment policy is Super Admin only (hidden for Admin)');
  await p.evaluate(() => window.skhAdminPortal.open('orders')); await p.waitForFunction(() => /Oda ya Portal/.test(document.getElementById('apMain').textContent) || /Sheria|Imeshindikana|Hakuna/.test(document.getElementById('apMain').textContent), null, { timeout: 20000 });
  ok((await p.textContent('#apMain')).includes('Oda ya Portal ' + T), 'orders: real records from the database (no invented numbers)');
  await p.evaluate(() => window.skhAdminPortal.open('support')); await p.waitForTimeout(3000);
  if (process.env.DEBUG_AP) console.log('MAIN', (await p.textContent('#apMain')).slice(0, 400), JSON.stringify(await p.evaluate(() => ({ cc: !!document.getElementById('skhAdminCC'), inMain: !!document.querySelector('#apMain #skhAdminCC') }))));
  ok((await p.textContent('#apMain')).includes('Portal ' + T), 'support requests are handled inside the portal (existing Admin Control Center view, inline)');
  await p.evaluate(() => window.skhAdminPortal.open('overview')); await p.waitForTimeout(3000);
  const ov = await p.textContent('#apMain');
  ok(ov.length > 40 && !/Hakuna ruhusa/.test(ov), 'system overview opens for the admin (server role check via adminWhoAmI)');
  // [I18N 2026-11-22] the portal's own interface follows the shared language preference
  await p.click('#apApp [data-ap-lang]'); await p.waitForTimeout(300);
  const navEn = await p.textContent('#apNav');
  ok(['Overview', 'Accounts', 'Orders', 'SokoPay transactions', 'Support requests', 'Security events', 'Audit log'].every(t => navEn.includes(t)) && !navEn.includes('Muhtasari wa mfumo') && (await p.textContent('#apSignOut')) === 'Sign out', 'English: navigation and header switch at once');
  await p.reload(); await p.waitForSelector('#apApp:not([hidden])', { timeout: 30000 });
  ok((await p.textContent('#apNav')).includes('Support requests') && await p.evaluate(() => localStorage.getItem('sokohai_language') === 'en' && document.documentElement.lang === 'en'), 'the language choice survives a reload (same sokohai_language preference as the marketplace)');
  await p.click('#apApp [data-ap-lang]'); await p.waitForTimeout(300);
  ok((await p.textContent('#apNav')).includes('Maombi ya msaada'), 'Kiswahili restored');
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/admin-portal-1366.png' });
  await p.evaluate(() => { sessionStorage.setItem('sokohai_admin_session_activity', String(Date.now() - 21 * 60 * 1000)); window.dispatchEvent(new Event('focus')); });
  await p.waitForSelector('#apLoginForm:not([hidden])', { timeout: 10000 });
  ok(await p.evaluate(() => !window.skh.auth.currentUser), 'idle session expiry signs out and returns to the admin login screen');
  ok(!errs.length, 'no JavaScript errors (admin) ' + errs.slice(0, 2).join(' | '));
  await ctx.close(); }

// limited support role, on a phone
{ const { ctx, p, errs } = await page(360);
  await login(p, 'support'); await p.waitForSelector('#apApp:not([hidden])', { timeout: 20000 });
  ok((await p.textContent('#apRole')) === 'Msimamizi wa Huduma kwa Wateja', 'support staff display the server-issued customer support role');
  await p.click('#apMenuBtn'); await p.waitForTimeout(400);
  const navTxt = await p.textContent('#apNav');
  ok(navTxt.includes('Maombi ya msaada') && navTxt.includes('Oda') && navTxt.includes('Akaunti') && !navTxt.includes('Bidhaa'), 'support navigation follows the server-issued support, order and user permissions');
  await p.evaluate(() => window.skhAdminPortal.open('orders')); await p.waitForTimeout(800);
  ok(/Sheria|Imeshindikana|Hakuna/.test(await p.textContent('#apMain')), 'orders navigation follows the server role while Firestore still decides whether records are readable');
  const denied = await p.evaluate(async () => { try { await window.skh.getDocs(window.skh.query(window.skh.collection(window.skh.db, 'orders'), window.skh.limit(5))); return false; } catch (e) { return /permission/i.test(String(e.code || e.message)); } });
  ok(denied, 'security rules refuse support staff reading orders directly (not only hidden in the UI)');
  const canRead = await p.evaluate(async () => { const s = await window.skh.getDocs(window.skh.query(window.skh.collection(window.skh.db, 'support_requests'), window.skh.limit(20))); return s.size > 0; });
  ok(canRead, 'security rules let support staff read support requests');
  const overflow = await p.evaluate(() => { const W = window.innerWidth; const out = []; for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.width && r.right > W + 1 && getComputedStyle(el).position !== 'fixed') out.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '')) + ' right=' + Math.round(r.right)); } return { sw: document.documentElement.scrollWidth, W, out: out.slice(0, 6) }; });
  if (!(overflow.sw <= overflow.W + 1)) console.log('  DEBUG 360px overflow: ' + JSON.stringify(overflow));
  ok(overflow.sw <= overflow.W + 1, '360px: no horizontal overflow; navigation in a slide-in menu');
  { const navSup = await p.textContent('#apNav'); ok(!navSup.includes('Swichi za vipengele') && !navSup.includes('Usimamizi wa wafanyakazi') && !navSup.includes('Afya ya mfumo') && !navSup.includes('Takwimu (za moja kwa moja)') && !navSup.includes('Kituo kikuu cha udhibiti'), 'support does not see super-only console modules in navigation'); }
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/admin-portal-360.png' });
  ok(!errs.length, 'no JavaScript errors (support, 360px) ' + errs.slice(0, 2).join(' | '));
  await ctx.close(); }

// [ADMIN-CONSOLE 2026-12-29] Admin console modules: real data, detail views, confirmed actions, super-only gating.
{ const { ctx, p, errs } = await page(1366);
  await login(p, 'super'); await p.waitForSelector('#apApp:not([hidden])', { timeout: 20000 });
  const navS = await p.textContent('#apNav');
  ok(['Usimamizi wa watumiaji', 'Usimamizi wa wafanyakazi', 'Swichi za vipengele', 'Afya ya mfumo', 'Takwimu (za moja kwa moja)', 'Kodi na punguzo'].every(t => navS.includes(t)), 'super admin sees the admin console modules in navigation');
  await p.evaluate(() => window.skhAdminPortal.open('cstaff'));
  await p.waitForSelector('.cm-body .cm-table, .cm-body .cm-error', { timeout: 20000 });
  { const bt = await p.textContent('.cm-body'); if (!bt.includes(E('super'))) console.log('  DEBUG staff body: ' + bt.slice(0, 500)); ok(bt.includes(E('super')), 'staff: real staff accounts from Firebase Auth claims (super admin listed)'); } await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/console-staff.png' });
  await p.evaluate(() => window.skhAdminPortal.open('cflags'));
  await p.waitForSelector('.cm-body .cm-table, .cm-body .cm-error', { timeout: 20000 });
  ok((await p.textContent('.cm-body')).includes('escrow'), 'feature flags: every gated feature listed from the server'); await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/console-flags.png' });
  // [CONTROL-PLANE 2026-12-29] Global Control Center: one dashboard, server-checked actions with typed confirmation.
  await p.evaluate(() => window.skhAdminPortal.open('ccenter'));
  await p.waitForSelector('.cc-modules table tbody tr', { timeout: 20000 });
  const ccRows = await p.locator('.cc-modules tbody tr').count();
  ok(ccRows === 14, 'control center: all 14 modules listed from the server (' + ccRows + ')');
  ok((await p.textContent('.cc-modules')).includes('Emergency Lockdown and Recovery') && (await p.textContent('.cc-modules')).includes('Security and Audit Control'), 'control center: overlays and read-only audit module shown with their dependency');
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/control-center.png' });
  // suspend coupons: wrong typed text is refused, correct text + reason applies, resume restores
  // start from a known state: a previous interrupted run may have left coupons suspended
  if (await p.evaluate(() => { const r = [...document.querySelectorAll('.cc-modules tbody tr')].find(x => x.textContent.includes('Coupons and Promotions Control')); return !!r && /^(suspended|IMESIMAMISHWA)$/.test(r.querySelector('.cc-state').textContent); })) {
    await p.locator('.cc-modules tbody tr', { hasText: 'Coupons and Promotions Control' }).first().locator('button', { hasText: 'Rejesha' }).click();
    await p.waitForSelector('.cc-typed', { timeout: 10000 });
    await p.fill('.cc-typed', 'coupons'); await p.fill('.cm-confirm textarea', 'Kuweka hali safi kabla ya jaribio la dashibodi');
    await p.click('.cm-confirm .cm-go');
    await p.waitForFunction(() => !document.querySelector('.cm-confirm'), null, { timeout: 15000 });
    await p.waitForTimeout(800);
  }
  const covRow = p.locator('.cc-modules tbody tr', { hasText: 'Coupons and Promotions Control' }).first();
  await covRow.locator('button', { hasText: 'Simamisha kwa muda' }).click();
  await p.waitForSelector('.cc-typed', { timeout: 10000 });
  await p.fill('.cc-typed', 'nope'); await p.fill('.cm-confirm textarea', 'Majaribio ya kusimamisha moduli ya kuponi');
  await p.click('.cm-confirm .cm-go');
  ok((await p.textContent('.cm-confirm .ap-msg')).includes('coupons'), 'control center: wrong typed confirmation is refused in the panel');
  await p.fill('.cc-typed', 'coupons'); await p.click('.cm-confirm .cm-go');
  await p.waitForFunction(() => !document.querySelector('.cm-confirm'), null, { timeout: 15000 });
  await p.waitForFunction(() => { const r = [...document.querySelectorAll('.cc-modules tbody tr')].find(x => x.textContent.includes('Coupons and Promotions Control')); return r && /^(suspended|IMESIMAMISHWA)$/.test(r.querySelector('.cc-state').textContent); }, null, { timeout: 15000 });
  ok(true, 'control center: coupons module suspended on the server and shown as suspended');
  const covRow2 = p.locator('.cc-modules tbody tr', { hasText: 'Coupons and Promotions Control' }).first();
  await covRow2.locator('button', { hasText: 'Rejesha' }).click();
  await p.waitForSelector('.cc-typed', { timeout: 10000 });
  await p.fill('.cc-typed', 'coupons'); await p.fill('.cm-confirm textarea', 'Kurejesha moduli ya kuponi baada ya majaribio');
  await p.click('.cm-confirm .cm-go');
  await p.waitForFunction(() => !document.querySelector('.cm-confirm'), null, { timeout: 15000 });
  await p.waitForFunction(() => { const r = [...document.querySelectorAll('.cc-modules tbody tr')].find(x => x.textContent.includes('Coupons and Promotions Control')); return r && /^(on|WASHWA)$/.test(r.querySelector('.cc-state').textContent); }, null, { timeout: 15000 });
  ok(true, 'control center: resume restores the coupons module (state on)');
  // maintenance: typed MAINTENANCE ON with a message, then OFF. Starts from a known OFF state (a previous run may have left it on).
  const ovState = () => p.evaluate(() => /ACTIVE|IMEWASHWA/.test(document.querySelector('.cc-overlays .cc-ov-row .cc-ov-state').textContent));
  if (await ovState()) {
    await p.locator('.cc-overlays .cc-ov-row').first().locator('button', { hasText: 'Zima' }).click();
    await p.waitForSelector('.cc-typed', { timeout: 10000 });
    await p.fill('.cc-typed', 'MAINTENANCE OFF'); await p.fill('.cm-confirm textarea', 'Kuweka hali safi kabla ya jaribio');
    await p.click('.cm-confirm .cm-go');
    await p.waitForFunction(() => !/ACTIVE|IMEWASHWA/.test(document.querySelector('.cc-overlays .cc-ov-row .cc-ov-state').textContent), null, { timeout: 15000 });
  }
  await p.locator('.cc-overlays .cc-ov-row').first().locator('button', { hasText: 'Washa' }).click();
  await p.waitForSelector('.cc-typed', { timeout: 10000 });
  await p.fill('.cc-typed', 'MAINTENANCE ON'); await p.fill('.cc-msg', 'Matengenezo ya majaribio'); await p.fill('.cm-confirm textarea', 'Majaribio ya hali ya matengenezo kwenye dashibodi');
  await p.click('.cm-confirm .cm-go');
  await p.waitForFunction(() => /ACTIVE|IMEWASHWA/.test(document.querySelector('.cc-overlays .cc-ov-row .cc-ov-state').textContent), null, { timeout: 15000 });
  ok(true, 'control center: maintenance mode switched on with typed confirmation and reason');
  await p.locator('.cc-overlays .cc-ov-row').first().locator('button', { hasText: 'Zima' }).click();
  await p.waitForSelector('.cc-typed', { timeout: 10000 });
  await p.fill('.cc-typed', 'MAINTENANCE OFF'); await p.fill('.cm-confirm textarea', 'Matengenezo yamekamilika, mfumo unarudi kawaida');
  await p.click('.cm-confirm .cm-go');
  await p.waitForFunction(() => !/ACTIVE|IMEWASHWA/.test(document.querySelector('.cc-overlays .cc-ov-row .cc-ov-state').textContent), null, { timeout: 15000 });
  ok(true, 'control center: maintenance mode released (recovery)');
  await p.waitForFunction(() => [...document.querySelectorAll('.cc-recent tr')].some(x => x.textContent.includes('CC_MODULE_SET')), null, { timeout: 15000 });
  ok(true, 'control center: recent control actions show the audited changes');
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/control-center-after.png' });
  await p.evaluate(() => window.skhAdminPortal.open('chealth'));
  await p.waitForSelector('.cm-body .cm-kv', { timeout: 20000 });
  ok((await p.textContent('.cm-body')).includes('ok'), 'system health: live Firestore status and switches'); await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/console-health.png' });
  await p.evaluate(() => window.skhAdminPortal.open('canalytics'));
  await p.waitForSelector('.cm-body .cm-kv', { timeout: 20000 });
  ok((await p.textContent('.cm-body')).includes('Firestore count'), 'analytics: live counts (Firestore aggregation), labelled as such'); await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/console-analytics.png' });
  await p.evaluate(() => window.skhAdminPortal.open('cmod'));
  await p.waitForSelector('.cm-body .cm-table', { timeout: 20000 });
  ok((await p.textContent('.cm-body')).includes('Bidhaa ya uongo ' + T), 'moderation: real open listing report listed'); await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/console-moderation.png' });
  const row = p.locator('.cm-body tr', { hasText: 'Bidhaa ya uongo ' + T }).first();
  await row.locator('button').first().click();
  await p.locator('.cm-decide .cm-res').first().click();
  await p.waitForSelector('.cm-confirm textarea', { timeout: 10000 });
  await p.click('.cm-confirm .cm-go'); // no reason yet: must refuse
  ok((await p.textContent('.cm-confirm .ap-msg')).length > 0, 'moderation: a resolve without a reason is refused in the confirmation panel');
  await p.fill('.cm-confirm textarea', 'Bidhaa imethibitishwa kuwa sahihi kwa ukaguzi');
  await p.click('.cm-confirm .cm-go');
  await p.waitForFunction(() => !document.querySelector('.cm-confirm'), null, { timeout: 15000 });
  await p.waitForTimeout(800);
  ok(!(await p.textContent('.cm-body')).includes('Bidhaa ya uongo ' + T), 'moderation: the resolved report leaves the open queue (server wrote the decision)');
  await p.evaluate(() => window.skhAdminPortal.open('ccoupons'));
  await p.waitForSelector('.cm-create', { timeout: 20000 });
  const CC = 'CM' + T.slice(-7).toUpperCase();
  await p.fill('.cm-create input[name="code"]', CC); await p.selectOption('.cm-create select[name="type"]', 'percent');
  await p.fill('.cm-create input[name="value"]', '10'); await p.fill('.cm-create input[name="expiresAt"]', '2031-06-01T10:00');
  await p.fill('.cm-create textarea[name="reason"]', 'kampeni ya majaribio ya dashibodi');
  await p.click('.cm-create button[type="submit"]');
  await p.waitForSelector('.cm-create .cm-confirm', { timeout: 10000 });
  await p.fill('.cm-create .cm-confirm textarea', 'kampeni ya majaribio ya dashibodi');
  await p.click('.cm-create .cm-confirm .cm-go');
  await p.waitForFunction(c => (document.querySelector('.cm-list') || {}).textContent.includes(c), CC, { timeout: 20000 });
  ok(true, 'coupons: created through the confirmed form and shown in the real coupon list (' + CC + ')');
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/admin-console-coupons.png' });
  // [COUPON 2026-12-29] Owner sets the cost split of the new campaign through the form (typed reason + confirm)
  await p.waitForSelector('.cm-split select[name="code"] option[value="' + CC + '"]', { state: 'attached', timeout: 20000 });
  await p.selectOption('.cm-split select[name="code"]', CC);
  await p.fill('.cm-split input[name="platformSharePct"]', '60');
  ok((await p.textContent('.cm-split output[name="seller"]')).trim() === '40', 'split form: seller share is computed as 100 minus platform share');
  await p.click('.cm-split button[type="submit"]');
  await p.waitForSelector('.cm-split .cm-confirm', { timeout: 10000 });
  await p.fill('.cm-split .cm-confirm textarea', 'Owner: jukwaa 60%, muuzaji 40% kwa kampeni ya majaribio');
  await p.click('.cm-split .cm-confirm .cm-go');
  await p.waitForFunction(c => (document.querySelector('.cm-list') || {}).textContent.includes('60% / 40%'), CC, { timeout: 20000 });
  ok(true, 'coupons: Super Admin set the split (60/40) through the confirmed form; list shows it from the server');
  // [COUPON 2026-12-29] Pricing: create a plan and change the boost minimums (live system/pricing)
  await p.evaluate(() => window.skhAdminPortal.open('cplans'));
  await p.waitForSelector('.cm-plan', { timeout: 20000 });
  const PN = ('JARIBIO ' + T.replace(/\d/g, d => 'ABCDEFGHIJ'[Number(d)]).toUpperCase()).slice(0, 30);
  await p.fill('.cm-plan input[name="name"]', PN); await p.fill('.cm-plan input[name="price"]', '12000');
  await p.fill('.cm-plan input[name="reason"]', 'mpango wa majaribio wa bei');
  await p.click('.cm-plan button[type="submit"]');
  await p.waitForSelector('.cm-plan .cm-confirm', { timeout: 10000 });
  await p.fill('.cm-plan .cm-confirm textarea', 'mpango wa majaribio wa bei');
  await p.click('.cm-plan .cm-confirm .cm-go');
  await p.waitForFunction(n => (document.querySelector('.cm-list') || {}).textContent.includes(n), PN, { timeout: 20000 });
  ok(true, 'pricing: plan created through the confirmed form and read back from system/pricing (' + PN + ')');
  const planRow = p.locator('.cm-list tr', { hasText: PN }).first();
  await planRow.locator('button').first().click();
  await p.waitForSelector('.cm-list .cm-confirm', { timeout: 10000 });
  await p.fill('.cm-list .cm-confirm textarea', 'kuzima mpango wa majaribio');
  await p.click('.cm-list .cm-confirm .cm-go');
  await p.waitForFunction(n => { const r = [...document.querySelectorAll('.cm-list tr')].find(t => t.textContent.includes(n)); return !!r && r.textContent.includes('no'); }, PN, { timeout: 20000 });
  ok(true, 'pricing: plan switched off through the confirmed action (audited)');
  await p.fill('.cm-boost input[name="productsMin"]', '1000'); await p.fill('.cm-boost input[name="servicesMin"]', '2000');
  await p.fill('.cm-boost input[name="reason"]', 'kubadilisha viwango vya boost kwa majaribio');
  await p.click('.cm-boost button[type="submit"]');
  await p.waitForSelector('.cm-boost .cm-confirm', { timeout: 10000 });
  await p.fill('.cm-boost .cm-confirm textarea', 'kubadilisha viwango vya boost kwa majaribio');
  await p.click('.cm-boost .cm-confirm .cm-go');
  await p.waitForTimeout(800);
  ok(!(await p.locator('.cm-boost .cm-confirm').count()), 'pricing: boost minimums saved (confirm closed after the server accepted)');
  // [COUPON 2026-12-29] Delivery: open a seeded request, place and release an admin hold (both audited)
  await p.evaluate(() => window.skhAdminPortal.open('cdelivery'));
  await p.waitForSelector('.cm-status', { timeout: 20000 });
  await p.selectOption('.cm-status', 'searching');
  const rideRow = p.locator('.cm-list tr', { hasText: 'apO' + T }).first();
  await rideRow.locator('button').first().click();
  await p.waitForSelector('.cm-detail .cm-hold', { timeout: 15000 });
  await p.click('.cm-detail .cm-hold');
  await p.waitForSelector('.cm-detail .cm-confirm', { timeout: 10000 });
  await p.fill('.cm-detail .cm-confirm textarea', 'kuweka hold kwa ukaguzi wa safari');
  await p.click('.cm-detail .cm-confirm .cm-go');
  await p.waitForFunction(() => (document.querySelector('.cm-detail .cm-hold') || {}).textContent === 'Ondoa hold', null, { timeout: 15000 });
  ok(true, 'delivery: admin hold placed through the confirmed action; button now releases it');
  await p.click('.cm-detail .cm-hold');
  await p.waitForSelector('.cm-detail .cm-confirm', { timeout: 10000 });
  await p.fill('.cm-detail .cm-confirm textarea', 'kuondoa hold baada ya ukaguzi');
  await p.click('.cm-detail .cm-confirm .cm-go');
  await p.waitForFunction(() => (document.querySelector('.cm-detail .cm-hold') || {}).textContent === 'Weka hold', null, { timeout: 15000 });
  ok(true, 'delivery: admin hold released (audited, no ride data deleted)');
  await p.evaluate(() => window.skhAdminPortal.open('csellers'));
  await p.waitForSelector('.cm-search input[name="uid"]', { timeout: 10000 });
  await p.fill('.cm-search input[name="uid"]', uAdmin); await p.click('.cm-search button');
  await p.waitForSelector('.cm-detail .cm-kv, .cm-detail .cm-error', { timeout: 20000 }).catch(() => {}); console.log('  DEBUG sellers detail: ' + (await p.textContent('.cm-detail')).slice(0, 400));
  await p.waitForSelector('.cm-detail .cm-kv', { timeout: 5000 });
  ok((await p.textContent('.cm-detail')).includes(uAdmin), 'sellers: profile loaded from real products, orders and violations'); await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/console-sellers.png' });
  await p.evaluate(() => window.skhAdminPortal.open('cdelivery'));
  await p.waitForSelector('.cm-body .cm-kv, .cm-body .cm-error', { timeout: 20000 });
  ok(!(await p.textContent('.cm-body')).includes('Hali ya delivery haijulikani'), 'delivery: overview loads from ride_requests');
  ok(!errs.length, 'no JavaScript errors (super console) ' + errs.slice(0, 2).join(' | '));
  await ctx.close(); }
await b.close();
console.log(`\nADMIN PORTAL (browser + emulator): ${n} passed, 0 failed`);
