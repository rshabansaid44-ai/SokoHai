#!/usr/bin/env node
/* [ADMIN-CONSOLE 2026-12-29] Firestore rules for server-only admin collections, tested with REAL emulator ID tokens
 * over the Firestore REST API. Rules are NOT loosened: every client read/write must be denied, even for superAdmin.
 * Admin-SDK access (callables) is covered by test_admin_console_emulator.mjs. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FS = process.env.FIRESTORE_EMULATOR_HOST, AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!FS || !AUTH) { console.error('BLOCKED: emulator required'); process.exit(2); }
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* only'); process.exit(2); }
const V1 = `http://${AUTH}/identitytoolkit.googleapis.com/v1`;
const DOCS = `http://${FS}/v1/projects/${PROJECT}/databases/(default)/documents`;
const T = Date.now().toString(36);
async function signUp(tag, claims) {
  const email = `rules-${tag}-${T}@example.test`;
  const r = await (await fetch(`${V1}/accounts:signUp?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Rules-' + T + '-pw1', returnSecureToken: true }) })).json();
  if (claims) {
    const admin = require_admin();
    await admin.auth().setCustomUserClaims(r.localId, claims);
    const r2 = await (await fetch(`${V1}/accounts:signInWithPassword?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Rules-' + T + '-pw1', returnSecureToken: true }) })).json();
    return r2.idToken;
  }
  return r.idToken;
}
let adminSdk;
function require_admin() {
  if (!adminSdk) { const { createRequire } = globalThis.__cr; const req = createRequire(path.join(ROOT, 'functions', 'index.js')); adminSdk = req('firebase-admin'); if (!adminSdk.apps.length) adminSdk.initializeApp({ projectId: PROJECT }); }
  return adminSdk;
}
globalThis.__cr = await import('node:module');
const COLS = ['coupons/CODE' + T, 'seller_violations/v' + T, 'payment_reviews/p' + T];
// platform_stats/current: pre-existing rule (superAdmin read, writes denied) is kept unchanged; see report
const STATS = 'platform_stats/current';
async function req(method, url, token, body) {
  const h = { 'content-type': 'application/json' }; if (token) h.authorization = 'Bearer ' + token;
  const r = await fetch(url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return r.status;
}
let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name); } };
const tokens = { anon: null, user: await signUp('user'), mod: await signUp('mod', { admin: true, role: 'moderationAdmin' }), fin: await signUp('fin', { admin: true, role: 'financeAdmin' }), superA: await signUp('super', { admin: true, superAdmin: true, role: 'superAdmin' }) };
// seed one doc per collection via Admin SDK (bypasses rules, like production callables)
const db = require_admin().firestore();
await db.doc('platform_stats/current').set({ seeded: true, updatedAt: new Date().toISOString() }, { merge: true });
for (const c of COLS) await db.doc(c).set({ seeded: true, sellerUid: 'x', status: 'pending', active: true, createdAt: new Date().toISOString() }, { merge: true });
console.log('ADMIN CONSOLE RULES (emulator, real tokens)');
for (const c of COLS) {
  for (const who of Object.keys(tokens)) {
    const url = `${DOCS}/${c}`;
    const rd = await req('GET', url, tokens[who]);
    check(`read ${c} as ${who} denied (got ${rd})`, rd === 403 || rd === 401);
    const wr = await req('PATCH', url + '?updateMask.fieldPaths=hacked', tokens[who], { fields: { hacked: { booleanValue: true } } });
    check(`write ${c} as ${who} denied (got ${wr})`, wr === 403 || wr === 401);
    const cr = await req('POST', `${DOCS}/${c.split('/')[0]}?documentId=new${who}${T}`, tokens[who], { fields: { x: { stringValue: 'y' } } });
    check(`create in ${c.split('/')[0]} as ${who} denied (got ${cr})`, cr === 403 || cr === 401);
  }
}
for (const who of Object.keys(tokens)) {
  // isAdmin() excludes scoped admins: only superAdmin may read platform_stats directly; scoped staff and users are denied
  const want = who === 'superA' ? [200] : (who === 'anon' ? [401, 403] : [403]);
  const rd = await req('GET', `${DOCS}/${STATS}`, tokens[who]);
  check(`read ${STATS} as ${who} is ${want.join('|')} (got ${rd})`, want.includes(rd));
  const wr = await req('PATCH', `${DOCS}/${STATS}?updateMask.fieldPaths=hacked`, tokens[who], { fields: { hacked: { booleanValue: true } } });
  check(`write ${STATS} as ${who} denied (got ${wr})`, wr === 403 || wr === 401);
}
const un = await req('GET', `${DOCS}/coupons/CODE${T}`, null);
check(`anon read coupons denied (got ${un})`, un === 403 || un === 401);
// unchanged collections keep their existing behaviour: a regular user still cannot read an admin audit log
check('admin_audit_log read as user denied', (await req('GET', `${DOCS}/admin_audit_log`, tokens.user)) === 403);
// [PRICING 2026-12-29] system/pricing is server-only for writes: even superAdmin/financeAdmin cannot write it from a client
for (const who of ['superA', 'fin', 'mod', 'user', 'anon']) {
  const wr = await req('PATCH', `${DOCS}/system/pricing?updateMask.fieldPaths=plans`, tokens[who], { fields: { plans: { mapValue: { fields: {} } } } });
  check(`write system/pricing as ${who} denied (got ${wr})`, wr === 403 || wr === 401);
}
const pr = await req('GET', `${DOCS}/system/pricing`, tokens.user);
check(`read system/pricing as signed-in user allowed or missing (got ${pr})`, pr === 200 || pr === 404);
console.log(`ADMIN CONSOLE RULES (emulator, real tokens): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
