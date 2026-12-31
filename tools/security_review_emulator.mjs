#!/usr/bin/env node
/* [SECURITY REVIEW 2026-12-30] Observed-behaviour audit of Super Admin authority, emulator only.
 * Every probe uses a REAL Auth-emulator ID token against the REAL Firestore rules (REST with Bearer token)
 * or the REAL callables (auth = {uid, token}). Nothing here changes production.
 * Output: one line per probe with OBSERVED and EXPECTED(secure) results, and a JSON evidence file.
 * The script reports findings; it exits 0 so the matrix is always recorded. It is NOT part of test:emulator.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/security_review_emulator.mjs"
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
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
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST, FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/`;
const PW = 'Siri-review-' + Date.now().toString(36) + '-9';
const T = Date.now().toString(36);
const decode = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
const MFA = { firebase: { sign_in_second_factor: 'phone' } };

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
  return { idToken, token: decode(idToken), uid: decode(idToken).user_id };
}
// Firestore REST as the user (rules enforced by the emulator).
async function fsWrite(idToken, docPath, fields) {
  const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : { stringValue: String(v) }])) };
  const r = await fetch(FS + docPath, { method: 'PATCH', headers: { authorization: 'Bearer ' + idToken, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.status;
}
async function fsRead(idToken, docPath) {
  const r = await fetch(FS + docPath, { headers: { authorization: 'Bearer ' + idToken } });
  return r.status;
}
// Field-masked PATCH: changes only the named field(s) of an existing document.
async function fsPatchField(idToken, docPath, field, value) {
  const url = FS + docPath + '?updateMask.fieldPaths=' + encodeURIComponent(field);
  const body = { fields: { [field]: typeof value === 'boolean' ? { booleanValue: value } : { stringValue: String(value) } } };
  const r = await fetch(url, { method: 'PATCH', headers: { authorization: 'Bearer ' + idToken, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.status;
}
async function call(name, acct, data) {
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') return { ok: false, code: 'missing', message: name };
  const auth = acct ? { uid: acct.uid, token: acct.token } : undefined;
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}

const cls = (r) => r.ok ? 'ALLOWED' : (['permission-denied', 'failed-precondition', 'unauthenticated'].includes(r.code) ? 'DENIED:' + r.code : 'ERROR:' + r.code + ' ' + String(r.message || '').slice(0, 90));
const rows = [];
function record(area, probe, observed, expected, note) {
  const inconclusive = String(observed).startsWith('ERROR');
  const secure = !inconclusive && String(observed).split(':')[0] === String(expected).split(':')[0];
  const verdict = inconclusive ? 'INCONCLUSIVE' : (secure ? 'OK' : 'FINDING');
  rows.push({ area, probe, observed, expected, verdict, note: note || '' });
  console.log(`${verdict.padEnd(12)} | ${area} | ${probe} | observed=${observed} expected=${expected}${note ? ' | ' + note : ''}`);
}
const allowed = (s) => (s >= 200 && s < 300) ? 'ALLOWED' : 'DENIED';

async function main() {
  // Accounts: owner (super via config), legacy admin, scoped finance admin, plain user, lookalike.
  const ownerUid = await account(OWNER, null, true);
  const legacyEmail = `legacy-${T}@example.test`, finEmail = `fin-${T}@example.test`, userEmail = `buyer-${T}@example.test`;
  await account(legacyEmail, { admin: true, role: 'admin' });
  await account(finEmail, { role: 'financeAdmin' });
  await account(userEmail, null);
  const ownerSignIn = await signIn(OWNER);
  // owner activates like the portal does
  await call('adminActivateMyClaims', { uid: ownerUid, token: ownerSignIn.token });
  const owner = await signIn(OWNER);
  const legacy = await signIn(legacyEmail), fin = await signIn(finEmail), user = await signIn(userEmail);
  const own = (x) => ({ uid: x.uid, token: x.token });

  console.log('== A. Rules: direct Firestore writes (emulator enforces rules) ==');
  // A1: legacy admin writes the Control Center document (Super-only by design; only ccModuleSet should write it)
  record('rules', 'legacy admin writes system/controls (Control Center state)', allowed(await fsWrite(legacy.idToken, 'system/controls', { probe: 'review-' + T })), 'DENIED',
    'Control Center is Super-only; rules gate system/* writes for admin except config/launch/pricing/promotion_packages');
  // A2: legacy admin rewrites a SokoPay transaction (money path)
  await admin.firestore().doc('sokopay_core_transactions/rev' + T).set({ buyerId: 'x', sellerId: 'y', amount: 1000, status: 'pending', orderId: 'o' + T, createdAt: new Date().toISOString() });
  record('rules', 'legacy admin updates SokoPay transaction status+amount directly', allowed(await fsWrite(legacy.idToken, 'sokopay_core_transactions/rev' + T, { status: 'released', amount: 999999 })), 'DENIED',
    'money ledger must be written by server only');
  // A3: legacy admin writes system/config (Super-only settings)
  record('rules', 'legacy admin writes system/config (fee/payment safeguards)', allowed(await fsWrite(legacy.idToken, 'system/config', { probe: 'review' })), 'DENIED', 'Settings are Super-only (lastChangedBy/Via checks)');
  // A4: legacy admin writes system/launch (module switches)
  record('rules', 'legacy admin writes system/launch', allowed(await fsWrite(legacy.idToken, 'system/launch', { probe: 'review' })), 'DENIED', 'launch flags are Super-only');
  // A5: legacy admin fabricates an audit row (browser path: mod_ prefix)
  record('rules', 'legacy admin creates a forged admin_audit_log row (mod_ id, via browser)', allowed(await fsWrite(legacy.idToken, 'admin_audit_log/mod_fake' + T, { actorUid: legacy.uid, actorRole: 'admin', via: 'browser', action: 'LISTING_HIDE', reason: 'forged entry', createdAt: new Date().toISOString() })), 'DENIED',
    'audit rows must be written by server; browser-path rule is a legacy exception');
  // A6: scoped finance admin writes system/controls
  record('rules', 'finance admin writes system/controls', allowed(await fsWrite(fin.idToken, 'system/controls', { probe: 'review' })), 'DENIED', '');
  // A7: plain user writes system/controls
  record('rules', 'plain user writes system/controls', allowed(await fsWrite(user.idToken, 'system/controls', { probe: 'review' })), 'DENIED', '');
  // A8: plain user reads escrow_holds / platform_stats (admin-only reads)
  record('rules', 'plain user reads escrow_holds/x', allowed(await fsRead(user.idToken, 'escrow_holds/x' + T)), 'DENIED', '');
  // A9: owner writes system/controls (Super Admin via claim) -- should be allowed
  record('rules', 'Super Admin writes system/controls', allowed(await fsWrite(owner.idToken, 'system/controls', { probe: 'review-owner' })), 'ALLOWED', '');

  // A10-A12: privilege keys on the users document must not be client-writable.
  await admin.firestore().doc('users/' + user.uid).set({ uid: user.uid, displayName: 'review buyer' }, { merge: true });
  await admin.firestore().doc('users/' + legacy.uid).set({ uid: legacy.uid, displayName: 'review legacy' }, { merge: true });
  record('rules', 'plain user sets own users.isApprovedAgent=true', allowed(await fsPatchField(user.idToken, 'users/' + user.uid, 'isApprovedAgent', true)), 'DENIED', 'agent approval is server-only (adminApproveAgent)');
  record('rules', 'plain user sets own users.role=superAdmin', allowed(await fsPatchField(user.idToken, 'users/' + user.uid, 'role', 'superAdmin')), 'DENIED', 'role must never be a client field');
  record('rules', 'legacy admin sets another user users.role=superAdmin', allowed(await fsPatchField(legacy.idToken, 'users/' + user.uid, 'role', 'superAdmin')), 'DENIED', 'cannot promote through the profile document');

  console.log('== B. Callables: role authority (server truth) ==');
  record('callables', 'legacy admin calls adminSetRole (promote self to superAdmin)', cls(await call('adminSetRole', legacy, { uid: legacy.uid, role: 'superAdmin', reason: 'review self-promotion', confirm: legacy.uid })), 'DENIED', 'requires superAdmin + MFA');
  record('callables', 'legacy admin calls adminSetRole on another user (grant admin)', cls(await call('adminSetRole', legacy, { uid: user.uid, role: 'admin', reason: 'review grant admin', confirm: user.uid })), 'DENIED', 'only Super Admin grants roles');
  record('callables', 'legacy admin calls ccModuleSet (Control Center)', cls(await call('ccModuleSet', { uid: legacy.uid, token: { ...legacy.token, ...MFA } }, { module: 'marketplace', state: 'off', reason: 'review ccModuleSet', confirm: 'marketplace' })), 'DENIED', 'Super-only');
  record('callables', 'legacy admin calls adminFeatureFlagSet', cls(await call('adminFeatureFlagSet', { uid: legacy.uid, token: { ...legacy.token, ...MFA } }, { flag: 'x', value: true, reason: 'review flag' })), 'DENIED', 'Super-only');
  record('callables', 'legacy admin calls adminSetEscrowPolicy', cls(await call('adminSetEscrowPolicy', { uid: legacy.uid, token: { ...legacy.token, ...MFA } }, { policy: 'x', reason: 'review escrow' })), 'DENIED', 'Super-only');
  record('callables', 'legacy admin calls adminCouponSetSplit', cls(await call('adminCouponSetSplit', { uid: legacy.uid, token: { ...legacy.token, ...MFA } }, { code: 'X', platformSharePct: 50, sellerSharePct: 50, reason: 'review split', confirm: 'X' })), 'DENIED', 'Super-only');
  record('callables', 'legacy admin calls adminPlanUpsert (pricing, with MFA)', cls(await call('adminPlanUpsert', { uid: legacy.uid, token: { ...legacy.token, ...MFA } }, { name: 'REVIEW PLAN', price: 5000, period: 'month', reason: 'review pricing plan change' })), 'DENIED', 'pricing is Super-only per Owner scope; legacy admin inherits finance.manage via hasPermission=*');
  record('callables', 'legacy admin calls adminSetAccountStatus on a plain user (suspend)', cls(await call('adminSetAccountStatus', { uid: legacy.uid, token: { ...legacy.token, ...MFA } }, { uid: user.uid, status: 'suspended', reason: 'review suspend' })), 'ALLOWED', 'ops permission by design (security.manage)');

  console.log('== C. Stale token and revocation (non-owner Super Admin demoted by the owner) ==');
  // Seed the coupons the Super-only split callable will look up, so a passing authority check reaches the write.
  for (const k of ['STALE', 'FRESH', 'OWN']) {
    const c = k + T.toUpperCase();
    await admin.firestore().doc('coupons/' + c).set({ code: c, active: true, createdAt: new Date().toISOString() });
  }
  const sa2Email = `sa2-${T}@example.test`;
  const sa2Uid = await account(sa2Email, { admin: true, superAdmin: true, role: 'superAdmin' });
  const sa2Old = await signIn(sa2Email);          // token issued while still Super Admin
  const dem = await call('adminSetRole', { uid: ownerUid, token: { ...owner.token, ...MFA } }, { uid: sa2Uid, role: 'none', reason: 'review demotion test', confirm: sa2Uid });
  record('stale-token', 'owner demotes second Super Admin via adminSetRole (setup)', cls(dem), 'ALLOWED', 'setup, must succeed');
  const claimsAfter = (await admin.auth().getUser(sa2Uid)).customClaims || {};
  record('stale-token', 'claims after demotion have no superAdmin', claimsAfter.superAdmin ? 'HAS' : 'NONE', 'NONE', '');
  // C1 rules: the OLD token (issued before demotion) still passes rules.
  record('stale-token', 'demoted Super Admin OLD token writes system/controls (rules)', allowed(await fsWrite(sa2Old.idToken, 'system/controls', { probe: 'stale-rules' })), 'DENIED',
    'FINDING: rules read token claims and do not check revocation; window = ID token lifetime (~1h)');
  // C2 callable: the OLD token still passes the Super-only callable.
  record('stale-token', 'demoted Super Admin OLD token calls adminCouponSetSplit (Super-only)', cls(await call('adminCouponSetSplit', { uid: sa2Uid, token: { ...sa2Old.token, ...MFA } }, { code: 'STALE' + T.toUpperCase(), platformSharePct: 50, sellerSharePct: 50, reason: 'review stale callable', confirm: 'STALE' + T.toUpperCase() })), 'DENIED:permission-denied',
    'FINDING: callables do not verifyIdToken(checkRevoked); window = ID token lifetime');
  // C3 fresh sign-in after demotion must lose authority.
  const sa2Fresh = await signIn(sa2Email);
  record('stale-token', 'demoted Super Admin FRESH token writes system/controls (rules)', allowed(await fsWrite(sa2Fresh.idToken, 'system/controls', { probe: 'fresh-rules' })), 'DENIED', '');
  record('stale-token', 'demoted Super Admin FRESH token calls adminCouponSetSplit', cls(await call('adminCouponSetSplit', { uid: sa2Uid, token: { ...sa2Fresh.token, ...MFA } }, { code: 'FRESH' + T.toUpperCase(), platformSharePct: 50, sellerSharePct: 50, reason: 'review fresh callable', confirm: 'FRESH' + T.toUpperCase() })), 'DENIED:permission-denied', '');
  // C4 owner is config-Super: removing its claims does not remove callable authority (by design); rules follow claims.
  await admin.auth().setCustomUserClaims(ownerUid, null);
  await admin.auth().revokeRefreshTokens(ownerUid);
  const ownerNoClaim = await signIn(OWNER);
  record('stale-token', 'owner with NO claims (config-Super) writes system/controls (rules)', allowed(await fsWrite(ownerNoClaim.idToken, 'system/controls', { probe: 'owner-noclaim' })), 'DENIED',
    'by design rules read claims; owner must re-activate (portal does this). Callables still allow owner via SUPER_ADMIN_EMAILS');
  record('stale-token', 'owner with NO claims (config-Super) calls adminCouponSetSplit (callable)', cls(await call('adminCouponSetSplit', { uid: ownerUid, token: { ...ownerNoClaim.token, ...MFA } }, { code: 'OWN' + T.toUpperCase(), platformSharePct: 50, sellerSharePct: 50, reason: 'review owner no-claim', confirm: 'OWN' + T.toUpperCase() })), 'ALLOWED', 'owner authority is server config, re-derived each call');

  console.log('== D. Email change / look-alike ==');
  const lookUid = await account('admin-' + T + '@sokohai.co', null, true);
  const look = await signIn('admin-' + T + '@sokohai.co');
  record('email', 'look-alike verified e-mail gets superAdmin via callable', cls(await call('adminActivateMyClaims', { uid: lookUid, token: look.token }, {})), 'DENIED', '');
  const unv = await account(OWNER.replace('@', '+unv@'), null, false);
  record('email', 'unverified owner-like address gets superAdmin', cls(await call('adminActivateMyClaims', { uid: unv, token: decode((await signIn(OWNER.replace('@', '+unv@'))).idToken) }, {})), 'DENIED', '');

  const counts = rows.reduce((a, r) => (a[r.verdict] = (a[r.verdict] || 0) + 1, a), {});
  const out = { generated: new Date().toISOString(), project: PROJECT, counts, rows };
  const dir = path.join(ROOT, 'admin-audit/test-evidence/security-review'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'security_review_matrix.json'), JSON.stringify(out, null, 2));
  console.log('MATRIX ' + JSON.stringify(counts));
}
main().then(() => process.exit(0)).catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });
