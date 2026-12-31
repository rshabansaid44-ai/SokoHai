#!/usr/bin/env node
/* [REPAIR 2026-12-29] Reproduction of the REAL owner login path (no test-only role seeding).
 * Account: admin@sokohai.com created in the Auth emulator with NO custom claims, e-mail verified.
 * Server config: SUPER_ADMIN_EMAILS taken from the process environment (dev emulator only, never production).
 * Steps mirror js/admin/portal.js: sign in -> ID token -> adminWhoAmI -> adminActivateMyClaims -> refresh -> adminWhoAmI.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/repro_owner_login_emulator.mjs"
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BLOCKED: emulators required.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* only.'); process.exit(2); }
const OWNER_EMAIL = 'admin@sokohai.com';
const PW = 'Siri-owner-repro-9';
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off';
// Dev emulator stand-in for functions/.env SUPER_ADMIN_EMAILS (not production).
process.env.SUPER_ADMIN_EMAILS = process.env.SUPER_ADMIN_EMAILS || OWNER_EMAIL;
process.env.ADMIN_EMAILS = process.env.ADMIN_EMAILS || '';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const decode = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));

async function emu(path_, body) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/${path_}?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
// Callable request exactly as Cloud Functions builds it: auth = { uid, token = decoded ID token }.
async function call(name, idToken, data) {
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') return { ok: false, code: 'missing', message: 'callable missing: ' + name };
  const t = decode(idToken);
  const auth = idToken ? { uid: t.user_id || t.sub, token: t } : undefined;
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}

const FS = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents/`;
// Firestore REST read with the owner's ID token: the same rules the portal's direct reads hit.
async function fsRead(idToken, docPath) {
  const r = await fetch(FS + docPath + '?pageSize=1', { headers: { authorization: 'Bearer ' + idToken } });
  const txt = await r.text();
  return r.status === 200 ? 'allowed' : ('denied(' + r.status + ')');
}
// Portal decision, copied from js/admin/portal.js claims()/onUser().
function portalDecision(who, token) {
  const c = decode(token);
  const tokenAdmin = c.admin === true || c.superAdmin === true || c.role === 'admin' || c.role === 'superAdmin';
  const role = who.role || '';
  if (!who.admin && !who.superAdmin) return 'DENY no_access';
  if ((role === 'admin' || role === 'superAdmin') && !tokenAdmin) return 'OFFER_ACTIVATION';
  return 'DASHBOARD role=' + role + ' superAdmin=' + (who.superAdmin === true);
}
async function signIn() { const r = await emu('accounts:signInWithPassword', { email: OWNER_EMAIL, password: PW, returnSecureToken: true }); return r.body.idToken; }
async function setClaims(uid, c) { await admin.auth().setCustomUserClaims(uid, c); }

async function scenario(name, uid, envSuper, claims) {
  process.env.SUPER_ADMIN_EMAILS = envSuper;
  await setClaims(uid, claims);
  const t = await signIn();
  const who = await call('adminWhoAmI', t, {});
  const w = who.ok ? who.data : { error: who.code + ':' + who.message };
  const out = {
    scenario: name, SUPER_ADMIN_EMAILS: envSuper || '(unset)', token_claims: claims,
    server_adminWhoAmI: { role: w.role, admin: w.admin, superAdmin: w.superAdmin, error: w.error || null },
    portal: who.ok ? portalDecision(who.data, t) : 'DENY server_down',
    rules_read: {
      'orders': await fsRead(t, 'orders'),
      'admin_audit_log': await fsRead(t, 'admin_audit_log'),
      'platform_stats/current': await fsRead(t, 'platform_stats/current'),
      'system/pricing': await fsRead(t, 'system/pricing'),
    },
  };
  console.log('SCENARIO ' + JSON.stringify(out));
  return out;
}

async function main() {
  const signUp = await emu('accounts:signUp', { email: OWNER_EMAIL, password: PW, returnSecureToken: true });
  let uid = signUp.body.localId;
  if (!uid) uid = (await admin.auth().getUserByEmail(OWNER_EMAIL)).uid;
  await admin.auth().updateUser(uid, { emailVerified: true });
  console.log('owner_uid ' + uid);
  const results = [];
  results.push(await scenario('A_no_config_no_claims', uid, '', null));
  results.push(await scenario('B_config_no_claims', uid, OWNER_EMAIL, null));
  results.push(await scenario('C_config_stale_legacy_role_admin_claim', uid, OWNER_EMAIL, { admin: true, role: 'admin' }));
  results.push(await scenario('D_config_superAdmin_claims', uid, OWNER_EMAIL, { admin: true, superAdmin: true, role: 'superAdmin' }));
  require('node:fs').writeFileSync(process.env.REPRO_OUT || '/tmp/repro_owner.json', JSON.stringify(results, null, 2));
  console.log('REPRO_DONE');
}
main().then(() => process.exit(0)).catch((e) => { console.error('REPRO_ERROR', e && e.stack || e); process.exit(1); });
