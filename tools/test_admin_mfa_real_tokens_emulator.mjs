#!/usr/bin/env node
/* [ADMIN 2026-12-29] Server-side MFA gate tested with REAL emulator-issued ID tokens (no fabricated claims).
 *
 * Why phone MFA: the Firebase Auth emulator (firebase-tools 15.x/16.x, checked in node_modules) implements
 * second-factor enrolment and sign-in for SMS (PHONE_SMS) only; TOTP is not implemented there. The server gate
 * (admin-authority.js requireMfa) reads firebase.sign_in_second_factor from the VERIFIED token, which is identical
 * for any second factor, so this exercises the real gate end-to-end.
 *
 * Steps (all against the local Auth emulator):
 *   1. enable MFA (PHONE_SMS) on the emulator project;
 *   2. create a verified super admin; sign in -> ID token WITHOUT second factor;
 *   3. enrol a phone second factor; sign in again -> MFA pending -> finalize -> ID token WITH second factor;
 *   4. admin.auth().verifyIdToken(...) on both tokens (real verification, real claims);
 *   5. call the protected callable with the verified token as onCall does (auth.token = decoded token).
 * Expected: without second factor -> refused (failed-precondition, nothing written); with it -> allowed.
 * Run: emulators up (auth+firestore), then: node tools/test_admin_mfa_real_tokens_emulator.mjs */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (!process.env.FIRESTORE_EMULATOR_HOST || !AUTH) { console.error('BLOCKED: emulators zinahitajika (FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST).'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: test inaruhusiwa kwenye demo-* project pekee.'); process.exit(2); }
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();

let pass = 0, fail = 0;
async function test(name, fn) { try { await fn(); pass++; console.log('  PASS ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message)); } }
const ok = (c, m) => { if (!c) throw new Error(m); };

const BASE_V1 = `http://${AUTH}/identitytoolkit.googleapis.com/v1`;
const BASE_V2 = `http://${AUTH}/identitytoolkit.googleapis.com/v2`;
async function rest(url, body, method) {
  const r = await fetch(url, { method: method || 'POST', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
}
async function emulatorCode(phone) {
  // The emulator exposes issued verification codes at its own endpoint (no SMS is sent).
  const r = await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/verificationCodes`);
  const list = (await r.json()).verificationCodes || [];
  const hit = list.filter(c => c.phoneNumber === phone).pop();
  if (!hit) throw new Error('no emulator verification code for ' + phone);
  return hit.code;
}

const T = Date.now().toString(36);
const EMAIL = 'mfa-real-' + T + '@example.test', PW = 'Siri-' + T + '-9', PHONE = '+255712' + String(Math.floor(100000 + Math.random() * 899999));

console.log('MFA REAL-TOKEN GATE (emulator)');
// 1. Enable phone MFA on the emulator project (emulator-only admin endpoint).
const cfgRes = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v2/projects/${PROJECT}/config?updateMask=mfa.state,mfa.enabledProviders`, {
  method: 'PATCH', headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
  body: JSON.stringify({ mfa: { state: 'ENABLED', enabledProviders: ['PHONE_SMS'] } }) });
const cfg = { status: cfgRes.status, body: await cfgRes.json().catch(() => ({})) };
ok(cfg.status === 200, 'enable MFA config failed: ' + cfg.status + ' ' + JSON.stringify(cfg.body).slice(0, 160));

// 2. Super admin account (verified e-mail, claims mirrored into the token by Auth).
const su = await rest(`${BASE_V1}/accounts:signUp?key=demo`, { email: EMAIL, password: PW, returnSecureToken: true });
ok(su.status === 200, 'signUp failed');
const uid = su.body.localId;
await admin.auth().updateUser(uid, { emailVerified: true });
await admin.auth().setCustomUserClaims(uid, { admin: true, superAdmin: true, role: 'superAdmin' });
await db.doc('users/' + uid).set({ uid, email: EMAIL, role: 'superAdmin' }, { merge: true });

let idNoMfa = null, idWithMfa = null;
await test('sign-in before MFA: ID token has NO second factor', async () => {
  const s = await rest(`${BASE_V1}/accounts:signInWithPassword?key=demo`, { email: EMAIL, password: PW, returnSecureToken: true });
  ok(s.status === 200 && s.body.idToken, 'signIn failed: ' + JSON.stringify(s.body).slice(0, 160));
  idNoMfa = s.body.idToken;
  const v = await admin.auth().verifyIdToken(idNoMfa);
  ok(!(v.firebase && v.firebase.sign_in_second_factor), 'unexpected second factor claim');
  ok(v.superAdmin === true, 'claims not in token');
});

await test('enrol phone second factor (emulator issues code)', async () => {
  const st = await rest(`${BASE_V2}/accounts/mfaEnrollment:start?key=demo`, { idToken: idNoMfa, phoneEnrollmentInfo: { phoneNumber: PHONE } });
  ok(st.status === 200 && st.body.phoneSessionInfo, 'enrollment start failed: ' + JSON.stringify(st.body).slice(0, 200));
  const code = await emulatorCode(PHONE);
  const fin = await rest(`${BASE_V2}/accounts/mfaEnrollment:finalize?key=demo`, { idToken: idNoMfa, phoneVerificationInfo: { sessionInfo: st.body.phoneSessionInfo.sessionInfo, code } });
  ok(fin.status === 200, 'enrollment finalize failed: ' + JSON.stringify(fin.body).slice(0, 200));
});

await test('sign-in with MFA: second factor completes, ID token carries sign_in_second_factor', async () => {
  const s1 = await rest(`${BASE_V1}/accounts:signInWithPassword?key=demo`, { email: EMAIL, password: PW, returnSecureToken: true });
  ok(s1.body.mfaPendingCredential, 'MFA pending credential missing: ' + JSON.stringify(s1.body).slice(0, 200));
  const enrolment = (s1.body.mfaInfo || [])[0];
  ok(enrolment && enrolment.mfaEnrollmentId, 'mfaInfo missing');
  const ss = await rest(`${BASE_V2}/accounts/mfaSignIn:start?key=demo`, { mfaPendingCredential: s1.body.mfaPendingCredential, mfaEnrollmentId: enrolment.mfaEnrollmentId, phoneSignInInfo: {} });
  ok(ss.status === 200 && ss.body.phoneResponseInfo, 'mfaSignIn:start failed: ' + JSON.stringify(ss.body).slice(0, 200));
  const code = await emulatorCode(PHONE);
  const sf = await rest(`${BASE_V2}/accounts/mfaSignIn:finalize?key=demo`, { mfaPendingCredential: s1.body.mfaPendingCredential, phoneVerificationInfo: { sessionInfo: ss.body.phoneResponseInfo.sessionInfo, code } });
  ok(sf.status === 200 && sf.body.idToken, 'mfaSignIn:finalize failed: ' + JSON.stringify(sf.body).slice(0, 200));
  idWithMfa = sf.body.idToken;
  const v = await admin.auth().verifyIdToken(idWithMfa);
  ok(v.firebase && v.firebase.sign_in_second_factor, 'second factor claim missing in verified token');
});

// 5. Protected callable: adminUserRole (superAdmin + MFA). Verified token is passed the way onCall passes auth.token.
async function callWithVerifiedToken(idToken) {
  const decoded = await admin.auth().verifyIdToken(idToken);
  try {
    const out = await fns.adminUserRole.run({ data: { uid }, auth: { uid: decoded.uid, token: decoded }, rawRequest: { headers: {} }, acceptsStreaming: false });
    return { ok: true, data: out };
  } catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
await test('protected callable REFUSES superAdmin token without second factor', async () => {
  const r = await callWithVerifiedToken(idNoMfa);
  ok(!r.ok && r.code === 'failed-precondition', 'expected failed-precondition, got ' + JSON.stringify(r));
});
await test('protected callable ACCEPTS superAdmin token with second factor', async () => {
  const r = await callWithVerifiedToken(idWithMfa);
  ok(r.ok, 'expected success, got ' + JSON.stringify(r));
});
await test('MFA refusal is audited: admin_audit_log denied row + security_events ADMIN_PERMISSION_DENIED', async () => {
  const a = await db.collection('admin_audit_log').where('actorUid', '==', uid).where('result', '==', 'denied').get();
  ok(a.size >= 1, 'no denied admin_audit_log row for the MFA refusal');
  const sec = await db.collection('security_events').where('kind', '==', 'ADMIN_PERMISSION_DENIED').get();
  ok(sec.docs.some(d => d.data().details && d.data().details.uid === uid && d.data().details.permission === 'mfa'), 'no security_events row with permission=mfa for this uid');
});
await test('successful MFA call wrote no denied row after the refusal (ordering check)', async () => {
  const a = await db.collection('admin_audit_log').where('actorUid', '==', uid).where('result', '==', 'denied').get();
  ok(a.size === 1, 'expected exactly one denied row (from the no-MFA attempt), got ' + a.size);
});

console.log(`MFA REAL-TOKEN GATE (emulator): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
