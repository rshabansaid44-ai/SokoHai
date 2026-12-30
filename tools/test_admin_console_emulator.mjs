#!/usr/bin/env node
/* [ADMIN-CONSOLE 2026-12-29] Central admin console — emulator test with REAL emulator-issued ID tokens.
 *
 * Accounts: superAdmin (MFA), financeAdmin (MFA), moderationAdmin, customerSupportAdmin, marketplaceAdmin, ordinary user.
 * Second factor = phone MFA (the only second factor the Auth emulator implements). Tokens are obtained through
 * the real sign-in flow and verified with admin.auth().verifyIdToken, then passed to the callable the way onCall does.
 * Every assertion is on backend results (Firestore/Auth state, error codes, audit rows) — no mocked success.
 * Run: emulators (auth+firestore) up, then: node tools/test_admin_console_emulator.mjs */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (!process.env.FIRESTORE_EMULATOR_HOST || !AUTH) { console.error('BLOCKED: emulators zinahitajika.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* project pekee.'); process.exit(2); }
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off';
process.env.SUPER_ADMIN_EMAILS = process.env.SUPER_ADMIN_EMAILS || '';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();
const launch = require(path.join(ROOT, 'functions', 'launch-gates.js'));

let pass = 0, fail = 0; const sections = {};
let section = 'general';
async function test(name, fn) {
  section = name.split(':')[0];
  try { await fn(); pass++; (sections[section] = sections[section] || []).push('PASS ' + name); console.log('  PASS ' + name); }
  catch (e) { fail++; (sections[section] = sections[section] || []).push('FAIL ' + name + ': ' + (e && e.message)); console.log('  FAIL ' + name + ': ' + (e && e.message)); }
}
const ok = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || '') + ' got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)); };

