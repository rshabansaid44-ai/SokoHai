#!/usr/bin/env node
/* [SECURITY HARDENING PHASE 1 · 2026-12-30] Regression tests for F1–F6, emulator only.
 * Real Auth-emulator ID tokens against the REAL Firestore rules (REST, Bearer token) and the REAL callables.
 * Nothing here touches production. Exit code 0 only when every check passes.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_security_hardening_phase1_emulator.mjs"
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BLOCKED: emulators required.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* only.'); process.exit(2); }
const OWNER = 'owner-hp1@sokohai.test';
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off';
process.env.SUPER_ADMIN_EMAILS = OWNER; process.env.ADMIN_EMAILS = '';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const db = () => admin.firestore();
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/`;
const PW = 'Phase1-pw-' + Date.now().toString(36) + '-9';
const T = Date.now().toString(36);
const decode = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
const MFA = { firebase: { sign_in_second_factor: 'phone' } };

let pass = 0, fail = 0;
const results = [];
function check(id, name, ok, detail) {
  if (ok) pass++; else fail++;
  const line = `${ok ? 'PASS' : 'FAIL'} | ${id} | ${name}${detail ? ' | ' + detail : ''}`;
  results.push(line); console.log(line);
}

async function account(email, claims, verified = true) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) });
  const j = await r.json();
  const uid = j.localId || (await admin.auth().getUserByEmail(email)).uid;
  await admin.auth().updateUser(uid, { password: PW, emailVerified: verified, disabled: false });
  await admin.auth().setCustomUserClaims(uid, claims || null);
  return uid;
}
async function signIn(email) {
  const si = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) });
  const idToken = (await si.json()).idToken;
  if (!idToken) throw new Error('sign-in failed for ' + email);
  return { idToken, token: decode(idToken), uid: decode(idToken).user_id };
}
// Firestore REST as the user (rules enforced by the emulator). Returns HTTP status.
async function fsPatch(idToken, docPath, field, value) {
  const url = FS + docPath + '?updateMask.fieldPaths=' + encodeURIComponent(field);
  const v = typeof value === 'number' ? { integerValue: String(value) } : typeof value === 'boolean' ? { booleanValue: value } : { stringValue: String(value) };
  const r = await fetch(url, { method: 'PATCH', headers: { authorization: 'Bearer ' + idToken, 'content-type': 'application/json' }, body: JSON.stringify({ fields: { [field]: v } }) });
  return r.status;
}
async function fsCreate(idToken, collection, docId, fields) {
  const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : { stringValue: String(v) }])) };
  const r = await fetch(FS + collection + '?documentId=' + encodeURIComponent(docId), { method: 'POST', headers: { authorization: 'Bearer ' + idToken, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.status;
}
async function fsGet(idToken, docPath) {
  const r = await fetch(FS + docPath, { headers: { authorization: 'Bearer ' + idToken } });
  return r.status;
}
// Callable with MFA-marked token (MFA is required by the sensitive callables; a missing factor is tested separately).
async function call(name, acct, data, { mfa = true } = {}) {
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') return { ok: false, code: 'missing', message: name };
  const tok = acct ? (mfa ? { ...acct.token, ...MFA } : acct.token) : undefined;
  const auth = acct ? { uid: acct.uid, token: tok } : undefined;
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: String((e && e.message) || e) }; }
}
// A permission gate was passed when the call did NOT fail on authorization (any other outcome = gate open).
const gatePassed = (r) => r.ok || !['permission-denied', 'unauthenticated'].includes(r.code);
const denied = (r) => !r.ok && r.code === 'permission-denied';
const revoked = (r) => !r.ok && r.code === 'unauthenticated' && /Kikao/.test(r.message || '');

async function main() {
  const T1 = 'ORD-' + T.toUpperCase();
  // ---------- accounts ----------
  const ownerUid = await account(OWNER, null, true);
  const legacy = { uid: await account(`legacy-${T}@t.test`, { admin: true, role: 'admin' }) };
  const fin = { uid: await account(`fin-${T}@t.test`, { role: 'financeAdmin' }) };
  const ops = { uid: await account(`ops-${T}@t.test`, { role: 'marketplaceAdmin' }) };
  const mod = { uid: await account(`mod-${T}@t.test`, { role: 'moderationAdmin' }) };
  const sup = { uid: await account(`sup-${T}@t.test`, { role: 'customerSupportAdmin' }) };
  const buyer = { uid: await account(`buyer-${T}@t.test`, null) };
  const seller = { uid: await account(`seller-${T}@t.test`, null) };
  const super2 = { uid: await account(`super2-${T}@t.test`, { superAdmin: true, role: 'superAdmin', admin: true }) };
  const legacyS = await signIn(`legacy-${T}@t.test`), finS = await signIn(`fin-${T}@t.test`), opsS = await signIn(`ops-${T}@t.test`);
  const modS = await signIn(`mod-${T}@t.test`), supS = await signIn(`sup-${T}@t.test`);
  const buyerS = await signIn(`buyer-${T}@t.test`), sellerS = await signIn(`seller-${T}@t.test`);
  const legacyA = { uid: legacy.uid, token: legacyS.token }, finA = { uid: fin.uid, token: finS.token }, opsA = { uid: ops.uid, token: opsS.token };
  const modA = { uid: mod.uid, token: modS.token }, supA = { uid: sup.uid, token: supS.token };
  const super2Stale = await signIn(`super2-${T}@t.test`);
  const super2A = { uid: super2.uid, token: super2Stale.token };
  const ownerPre = await signIn(OWNER);
  const activated = await call('adminActivateMyClaims', { uid: ownerUid, token: ownerPre.token }, {}, { mfa: false });
  check('SETUP', 'owner (SUPER_ADMIN_EMAILS) activates Super Admin claims', activated.ok, activated.ok ? '' : activated.message);
  const ownerS = await signIn(OWNER); // fresh token after activation, as the portal does
  const ownerA = { uid: ownerUid, token: ownerS.token };

  // ---------- seed data (Admin SDK = server) ----------
  const prodId = 'P1-' + T;
  await db().doc('products/' + prodId).set({ userId: seller.uid, name: 'Test', price: 1000, publicationStatus: 'published', moderationStatus: 'active', adminHidden: false, createdAt: new Date().toISOString() });
  await db().doc('promotion_requests/PRM-A' + T.toUpperCase()).set({ reference: 'PRM-A', productId: prodId, sellerUid: seller.uid, packageId: 'pk', kind: 'featured', amount: 5000, currency: 'TZS', days: 7, status: 'pending', createdAt: new Date().toISOString() });
  await db().doc('promotion_requests/PRM-B' + T.toUpperCase()).set({ reference: 'PRM-B', productId: prodId, sellerUid: seller.uid, packageId: 'pk', kind: 'featured', amount: 5000, currency: 'TZS', days: 7, status: 'pending', createdAt: new Date().toISOString() });
  await db().doc('system/launch').set({ promotionsManual: true }, { merge: true });
  await db().doc('sokopay_core_transactions/' + T1).set({ buyerId: buyer.uid, sellerId: seller.uid, userId: buyer.uid, amount: 10000, orderId: T1, orderStatus: 'Confirmed', escrowStatus: 'Money Secured', paymentStatus: 'Payment Protected', shipmentStatus: 'Preparing', contractStatus: 'Active', updatedAt: new Date().toISOString() });

  // ================= F1: system/controls, transactions, audit =================
  const ctlPath = 'system/controls';
  check('F1.1', 'plain admin cannot write system/controls (rules)', (await fsPatch(legacyS.idToken, ctlPath, 'lockdown', true)) >= 400);
  check('F1.2', 'Super Admin cannot write system/controls from the browser (server only)', (await fsPatch(ownerS.idToken, ctlPath, 'lockdown', true)) >= 400);

  check('F1.3', 'admin cannot change transaction amount (rules)', (await fsPatch(legacyS.idToken, 'sokopay_core_transactions/' + T1, 'amount', 1)) >= 400);
  check('F1.4', 'admin cannot change transaction orderStatus (rules)', (await fsPatch(legacyS.idToken, 'sokopay_core_transactions/' + T1, 'orderStatus', 'Completed')) >= 400);
  check('F1.5', 'admin cannot change transaction escrowStatus (rules)', (await fsPatch(legacyS.idToken, 'sokopay_core_transactions/' + T1, 'escrowStatus', 'Released')) >= 400);
  check('F1.6', 'Super Admin keeps full authority on a transaction amount (rules)', (await fsPatch(ownerS.idToken, 'sokopay_core_transactions/' + T1, 'amount', 10000)) < 300);

  // buyer / seller flows still work
  check('F1.7', 'buyer can still raise a dispute (orderStatus update by party)', (await fsPatch(buyerS.idToken, 'sokopay_core_transactions/' + T1, 'orderStatus', 'Disputed')) < 300);
  check('F1.8', 'seller can still move shipmentStatus (party)', (await fsPatch(sellerS.idToken, 'sokopay_core_transactions/' + T1, 'shipmentStatus', 'Packed')) < 300);
  check('F1.9', 'buyer cannot change transaction amount', (await fsPatch(buyerS.idToken, 'sokopay_core_transactions/' + T1, 'amount', 1)) >= 400);
  check('F1.10', 'buyer can read own transaction', (await fsGet(buyerS.idToken, 'sokopay_core_transactions/' + T1)) === 200);

  // browser cannot create or forge audit
  const modAudit = 'mod_forge_' + T, promoAudit = 'promo_forge_' + T;
  check('F1.11', 'browser cannot forge a mod_ audit record (admin)', (await fsCreate(legacyS.idToken, 'admin_audit_log', modAudit, { action: 'LISTING_HIDE', actorUid: legacy.uid, actorRole: 'admin', via: 'browser', reason: 'forged reason', createdAt: new Date().toISOString() })) >= 400);
  check('F1.12', 'browser cannot forge a promo_ audit record (admin)', (await fsCreate(legacyS.idToken, 'admin_audit_log', promoAudit, { action: 'PROMOTION_ACTIVATED', actorUid: legacy.uid, actorRole: 'admin', via: 'browser', reason: 'forged reason', createdAt: new Date().toISOString() })) >= 400);
  check('F1.13', 'browser cannot forge an audit record even as Super Admin', (await fsCreate(ownerS.idToken, 'admin_audit_log', 'mod_super_' + T, { action: 'LISTING_HIDE', actorUid: ownerUid, reason: 'forged', createdAt: new Date().toISOString() })) >= 400);
  check('F1.14', 'browser cannot edit an existing audit record', (await fsPatch(ownerS.idToken, 'admin_audit_log/' + promoAudit, 'reason', 'x')) >= 400);

  // moderation through the server
  const mod1 = await call('adminModerateListing', modA, { collection: 'products', id: prodId, action: 'hide', reason: 'Tangazo la majaribio' });
  check('F1.15', 'moderation hide goes through server callable and writes audit (moderation role)', mod1.ok, mod1.message);
  const modAuditSnap = await db().collection('admin_audit_log').where('action', '==', 'LISTING_HIDE').where('target.id', '==', prodId).get();
  check('F1.16', 'server wrote LISTING_HIDE audit with result success', modAuditSnap.docs.some(d => d.data().result === 'success' && d.data().actorUid === mod.uid));
  const pDoc = (await db().doc('products/' + prodId).get()).data();
  check('F1.17', 'listing is hidden after server moderation', pDoc.adminHidden === true && pDoc.moderationStatus === 'hidden');
  check('F1.18', 'browser cannot write moderation fields on a listing (rules)', (await fsPatch(sellerS.idToken, 'products/' + prodId, 'adminHidden', false)) >= 400);

  // promotions through the server
  const promoRef = ('TX' + T).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 30);
  const promoDenied = await call('adminPromotionDecide', legacyA, { requestId: 'PRM-A' + T.toUpperCase(), decision: 'activate', provider: 'mpesa', paymentRef: promoRef });
  check('F1.19', 'plain admin cannot activate a promotion (needs finance.manage)', denied(promoDenied), promoDenied.code);
  const promoOk = await call('adminPromotionDecide', finA, { requestId: 'PRM-A' + T.toUpperCase(), decision: 'activate', provider: 'mpesa', paymentRef: promoRef });
  check('F1.20', 'finance activates a promotion with a verified reference (server)', promoOk.ok, promoOk.message);
  const actAudit = (await db().doc('admin_audit_log/promo_PRM-A' + T.toUpperCase() + '_activate').get()).data() || {};
  check('F1.21', 'promotion activation audit is server-written with result success', actAudit.result === 'success' && actAudit.action === 'PROMOTION_ACTIVATED');
  const boosted = (await db().doc('products/' + prodId).get()).data();
  check('F1.22', 'promotion activation boosts the listing atomically', boosted.isBoosted === true && boosted.boostPaidRef === 'PRM-A' + T.toUpperCase());
  const reuse = await call('adminPromotionDecide', finA, { requestId: 'PRM-B' + T.toUpperCase(), decision: 'activate', provider: 'mpesa', paymentRef: promoRef });
  check('F1.23', 'the same payment reference cannot activate a second promotion', !reuse.ok && reuse.code === 'failed-precondition', reuse.code);
  check('F1.24', 'browser cannot write promotion_requests status (rules)', (await fsPatch(finS.idToken, 'promotion_requests/PRM-B' + T.toUpperCase(), 'status', 'active')) >= 400);
  const rej = await call('adminPromotionDecide', finA, { requestId: 'PRM-B' + T.toUpperCase(), decision: 'reject', reason: 'Malipo hayakupatikana' });
  check('F1.25', 'finance rejects a promotion through the server with audit', rej.ok && (await db().doc('admin_audit_log/promo_PRM-B' + T.toUpperCase() + '_reject').get()).data()?.result === 'success', rej.message);

  // ================= F4: permission matrix (gate probes) =================
  // Probe payloads are deliberately invalid: "gate passed" means the call got past authorization and failed on input.
  const probes = [
    ['pricing (finance.manage) adminPlanUpsert', 'adminPlanUpsert', {}],
    ['coupon create (finance.manage) adminCouponCreate', 'adminCouponCreate', {}],
    ['coupon split (super/finance) adminCouponSetSplit', 'adminCouponSetSplit', {}],
    ['delivery hold (marketplace.manage) adminDeliveryHold', 'adminDeliveryHold', {}],
    ['listing moderation (moderation.manage) adminModerateListing', 'adminModerateListing', {}],
    ['account status (security.manage) adminSetAccountStatus', 'adminSetAccountStatus', {}],
    ['role change (super only) adminSetRole', 'adminSetRole', {}],
    ['refund (finance.manage) refundOrder', 'refundOrder', {}],
    ['withdrawal (finance.manage) withdrawalResolve', 'withdrawalResolve', {}]
  ];
  const who = { legacy: legacyA, finance: finA, operations: opsA, moderation: modA, support: supA, superAdmin: ownerA };
  // expected: pass = gate open for that role; deny = permission-denied
  const expect = {
    legacy:     { 'adminPlanUpsert': 'deny', 'adminCouponCreate': 'deny', 'adminCouponSetSplit': 'deny', 'adminDeliveryHold': 'pass', 'adminModerateListing': 'pass', 'adminSetAccountStatus': 'deny', 'adminSetRole': 'deny', 'refundOrder': 'deny', 'withdrawalResolve': 'deny' },
    finance:    { 'adminPlanUpsert': 'pass', 'adminCouponCreate': 'pass', 'adminCouponSetSplit': 'deny', 'adminDeliveryHold': 'deny', 'adminModerateListing': 'deny', 'adminSetAccountStatus': 'deny', 'adminSetRole': 'deny', 'refundOrder': 'pass', 'withdrawalResolve': 'pass' },
    operations: { 'adminPlanUpsert': 'deny', 'adminCouponCreate': 'deny', 'adminCouponSetSplit': 'deny', 'adminDeliveryHold': 'pass', 'adminModerateListing': 'deny', 'adminSetAccountStatus': 'deny', 'adminSetRole': 'deny', 'refundOrder': 'deny', 'withdrawalResolve': 'deny' },
    moderation: { 'adminPlanUpsert': 'deny', 'adminCouponCreate': 'deny', 'adminCouponSetSplit': 'deny', 'adminDeliveryHold': 'deny', 'adminModerateListing': 'pass', 'adminSetAccountStatus': 'deny', 'adminSetRole': 'deny', 'refundOrder': 'deny', 'withdrawalResolve': 'deny' },
    support:    { 'adminPlanUpsert': 'deny', 'adminCouponCreate': 'deny', 'adminCouponSetSplit': 'deny', 'adminDeliveryHold': 'deny', 'adminModerateListing': 'deny', 'adminSetAccountStatus': 'deny', 'adminSetRole': 'deny', 'refundOrder': 'deny', 'withdrawalResolve': 'deny' },
    superAdmin: { 'adminPlanUpsert': 'pass', 'adminCouponCreate': 'pass', 'adminCouponSetSplit': 'pass', 'adminDeliveryHold': 'pass', 'adminModerateListing': 'pass', 'adminSetAccountStatus': 'pass', 'adminSetRole': 'pass', 'refundOrder': 'pass', 'withdrawalResolve': 'pass' }
  };
  const matrix = {};
  for (const [roleName, acct] of Object.entries(who)) {
    matrix[roleName] = {};
    for (const [label, fn, data] of probes) {
      const r = await call(fn, acct, data);
      const got = gatePassed(r) ? 'pass' : (denied(r) ? 'deny' : 'other:' + r.code);
      matrix[roleName][fn] = got;
      const want = expect[roleName][fn];
      const okRow = got === want || (want === 'pass' && got === 'pass');
      check('F4.' + roleName + '.' + fn, `${roleName} → ${label} expected ${want}`, okRow, `got ${got}${r.code ? ' (' + r.code + ')' : ''}`);
    }
  }
  check('F4.legacy.noStar', 'plain admin permission set contains no "*"', !require(path.join(ROOT, 'functions', 'authz.js')).permissionsFor({ auth: { uid: 'x', token: { admin: true, role: 'admin', email_verified: false } } }).includes('*'));
  const authzMod = require(path.join(ROOT, 'functions', 'authz.js'));
  check('F4.legacy.noFinance', 'plain admin has no finance.manage / security.manage / pricing.manage', ['finance.manage', 'security.manage', 'pricing.manage'].every(p => !authzMod.hasPermission({ auth: { uid: 'x', token: { admin: true, role: 'admin' } } }, p)));
  check('F4.legacy.auditReadOnly', 'plain admin has NO audit.read by default (PHASE 1 FINAL: audit only via explicit finance/security role)', authzMod.hasPermission({ auth: { uid: 'x', token: { admin: true, role: 'admin' } } }, 'audit.read') === false && authzMod.hasPermission({ auth: { uid: 'y', token: { admin: true, role: 'financeAdmin' } } }, 'audit.read') === true);
  check('F4.superAll', 'Super Admin keeps every permission', authzMod.hasPermission({ auth: { uid: 'y', token: { superAdmin: true } } }, 'anything.at.all'));

  // ================= F5: revocation / stale tokens =================
  const preDemote = await call('adminRolesMatrix', super2A, {});
  check('F5.0', 'Super Admin token works before downgrade', gatePassed(preDemote), preDemote.message);
  const demote = await call('adminSetRole', ownerA, { uid: super2.uid, role: 'financeAdmin', reason: 'Majaribio ya kushusha cheo', confirm: super2.uid });
  check('F5.1', 'owner downgrades second Super Admin to financeAdmin (audited)', demote.ok, demote.message);
  const stale = await call('adminRolesMatrix', super2A, {});
  check('F5.2', 'downgraded Super Admin with the OLD token is refused by callables', revoked(stale) || denied(stale), stale.code + ' ' + (stale.message || '').slice(0, 60));
  check('F5.3', 'downgraded Super Admin with OLD token cannot write system/controls (rules)', (await fsPatch(super2Stale.idToken, ctlPath, 'lockdown', true)) >= 400);
  // RESIDUAL R-1 (documented, not counted): rules-side ADMIN (non-super) checks are claim-based until the ID token expires.
  // Firestore Rules allow at most 10 get()/exists() per request, so the epoch is checked for Super Admin only.
  const staleAudit = await fsGet(super2Stale.idToken, 'admin_audit_log/' + promoAudit);
  console.log(`INFO     | F5.4 | residual R-1: stale ex-Super Admin token, rules admin-read of audit log => HTTP ${staleAudit} (callables refuse it at once; token expiry bounds the rules window)`);
  check('F5.5', 'downgraded Super Admin with OLD token cannot change a transaction amount', (await fsPatch(super2Stale.idToken, 'sokopay_core_transactions/' + T1, 'amount', 2)) >= 400);
  const super2Fresh = await signIn(`super2-${T}@t.test`);
  const freshCall = await call('adminSetRole', { uid: super2.uid, token: super2Fresh.token }, { uid: ownerUid, role: 'superAdmin', reason: 'Jaribio', confirm: ownerUid });
  check('F5.6', 'fresh token of downgraded account cannot make Super Admin changes', denied(freshCall), freshCall.code);
  check('F5.7', 'fresh downgraded token cannot change system/controls (rules)', (await fsPatch(super2Fresh.idToken, ctlPath, 'lockdown', true)) >= 400);
  const epochDoc = (await db().doc('authz_epochs/' + super2.uid).get()).data() || {};
  check('F5.8', 'authorization epoch was written by the server on downgrade', epochDoc.epoch === 1, JSON.stringify(epochDoc));
  // suspended account: tokens revoked
  const sus = { uid: await account(`suspend-${T}@t.test`, { role: 'moderationAdmin' }) };
  const susS = await signIn(`suspend-${T}@t.test`);
  const susOk = await call('adminModerateListing', { uid: sus.uid, token: susS.token }, { collection: 'products', id: 'missing-x', action: 'hide', reason: 'probe' });
  check('F5.9', 'active moderation admin passes the gate before suspension', gatePassed(susOk), susOk.code);
  await new Promise(r => setTimeout(r, 1200)); // auth_time has 1-second resolution: revoke in a later second
  await admin.auth().revokeRefreshTokens(sus.uid);
  const susAfter = await call('adminModerateListing', { uid: sus.uid, token: susS.token }, { collection: 'products', id: 'missing-x', action: 'hide', reason: 'probe' });
  check('F5.10', 'token issued before revokeRefreshTokens is refused', revoked(susAfter), susAfter.code + ' ' + (susAfter.message || '').slice(0, 60));

  // ================= MFA still enforced =================
  const noMfa = await call('adminSetRole', ownerA, { uid: sup.uid, role: 'none', reason: 'majaribio ya MFA', confirm: sup.uid }, { mfa: false });
  check('MFA.1', 'Super Admin without second factor is refused for role changes', !noMfa.ok && noMfa.code === 'failed-precondition', noMfa.code);
  const noMfaMod = await call('adminModerateListing', modA, { collection: 'products', id: prodId, action: 'restore', reason: 'majaribio ya MFA' }, { mfa: false });
  check('MFA.2', 'moderation without second factor is refused', !noMfaMod.ok && noMfaMod.code === 'failed-precondition', noMfaMod.code);
  const mfaOk = await call('adminModerateListing', modA, { collection: 'products', id: prodId, action: 'restore', reason: 'Majaribio ya MFA: inarudi' });
  check('MFA.3', 'moderation with second factor passes and audits', mfaOk.ok, mfaOk.message);

  // ================= F6: audit-first claims, fail closed, compensation =================
  const target = { uid: await account(`target-${T}@t.test`, null) };
  const beforeClaims = (await admin.auth().getUser(target.uid)).customClaims || null;
  // (a) audit cannot be written -> nothing changes
  const realCollection = db().collection.bind(db());
  db().collection = (name) => { if (name === 'admin_audit_log') { db().collection = realCollection; throw new Error('simulated audit outage'); } return realCollection(name); };
  const aFail = await call('adminSetRole', ownerA, { uid: target.uid, role: 'moderationAdmin', reason: 'Jaribio la kukatika kwa audit', confirm: target.uid });
  db().collection = realCollection;
  const afterA = (await admin.auth().getUser(target.uid)).customClaims || null;
  check('F6.1', 'audit outage before a claim change fails closed (error)', !aFail.ok, aFail.code);
  check('F6.2', 'audit outage leaves claims unchanged', JSON.stringify(afterA) === JSON.stringify(beforeClaims), JSON.stringify(afterA));
  // (b) claim write fails after the pending audit -> compensation restores claims and marks audit failed
  const realSet = admin.auth().setCustomUserClaims.bind(admin.auth());
  admin.auth().setCustomUserClaims = async (uid, c) => { if (uid === target.uid && c && c.role === 'moderationAdmin') { admin.auth().setCustomUserClaims = realSet; throw new Error('simulated claims outage'); } return realSet(uid, c); };
  const bFail = await call('adminSetRole', ownerA, { uid: target.uid, role: 'moderationAdmin', reason: 'Jaribio la kukatika kwa claims', confirm: target.uid });
  admin.auth().setCustomUserClaims = realSet;
  const afterB = (await admin.auth().getUser(target.uid)).customClaims || null;
  check('F6.3', 'claims outage after audit fails closed (error)', !bFail.ok && bFail.code === 'internal', bFail.code);
  check('F6.4', 'claims outage compensates: previous claims restored', JSON.stringify(afterB) === JSON.stringify(beforeClaims), JSON.stringify(afterB));
  const failedAudit = await db().collection('admin_audit_log').where('action', '==', 'ROLE_SET').where('target.uid', '==', target.uid).get();
  const results6 = failedAudit.docs.map(d => d.data().result);
  check('F6.5', 'failed role change leaves a server audit record with result failed (no success)', results6.includes('failed') && !results6.includes('success'), JSON.stringify(results6));
  // (c) success path writes pending -> success
  const cOk = await call('adminSetRole', ownerA, { uid: target.uid, role: 'moderationAdmin', reason: 'Jaribio la mafanikio', confirm: target.uid });
  check('F6.6', 'successful role change is applied', cOk.ok, cOk.message);
  const okAudit = await db().collection('admin_audit_log').where('action', '==', 'ROLE_SET').where('target.uid', '==', target.uid).where('result', '==', 'success').get();
  check('F6.7', 'successful role change has a success audit record', okAudit.size >= 1);
  const pendingLeft = await db().collection('admin_audit_log').where('action', '==', 'ROLE_SET').where('target.uid', '==', target.uid).where('result', '==', 'pending').get();
  check('F6.8', 'no pending audit record is left behind after completion', pendingLeft.size === 0, 'pending=' + pendingLeft.size);
  // browser cannot alter the audit trail
  check('F6.9', 'browser cannot change the server-written ROLE_SET audit record', (await fsPatch(ownerS.idToken, 'admin_audit_log/' + okAudit.docs[0].id, 'result', 'failed')) >= 400);

  // ---------- summary ----------
  console.log('\nMATRIX ' + JSON.stringify(matrix));
  console.log(`\nSUMMARY security-hardening-phase1: ${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FATAL', e); process.exitCode = 1; });