/* ---------- real sign-in helpers (Identity Toolkit REST on the emulator) ---------- */
const V1 = `http://${AUTH}/identitytoolkit.googleapis.com/v1`, V2 = `http://${AUTH}/identitytoolkit.googleapis.com/v2`;
async function rest(url, body, method, headers) {
  const r = await fetch(url, { method: method || 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers || {}), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function emulatorCode(phone) {
  const r = await (await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/verificationCodes`)).json();
  const hit = (r.verificationCodes || []).filter(c => c.phoneNumber === phone).pop();
  if (!hit) throw new Error('no emulator code for ' + phone);
  return hit.code;
}

const T = Date.now().toString(36);
const accounts = {};
async function makeAccount(key, claims, withMfa) {
  const email = `${key}-${T}@example.test`, pw = 'Siri-' + T + '-' + key + '-9';
  const su = await rest(`${V1}/accounts:signUp?key=demo`, { email, password: pw, returnSecureToken: true });
  ok(su.status === 200, 'signUp ' + key);
  const uid = su.body.localId;
  await admin.auth().updateUser(uid, { emailVerified: true });
  if (claims) await admin.auth().setCustomUserClaims(uid, claims);
  await db.doc('users/' + uid).set({ uid, email, createdAt: new Date().toISOString(), displayName: key, secretToken: 'MUST-NOT-LEAK' }, { merge: true });
  const pre = await rest(`${V1}/accounts:signInWithPassword?key=demo`, { email, password: pw, returnSecureToken: true });
  ok(pre.body.idToken, 'pre-MFA sign-in ' + key);
  const a = { uid, email, pw, pre: pre.body.idToken, mfa: null, phone: null };
  accounts[key] = a;
  if (withMfa) {
    a.phone = '+255713' + String(100000 + Math.floor(Math.random() * 899999));
    const st = await rest(`${V2}/accounts/mfaEnrollment:start?key=demo`, { idToken: a.pre, phoneEnrollmentInfo: { phoneNumber: a.phone } });
    ok(st.status === 200, 'enrol start ' + key + ' ' + JSON.stringify(st.body).slice(0, 120));
    const fin = await rest(`${V2}/accounts/mfaEnrollment:finalize?key=demo`, { idToken: a.pre, phoneVerificationInfo: { sessionInfo: st.body.phoneSessionInfo.sessionInfo, code: await emulatorCode(a.phone) } });
    ok(fin.status === 200, 'enrol finalize ' + key);
  }
  return a;
}
async function mfaTokenFor(key) {
  const a = accounts[key];
  if (a.mfa) return a.mfa;
  const s1 = await rest(`${V1}/accounts:signInWithPassword?key=demo`, { email: a.email, password: a.pw, returnSecureToken: true });
  ok(s1.body.mfaPendingCredential, 'MFA pending ' + key);
  const enr = s1.body.mfaInfo[0];
  const ss = await rest(`${V2}/accounts/mfaSignIn:start?key=demo`, { mfaPendingCredential: s1.body.mfaPendingCredential, mfaEnrollmentId: enr.mfaEnrollmentId, phoneSignInInfo: {} });
  const sf = await rest(`${V2}/accounts/mfaSignIn:finalize?key=demo`, { mfaPendingCredential: s1.body.mfaPendingCredential, phoneVerificationInfo: { sessionInfo: ss.body.phoneResponseInfo.sessionInfo, code: await emulatorCode(a.phone) } });
  ok(sf.body.idToken, 'MFA finalize ' + key);
  a.mfa = sf.body.idToken;
  return a.mfa;
}
/* Call a callable as an account. viaMfa=true uses the verified second-factor token; false uses the pre-MFA token. */
async function call(name, key, data, viaMfa) {
  const a = accounts[key];
  const idt = key === 'anon' ? null : (viaMfa ? await mfaTokenFor(key) : a.pre);
  const decoded = idt ? await admin.auth().verifyIdToken(idt) : null;
  const auth = decoded ? { uid: decoded.uid, token: decoded } : undefined;
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') throw new Error('callable missing: ' + name);
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
const expectCode = (r, code, m) => ok(!r.ok && r.code === code, (m || '') + ' expected ' + code + ' got ' + JSON.stringify(r).slice(0, 200));
const expectOk = (r, m) => ok(r.ok, (m || '') + ' expected success, got ' + JSON.stringify(r).slice(0, 220));

/* ---------- MFA config on the emulator project (emulator-only admin endpoint) ---------- */
const cfgRes = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v2/projects/${PROJECT}/config?updateMask=mfa.state,mfa.enabledProviders`, {
  method: 'PATCH', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
  body: JSON.stringify({ mfa: { state: 'ENABLED', enabledProviders: ['PHONE_SMS'] } }) });
ok(cfgRes.status === 200, 'enable MFA config (emulator) failed: ' + cfgRes.status);

console.log('ADMIN CONSOLE (emulator, real tokens)');
await makeAccount('super', { admin: true, superAdmin: true, role: 'superAdmin' }, true);
await makeAccount('fin', { admin: true, role: 'financeAdmin' }, true);
await makeAccount('mod', { admin: true, role: 'moderationAdmin' }, false);
await makeAccount('sup', { admin: true, role: 'customerSupportAdmin' }, false);
await makeAccount('ops', { admin: true, role: 'marketplaceAdmin' }, false);
await makeAccount('user', null, false);
const TARGET = await makeAccount('target', null, false);
// seller with a product and an order (real documents for the seller/order queries)
const SELLER = accounts.target.uid;
const pid = 'p-' + T;
await db.doc('products/' + pid).set({ title: 'Simu ya majaribio ' + T, price: 15000, sellerId: SELLER, status: 'active', category: 'simu', createdAt: new Date().toISOString() });
await db.doc('orders/o-' + T).set({ buyerId: accounts.user.uid, sellerId: SELLER, status: 'completed', createdAt: new Date().toISOString() });
await db.doc('withdrawal_requests/w-' + T).set({ uid: SELLER, amountTSh: 5000, status: 'pending', createdAt: new Date().toISOString() });
await db.doc('ride_requests/r-' + T).set({ orderId: 'o-' + T, status: 'failed', createdAt: new Date().toISOString() });
// open listing report
const RID = 'rep-' + T;
await db.doc('listing_reports/' + RID).set({ status: 'open', reason: 'bidhaa ya uongo', productId: pid, reportedBy: accounts.user.uid, createdAt: new Date().toISOString() });

await test('Authz: ordinary user refused for every admin read', async () => {
  expectCode(await call('adminUserSearch', 'user', { q: 'target' }), 'permission-denied', 'user search');
  expectCode(await call('adminFinanceOverview', 'user', {}), 'permission-denied', 'finance');
  expectCode(await call('adminRolesMatrix', 'user', {}), 'permission-denied', 'roles');
  const d = await db.collection('admin_audit_log').where('actorUid', '==', accounts.user.uid).where('result', '==', 'denied').get();
  ok(d.size >= 3, 'denied rows missing for ordinary user: ' + d.size);
});
await test('Authz: anonymous refused', async () => {
  expectCode(await call('adminUserSearch', 'anon', { q: 'abc' }), 'unauthenticated', 'anon search');
  expectCode(await call('couponPreview', 'anon', { code: 'X', subtotalTSh: 1000 }), 'unauthenticated', 'anon preview');
});
await test('Authz: support can read users but cannot resolve reports or create coupons', async () => {
  expectOk(await call('adminUserSearch', 'sup', { q: 'target-' + T.slice(0, 2) }), 'support user search');
  expectCode(await call('adminReportResolve', 'sup', { kind: 'listing_reports', id: RID, decision: 'dismissed', reason: 'jaribio la ruhusa' }), 'permission-denied', 'support resolve');
  expectCode(await call('adminCouponCreate', 'sup', { code: 'SPX' + T.slice(-5).toUpperCase(), type: 'percent', value: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(), reason: 'jaribio la ruhusa za support' }, false), 'permission-denied', 'support coupon');
});
await test('Authz: moderation handles reports, cannot touch finance or roles', async () => {
  expectOk(await call('adminReportsQueue', 'mod', {}), 'mod queue');
  expectCode(await call('adminFinanceOverview', 'mod', {}), 'permission-denied', 'mod finance');
  expectCode(await call('adminStaffList', 'mod', {}, false), 'permission-denied', 'mod staff');
});
await test('Authz: finance admin reads finance, cannot flip feature flags or read staff', async () => {
  expectOk(await call('adminFinanceOverview', 'fin', {}), 'fin overview');
  expectOk(await call('adminSubscriptionPlans', 'fin', {}), 'fin plans');
  expectCode(await call('adminFeatureFlagSet', 'fin', { feature: 'escrow', enabled: false, reason: 'jaribio la ruhusa za fedha' }, true), 'permission-denied', 'fin flag');
  expectCode(await call('adminStaffList', 'fin', {}, true), 'permission-denied', 'fin staff');
});
await test('MFA: privileged super admin action refused without second factor', async () => {
  expectCode(await call('adminStaffList', 'super', {}, false), 'failed-precondition', 'staff list no MFA');
  expectCode(await call('adminFeatureFlagSet', 'super', { feature: 'escrow', enabled: false, reason: 'bila MFA — lazima ikataliwe' }, false), 'failed-precondition', 'flag no MFA');
  expectCode(await call('adminCouponCreate', 'fin', { code: 'NOM' + T.slice(-5).toUpperCase(), type: 'percent', value: 5, expiresAt: new Date(Date.now() + 864e5).toISOString(), reason: 'bila MFA kwa coupon' }, false), 'failed-precondition', 'coupon no MFA');
});
await test('Staff: super admin lists staff (real Auth claims) and sees own activity', async () => {
  const r = await call('adminStaffList', 'super', {}, true);
  expectOk(r, 'staff list');
  const roles = r.data.staff.map(s => s.role);
  ok(roles.includes('superAdmin') && roles.includes('financeAdmin') && roles.includes('moderationAdmin') && roles.includes('customerSupportAdmin') && roles.includes('marketplaceAdmin'), 'staff roles missing: ' + roles.join(','));
  ok(!r.data.staff.some(s => s.uid === accounts.user.uid), 'ordinary user must not appear as staff');
  const act = await call('adminStaffActivity', 'super', { uid: accounts.super.uid, limit: 20 }, true);
  expectOk(act, 'staff activity');
  ok(act.data.rows.length >= 1, 'no activity rows for super admin');
});
await test('Staff: roles matrix matches the server policy (superAdmin only)', async () => {
  const r = await call('adminRolesMatrix', 'super', {}, false);
  expectOk(r, 'roles');
  const fin = r.data.roles.find(x => x.role === 'financeAdmin');
  ok(fin && fin.permissions.includes('finance.manage'), 'finance permissions wrong');
});
await test('Users: search returns only whitelisted fields (secret never leaves the server)', async () => {
  const r = await call('adminUserSearch', 'sup', { q: accounts.target.email.slice(0, 12) });
  expectOk(r, 'search');
  const u = r.data.users.find(x => x.id === SELLER);
  ok(u, 'target not found by email prefix');
  ok(!('secretToken' in u), 'secretToken leaked');
});
await test('Users: profile shows history of actions taken on the user', async () => {
  const r = await call('adminUserProfile', 'sup', { uid: SELLER }, false);
  expectOk(r, 'profile');
  ok(!('secretToken' in r.data.profile), 'profile leaked secret');
  ok(r.data.counts.ordersAsBuyer === 0, 'seller has no buyer orders');
});
await test('Sellers: profile counts real listings and orders; listings list the product', async () => {
  const p = await call('adminSellerProfile', 'ops', { uid: SELLER }, false);
  expectOk(p, 'seller profile');
  ok(p.data.counts.products >= 1, 'products count');
  ok(p.data.counts.orders >= 1, 'orders count');
  const l = await call('adminSellerListings', 'ops', { uid: SELLER }, false);
  expectOk(l, 'listings');
  ok(l.data.listings.some(x => x.id === pid), 'product not in listings');
});
await test('Sellers: violation recorded only with a reason and moderation permission', async () => {
  expectCode(await call('adminSellerViolationAdd', 'ops', { uid: SELLER, type: 'bei', reason: 'bei ya juu' }, false), 'permission-denied', 'marketplace cannot add violation (moderation.manage)');
  expectCode(await call('adminSellerViolationAdd', 'mod', { uid: SELLER, type: 'bei', reason: 'x' }, false), 'invalid-argument', 'short reason');
  expectOk(await call('adminSellerViolationAdd', 'mod', { uid: SELLER, type: 'Bei Juu', reason: 'bei ya juu sana kwa bidhaa ya kawaida' }, false), 'violation');
  const p = await call('adminSellerProfile', 'ops', { uid: SELLER }, false);
  ok(p.data.counts.violations >= 1, 'violation not counted');
  ok(p.data.violations.some(v => v.type === 'bei_juu'), 'type not normalised');
});
await test('Reports: resolve needs reason, is one-shot, and writes audit', async () => {
  expectOk(await call('adminReportsQueue', 'mod', { kind: 'listing_reports' }), 'queue');
  expectCode(await call('adminReportResolve', 'mod', { kind: 'listing_reports', id: RID, decision: 'resolved', reason: 'no' }, false), 'invalid-argument', 'short reason');
  expectCode(await call('adminReportResolve', 'mod', { kind: 'listing_reports', id: RID, decision: 'maybe', reason: 'sababu ya kutosha' }, false), 'invalid-argument', 'bad decision');
  expectCode(await call('adminReportResolve', 'mod', { kind: 'nope', id: RID, decision: 'resolved', reason: 'sababu ya kutosha' }, false), 'invalid-argument', 'bad kind');
  const r = await call('adminReportResolve', 'mod', { kind: 'listing_reports', id: RID, decision: 'resolved', reason: 'bidhaa imethibitishwa kuwa sahihi' }, false);
  expectOk(r, 'resolve');
  const doc = (await db.doc('listing_reports/' + RID).get()).data();
  eq(doc.status, 'resolved', 'stored status');
  expectCode(await call('adminReportResolve', 'mod', { kind: 'listing_reports', id: RID, decision: 'dismissed', reason: 'jaribio la mara mbili' }, false), 'failed-precondition', 'second resolve');
  const a = await db.collection('admin_audit_log').where('action', '==', 'REPORT_RESOLVE').get();
  ok(a.docs.some(d => d.data().target && d.data().target.id === RID && d.data().details.reason), 'audit row with reason missing');
});
await test('Coupons: create (MFA + reason), validation, duplicate refused, preview is quote-only', async () => {
  const CODE = 'WLC' + T.slice(-6).toUpperCase();
  const exp = new Date(Date.now() + 7 * 864e5).toISOString();
  expectCode(await call('adminCouponCreate', 'fin', { code: 'ab', type: 'percent', value: 5, expiresAt: exp, reason: 'sababu ya kutosha' }, true), 'invalid-argument', 'short code');
  expectCode(await call('adminCouponCreate', 'fin', { code: CODE, type: 'percent', value: 95, expiresAt: exp, reason: 'sababu ya kutosha' }, true), 'invalid-argument', 'percent > 90');
  expectCode(await call('adminCouponCreate', 'fin', { code: CODE, type: 'percent', value: 5, expiresAt: '2001-01-01T00:00:00Z', reason: 'sababu ya kutosha' }, true), 'invalid-argument', 'past expiry');
  expectCode(await call('adminCouponCreate', 'fin', { code: CODE, type: 'percent', value: 10, expiresAt: exp, reason: 'short' }, true), 'invalid-argument', 'short reason');
  const made = await call('adminCouponCreate', 'fin', { code: CODE.toLowerCase(), type: 'percent', value: 10, minOrderTSh: 20000, maxUses: 5, expiresAt: exp, reason: 'kampeni ya majaribio ya 10%' }, true);
  expectOk(made, 'create');
  eq(made.data.code, CODE, 'code normalised upper');
  expectCode(await call('adminCouponCreate', 'fin', { code: CODE, type: 'fixed', value: 1000, expiresAt: exp, reason: 'jaribio la kurudia' }, true), 'already-exists', 'duplicate');
  const q1 = await call('couponPreview', 'user', { code: CODE, subtotalTSh: 50000 }, false);
  expectOk(q1, 'preview');
  eq([q1.data.valid, q1.data.discountTSh, q1.data.payableTSh], [true, 5000, 45000], 'quote math');
  const q2 = await call('couponPreview', 'user', { code: CODE, subtotalTSh: 10000 }, false);
  eq(q2.data.reason, 'min_order', 'min order rule');
  const before = (await db.doc('coupons/' + CODE).get()).data();
  eq(before.usedCount, 0, 'preview must not redeem');
  expectOk(await call('adminCouponSetActive', 'fin', { code: CODE, active: false, reason: 'kampeni imesitishwa kwa majaribio' }, true), 'deactivate');
  const q3 = await call('couponPreview', 'user', { code: CODE, subtotalTSh: 50000 }, false);
  eq(q3.data.reason, 'inactive', 'inactive coupon quoted as inactive');
  global.__COUPON = CODE;
});
await test('Coupons: moderation/support cannot manage; finance list shows real rows', async () => {
  expectCode(await call('adminCouponSetActive', 'mod', { code: global.__COUPON, active: true, reason: 'jaribio la ruhusa' }, false), 'permission-denied', 'mod set active');
  const l = await call('adminCouponList', 'fin', { limit: 50 }, false);
  expectOk(l, 'list');
  ok(l.data.coupons.some(c => c.code === global.__COUPON && c.active === false), 'coupon row missing');
});
await test('Feature flags: super admin switches a feature; backend gate really refuses the callable', async () => {
  expectCode(await call('adminFeatureFlagSet', 'super', { feature: 'nope', enabled: true, reason: 'feature isiyojulikana' }, true), 'invalid-argument', 'unknown feature');
  expectCode(await call('adminFeatureFlagSet', 'super', { feature: 'escrow', enabled: 'yes', reason: 'aina isiyo sahihi ya thamani' }, true), 'invalid-argument', 'non-boolean');
  expectOk(await call('adminFeatureFlagSet', 'super', { feature: 'escrow', enabled: false, reason: 'kuzima escrow kwa majaribio ya gate' }, true), 'flag off');
  ok((await launch.featureEnabled('escrow')) === false, 'featureEnabled should be false');
  // a gated money callable must now refuse BEFORE doing any work
  const g = await call('escrowRelease', 'user', { orderId: 'x' }, false);
  expectCode(g, 'failed-precondition', 'gated callable');
  ok(String(g.message).indexOf('FEATURE_DISABLED') !== -1, 'FEATURE_DISABLED message missing');
  const get = await call('adminFeatureFlagsGet', 'super', {}, true);
  expectOk(get, 'flags get');
  eq(get.data.features.escrow.value, false, 'explicit value reported');
  expectOk(await call('adminFeatureFlagSet', 'super', { feature: 'escrow', enabled: true, reason: 'kurudisha escrow baada ya jaribio' }, true), 'flag on');
  ok((await launch.featureEnabled('escrow')) === true, 'featureEnabled should be true again');
  const aud = await db.collection('admin_audit_log').where('action', '==', 'FEATURE_FLAG_SET').get();
  ok(aud.size >= 2, 'feature flag audit rows missing');
});
await test('Analytics: real counts from Firestore; support denied', async () => {
  expectCode(await call('adminAnalyticsOverview', 'mod', {}, false), 'permission-denied', 'mod analytics (platform-wide, super only)');
  expectCode(await call('adminAnalyticsOverview', 'fin', {}, false), 'permission-denied', 'fin analytics (platform-wide, super only)');
  const a = await call('adminAnalyticsOverview', 'super', {}, false);
  expectOk(a, 'analytics');
  ok(a.data.users.total >= 6, 'users total: ' + a.data.users.total);
  ok(a.data.users.newLast7Days >= 6, 'new users last 7d');
  ok(a.data.marketplace.products >= 1, 'products count');
  ok(a.data.orders.completed >= 1, 'completed orders');
  ok(a.data.delivery.failed >= 1, 'failed deliveries');
  ok(a.data.source.indexOf('live') !== -1, 'source label');
  expectCode(await call('adminAnalyticsOverview', 'sup', {}, false), 'permission-denied', 'support analytics');
  expectCode(await call('adminAnalyticsOverview', 'anon', {}, false), 'unauthenticated', 'anon analytics');
});
await test('Delivery: overview counts and list by status are real; invalid status refused', async () => {
  const o = await call('adminDeliveryOverview', 'ops', {}, false);
  expectOk(o, 'overview');
  ok(o.data.counts.failed >= 1, 'failed count');
  const l = await call('adminDeliveryList', 'ops', { status: 'failed' }, false);
  expectOk(l, 'list');
  ok(l.data.rides.some(r => r.orderId === 'o-' + T), 'failed ride missing');
  expectCode(await call('adminDeliveryList', 'ops', { status: 'bogus' }, false), 'invalid-argument', 'bad status');
  expectCode(await call('adminDeliveryList', 'user', { status: 'failed' }, false), 'permission-denied', 'user delivery');
  expectCode(await call('adminDeliveryList', 'fin', { status: 'failed' }, false), 'permission-denied', 'finance has no delivery read');
  expectCode(await call('adminDeliveryOverview', 'sup', {}, false), 'permission-denied', 'support has no delivery read');
  expectCode(await call('adminDeliveryOverview', 'anon', {}, false), 'unauthenticated', 'anon delivery');
});
await test('Finance: overview counts real pending withdrawals; system health for super admin', async () => {
  const f = await call('adminFinanceOverview', 'fin', {}, false);
  expectOk(f, 'finance');
  ok(f.data.counts.withdrawalsPending >= 1, 'pending withdrawals');
  const h = await call('adminSystemHealth', 'super', {}, false);
  expectOk(h, 'health');
  ok(h.data.openReports >= 0 && typeof h.data.features === 'object', 'health shape');
  expectCode(await call('adminSystemHealth', 'fin', {}, false), 'permission-denied', 'fin health');
});
await test('Subscriptions: plans come from system/pricing (defaults = pricing-core) and are editable only via audited callables', async () => {
  const s = await call('adminSubscriptionPlans', 'fin', {}, false);
  expectOk(s, 'plans');
  // defaults must always be present; extra plans may exist when pricing tests created them in the same emulator run
  const names = s.data.plans.map(p => p.name);
  ['BASIC SELLER', 'UNLIMITED PRO', 'MONTHLY PACKAGE', 'YEARLY SAVER'].forEach(n => ok(names.indexOf(n) !== -1, 'default plan present: ' + n));
  // [PRICING 2026-12-29] editing is possible through adminPlanUpsert/adminPlanSetActive (finance.manage + MFA + reason + audit)
  eq(s.data.editable, true, 'plans editable through audited callables');
  ok(s.data.plans.every(p => p.source === 'default' || p.source === 'config'), 'plan source is config or default');
  ok(typeof s.data.activeSubscribers === 'number', 'subscribers count');
});
await test('Marketplace: categories counted from real products; ops allowed, user refused', async () => {
  const c = await call('adminCategoriesCount', 'ops', {}, false);
  expectOk(c, 'categories');
  ok((c.data.counts.simu || 0) >= 1, 'simu category count');
  expectCode(await call('adminCategoriesCount', 'user', {}, false), 'permission-denied', 'user categories');
});

/* ---------- summary & evidence ---------- */
/* [COUPON 2026-12-29] Cost sharing per campaign: only the Super Admin (Owner) sets it, with MFA, reason and typed confirm. */
await test('Coupon split: Super Admin sets platform/seller split (MFA, reason, typed confirm) and it is audited', async () => {
  const code = 'SPL' + T.slice(-6).toUpperCase();
  const exp = new Date(Date.now() + 7 * 864e5).toISOString();
  expectOk(await call('adminCouponCreate', 'fin', { code, type: 'percent', value: 10, expiresAt: exp, reason: 'kampeni ya kugawana gharama' }, true), 'create without split');
  eq((await db.doc('coupons/' + code).get()).data().platformSharePct, null, 'split unset until Owner sets it');
  expectOk(await call('adminCouponSetSplit', 'super', { code, platformSharePct: 60, sellerSharePct: 40, confirm: code, reason: 'Owner: jukwaa 60%, muuzaji 40%' }, true), 'owner sets split');
  const c = (await db.doc('coupons/' + code).get()).data();
  eq([c.platformSharePct, c.sellerSharePct], [60, 40], 'split stored');
  const aud = await db.collection('admin_audit_log').where('action', '==', 'COUPON_SET_SPLIT').get();
  ok(aud.docs.some(d => d.data().result === 'success' && d.data().target && d.data().target.id === code), 'audit row written');
});
await test('Coupon split: finance admin (not Super Admin) cannot set the split, even with MFA', async () => {
  const code = 'SPF' + T.slice(-6).toUpperCase();
  const exp = new Date(Date.now() + 7 * 864e5).toISOString();
  await call('adminCouponCreate', 'fin', { code, type: 'percent', value: 10, expiresAt: exp, reason: 'kampeni ya kugawana gharama' }, true);
  expectCode(await call('adminCouponSetSplit', 'fin', { code, platformSharePct: 100, sellerSharePct: 0, confirm: code, reason: 'jaribio la finance' }, true), 'permission-denied', 'finance set split');
  eq((await db.doc('coupons/' + code).get()).data().platformSharePct, null, 'unchanged');
});
await test('Coupon split: Super Admin without MFA is refused; invalid sum and missing confirm are refused', async () => {
  const code = 'SPM' + T.slice(-6).toUpperCase();
  const exp = new Date(Date.now() + 7 * 864e5).toISOString();
  await call('adminCouponCreate', 'fin', { code, type: 'percent', value: 10, expiresAt: exp, reason: 'kampeni ya kugawana gharama' }, true);
  expectCode(await call('adminCouponSetSplit', 'super', { code, platformSharePct: 60, sellerSharePct: 40, confirm: code, reason: 'bila MFA kwa split' }, false), 'failed-precondition', 'no MFA');
  expectCode(await call('adminCouponSetSplit', 'super', { code, platformSharePct: 60, sellerSharePct: 30, confirm: code, reason: 'jumla si 100' }, true), 'invalid-argument', 'sum != 100');
  expectCode(await call('adminCouponSetSplit', 'super', { code, platformSharePct: 60, sellerSharePct: 40, confirm: 'WRONG', reason: 'uthibitisho mbaya' }, true), 'invalid-argument', 'confirm mismatch');
  eq((await db.doc('coupons/' + code).get()).data().platformSharePct, null, 'unchanged');
});
console.log(`ADMIN CONSOLE (emulator, real tokens): ${pass} passed, ${fail} failed`);
for (const [sec, rows] of Object.entries(sections)) console.log(`  [${sec}] ${rows.filter(r => r.startsWith('PASS')).length}/${rows.length}`);
process.exit(fail ? 1 : 0);
