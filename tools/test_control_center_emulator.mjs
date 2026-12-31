#!/usr/bin/env node
/* [CONTROL-PLANE 2026-12-29] Global Control Center — emulator test of the SERVER authority.
 * Calls the real exported callables and the global gate (fn.run) with token claims shaped like verified tokens.
 * Checks: Super Admin only + MFA + reason + typed confirmation; module switches with recovery; maintenance and
 * lockdown refusals for every role; no data or audit deletion; Super Admin role guards; ADMIN_EMAILS never super.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_control_center_emulator.mjs" */
import './lib/synthetic_auth.mjs'; // [SECURITY HARDENING PHASE 1] test harness: synthetic-uid Auth lookups
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BLOCKED: emulators required.'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* only.'); process.exit(2); }
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off'; process.env.SUPER_ADMIN_EMAILS = ''; process.env.ADMIN_EMAILS = '';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();
const cp = require(path.join(ROOT, 'functions', 'control-plane.js'));
const authz = require(path.join(ROOT, 'functions', 'authz.js'));

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message)); }
}
const ok = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, m) => { if (a !== b) throw new Error((m || '') + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); };
const T = Date.now().toString(36);
const MFA = { firebase: { sign_in_second_factor: 'phone' } };
const who = {
  superAdmin: { uid: 'sa-' + T, token: { uid: 'sa-' + T, email: 'owner@' + T + '.test', email_verified: true, superAdmin: true, ...MFA } },
  superNoMfa: { uid: 'sanm-' + T, token: { uid: 'sanm-' + T, superAdmin: true } },
  finance: { uid: 'fin-' + T, token: { uid: 'fin-' + T, role: 'financeAdmin', ...MFA } },
  market: { uid: 'mkt-' + T, token: { uid: 'mkt-' + T, role: 'marketplaceAdmin', ...MFA } },
  user: { uid: 'usr-' + T, token: { uid: 'usr-' + T } }
};
async function call(name, w, data) {
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') throw new Error('callable missing: ' + name);
  const auth = w ? { uid: w.uid, token: w.token } : undefined;
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
const expectCode = (r, code, m) => ok(!r.ok && r.code === code, (m || '') + ' expected ' + code + ' got ' + JSON.stringify(r).slice(0, 220));
const expectOk = (r, m) => ok(r.ok, (m || '') + ' expected success got ' + JSON.stringify(r).slice(0, 260));
const REASON = 'Majaribio ya Control Center ' + T + ' sababu ya kutosha';
const sw = (module, action, extra) => Object.assign({ module, action, reason: REASON, confirm: module }, extra || {});
const ov = (overlay, active, extra) => Object.assign({ overlay, active, reason: REASON, confirm: overlay.toUpperCase() + (active ? ' ON' : ' OFF') }, extra || {});
const launchSet = (flags) => db.doc('system/launch').set(Object.assign({}, flags), { merge: true });
const launch = async () => (await db.doc('system/launch').get()).data() || {};
const controls = async () => (await db.doc(cp.CONTROLS_DOC).get()).data() || {};
async function resetAll() {
  await db.doc(cp.CONTROLS_DOC).delete().catch(() => {});
  cp.resetCache();
}

async function main() {
  await resetAll();
  console.log('== authority (who may act) ==');
  await test('ccOverview: anonymous and ordinary user refused', async () => {
    expectCode(await call('ccOverview', null, {}), 'unauthenticated');
    expectCode(await call('ccOverview', who.user, {}), 'permission-denied');
  });
  // [CONTROL CENTER 2026-12-29] partial state: mixed flags -> PARTIAL, a missing flag -> UNKNOWN (never a false ON)
  await test('ccOverview: mixed flags of one module show PARTIAL; a missing flag shows UNKNOWN; all on shows ON', async () => {
    const st = async (id) => ((await call('ccOverview', who.superAdmin, {})).data.modules.find(m => m.id === id) || {}).state;
    await launchSet({ wallet: true, escrow: false, checkout: false });
    eq(await st('financialSokoPay'), 'partial', 'mixed flags');
    await launchSet({ wallet: true, escrow: true, checkout: true });
    eq(await st('financialSokoPay'), 'on', 'all on');
    await db.doc('system/launch').update({ escrow: admin.firestore.FieldValue.delete() });
    eq(await st('financialSokoPay'), 'unknown', 'missing flag is unknown, not on');
    await launchSet({ wallet: true, escrow: true, checkout: true });
  });
  await test('ccOverview: finance admin refused (Super Admin only)', async () => {
    expectCode(await call('ccOverview', who.finance, {}), 'permission-denied');
  });
  await test('ccOverview: Super Admin WITHOUT MFA refused (failed-precondition)', async () => {
    expectCode(await call('ccOverview', who.superNoMfa, {}), 'failed-precondition');
  });
  await test('ccOverview: Super Admin with MFA sees 14 modules with state, health and dependency', async () => {
    const r = await call('ccOverview', who.superAdmin, {});
    expectOk(r);
    ok(r.data.modules.length === 14, 'modules ' + r.data.modules.length);
    ok(r.data.modules.map(m => m.no).join(',') === '1,2,3,4,5,6,7,8,9,10,11,12,13,14', 'numbering');
    ok(r.data.modules.every(m => m.health === 'ok' || m.health === 'error'), 'health on every module');
    ok(r.data.modules.filter(m => m.kind !== 'switch' && m.kind !== 'overlay').every(m => !!m.dependency), 'non-switch modules state their dependency');
    ok(r.data.modules.find(m => m.id === 'securityAudit').kind === 'read-only', 'audit is read-only by design');
  });
  await test('ccModuleSet: finance admin refused (permission-denied)', async () => {
    expectCode(await call('ccModuleSet', who.finance, sw('coupons', 'suspend')), 'permission-denied');
  });
  await test('ccModuleSet: short reason refused (invalid-argument)', async () => {
    expectCode(await call('ccModuleSet', who.superAdmin, sw('coupons', 'suspend', { reason: 'x' })), 'invalid-argument');
  });
  await test('ccModuleSet: missing/wrong typed confirmation refused (invalid-argument)', async () => {
    expectCode(await call('ccModuleSet', who.superAdmin, sw('coupons', 'suspend', { confirm: 'coupon' })), 'invalid-argument');
  });
  await test('ccModuleSet: non-switch module refused with the dependency (failed-precondition)', async () => {
    const r = await call('ccModuleSet', who.superAdmin, sw('globalUsers', 'suspend'));
    expectCode(r, 'failed-precondition');
    ok(/Per-account|platform-wide/.test(r.message), 'dependency explained: ' + r.message);
  });
  await test('ccOverlaySet: market admin refused; wrong confirm refused', async () => {
    expectCode(await call('ccOverlaySet', who.market, ov('maintenance', true)), 'permission-denied');
    expectCode(await call('ccOverlaySet', who.superAdmin, ov('maintenance', true, { confirm: 'MAINTENANCE' })), 'invalid-argument');
  });
  await test('ADMIN_EMAILS never grants Super Admin, even when SUPER_ADMIN_EMAILS is empty', async () => {
    const prev = process.env.ADMIN_EMAILS; process.env.ADMIN_EMAILS = 'staff-' + T + '@sokohai.test'; process.env.SUPER_ADMIN_EMAILS = '';
    const t = { uid: 'x', email: 'staff-' + T + '@sokohai.test', email_verified: true };
    const role = authz.roleOf({ auth: { uid: 'x', token: t } }), sup = authz.isSuperAdmin({ auth: { uid: 'x', token: t } });
    process.env.ADMIN_EMAILS = prev;
    ok(role === 'admin' && sup === false, 'role=' + role + ' super=' + sup);
  });

  console.log('== role guards (adminSetRole) ==');
  const targetUid = 'tgt-' + T, secondUid = 'sec-' + T;
  await admin.auth().createUser({ uid: targetUid, email: 'tgt-' + T + '@example.test', emailVerified: true, password: 'Pw-' + T + '-123456' });
  await admin.auth().createUser({ uid: secondUid, email: 'sec-' + T + '@example.test', emailVerified: true, password: 'Pw-' + T + '-123456' });
  await test('adminSetRole: Super Admin cannot change own role', async () => {
    expectCode(await call('adminSetRole', who.superAdmin, { uid: who.superAdmin.uid, role: 'financeAdmin', reason: REASON, confirm: who.superAdmin.uid }), 'failed-precondition');
  });
  await test('adminSetRole: missing typed UID confirmation refused (invalid-argument)', async () => {
    expectCode(await call('adminSetRole', who.superAdmin, { uid: targetUid, role: 'financeAdmin', reason: REASON }), 'invalid-argument');
    expectCode(await call('adminSetRole', who.superAdmin, { uid: targetUid, role: 'financeAdmin', reason: REASON, confirm: 'nobody' }), 'invalid-argument');
  });
  await test('self-promotion: finance admin cannot make THEMSELVES Super Admin (refused, no claim written)', async () => {
    expectCode(await call('adminSetRole', who.finance, { uid: who.finance.uid, role: 'superAdmin', reason: REASON, confirm: who.finance.uid }), 'permission-denied');
    expectCode(await call('adminSetRole', who.finance, { uid: who.finance.uid, role: 'financeAdmin', reason: REASON, confirm: who.finance.uid }), 'permission-denied');
    const u = await admin.auth().getUser(who.finance.uid).catch(() => null);
    ok(!u || !u.customClaims || u.customClaims.role !== 'superAdmin', 'no superAdmin claim was written for the self-promotion attempt');
  });
  await test('finance admin cannot grant superAdmin to ANOTHER user (permission-denied)', async () => {
    expectCode(await call('adminSetRole', who.finance, { uid: targetUid, role: 'superAdmin', reason: REASON, confirm: targetUid }), 'permission-denied');
  });
  await test('adminSetRole: finance admin cannot grant Super Admin (permission-denied)', async () => {
    expectCode(await call('adminSetRole', who.finance, { uid: targetUid, role: 'superAdmin', reason: REASON, confirm: targetUid }), 'permission-denied');
  });
  await test('adminSetRole: Super Admin grants financeAdmin with confirmation; before/after in audit', async () => {
    expectOk(await call('adminSetRole', who.superAdmin, { uid: targetUid, role: 'financeAdmin', reason: REASON, confirm: targetUid }));
    const u = await admin.auth().getUser(targetUid);
    ok(u.customClaims && u.customClaims.role === 'financeAdmin', 'claim set');
    const rows = (await db.collection('admin_audit_log').where('action', '==', 'ROLE_SET').get()).docs.map(d => d.data()).filter(a => a.target && a.target.uid === targetUid);
    ok(rows.some(a => a.details && a.details.before === null && a.details.after === 'financeAdmin'), 'before/after recorded');
  });
  await test('adminSetRole: Super Admin revokes role (role none) with confirmation', async () => {
    expectOk(await call('adminSetRole', who.superAdmin, { uid: targetUid, role: 'none', reason: REASON, confirm: targetUid }));
    ok(!(await admin.auth().getUser(targetUid)).customClaims || !(await admin.auth().getUser(targetUid)).customClaims.role, 'role removed');
  });
  await test('adminSetRole: last Super Admin cannot be removed; a second one can', async () => {
    // make exactly one Super Admin in Auth (other test accounts may hold the claim from earlier suites)
    let pageToken;
    do {
      const r = await admin.auth().listUsers(1000, pageToken);
      for (const u of r.users) if (u.customClaims && (u.customClaims.superAdmin || u.customClaims.role === 'superAdmin') && u.uid !== secondUid) await admin.auth().setCustomUserClaims(u.uid, Object.assign({}, u.customClaims, { superAdmin: null, role: null, admin: null }));
      pageToken = r.pageToken;
    } while (pageToken);
    await admin.auth().setCustomUserClaims(secondUid, { superAdmin: true, role: 'superAdmin', admin: true });
    const r1 = await call('adminSetRole', who.superAdmin, { uid: secondUid, role: 'financeAdmin', reason: REASON, confirm: secondUid });
    expectCode(r1, 'failed-precondition', 'last super admin');
    ok(/mwisho/.test(r1.message), 'message says last super admin');
    await admin.auth().setCustomUserClaims(targetUid, { superAdmin: true, role: 'superAdmin', admin: true });
    expectOk(await call('adminSetRole', who.superAdmin, { uid: secondUid, role: 'financeAdmin', reason: REASON, confirm: secondUid }), 'second super admin removed while another remains');
  });

  console.log('== module switches (launch-backed) ==');
  await test('suspend delivery: flag off, deliveryAccept refused for users, overview shows suspended', async () => {
    await launchSet({ delivery: true });
    expectOk(await call('ccModuleSet', who.superAdmin, sw('delivery', 'suspend')));
    ok((await launch()).delivery === false, 'flag off');
    expectCode(await call('deliveryAccept', who.user, { rideId: 'nope-' + T }), 'failed-precondition', 'FEATURE_DISABLED');
    const o = (await call('ccOverview', who.superAdmin, {})).data.modules.find(m => m.id === 'delivery');
    ok(o.state === 'off' || o.state === 'suspended', 'state ' + o.state);
    ok(o.canRecover === true, 'recoverable');
  });
  await test('resume delivery: previous flag value restored exactly', async () => {
    expectOk(await call('ccModuleSet', who.superAdmin, sw('delivery', 'resume')));
    ok((await launch()).delivery === true, 'restored to true');
  });
  await test('suspend financialSokoPay restores mixed previous flags on resume', async () => {
    await launchSet({ wallet: true, escrow: false, checkout: true });
    expectOk(await call('ccModuleSet', who.superAdmin, sw('financialSokoPay', 'suspend')));
    let L = await launch();
    ok(L.wallet === false && L.escrow === false && L.checkout === false, 'all off');
    const o = (await call('ccOverview', who.superAdmin, {})).data.modules.find(m => m.id === 'financialSokoPay');
    ok(o.state === 'suspended', 'state suspended, got ' + o.state);
    expectOk(await call('ccModuleSet', who.superAdmin, sw('financialSokoPay', 'resume')));
    L = await launch();
    ok(L.wallet === true && L.escrow === false && L.checkout === true, 'exact restore ' + JSON.stringify(L));
  });
  await test('disable twice keeps the ORIGINAL snapshot (no loss of previous state)', async () => {
    await launchSet({ wallet: true, escrow: true, checkout: true });
    expectOk(await call('ccModuleSet', who.superAdmin, sw('financialSokoPay', 'disable')));
    expectOk(await call('ccModuleSet', who.superAdmin, sw('financialSokoPay', 'disable')));
    expectOk(await call('ccModuleSet', who.superAdmin, sw('financialSokoPay', 'resume')));
    const L = await launch();
    ok(L.wallet === true && L.escrow === true && L.checkout === true, 'original restored ' + JSON.stringify(L));
  });

  console.log('== module switch (gated callable) ==');
  await test('coupons module: user preview refused when suspended; staff and Super Admin still work', async () => {
    expectOk(await call('couponPreview', who.user, { code: 'NOPE' + T, subtotalTSh: 1000 }), 'before suspend');
    expectOk(await call('ccModuleSet', who.superAdmin, sw('coupons', 'suspend')));
    expectCode(await call('couponPreview', who.user, { code: 'NOPE' + T, subtotalTSh: 1000 }), 'failed-precondition', 'user');
    expectOk(await call('couponPreview', who.finance, { code: 'NOPE' + T, subtotalTSh: 1000 }), 'staff');
    expectOk(await call('couponPreview', who.superAdmin, { code: 'NOPE' + T, subtotalTSh: 1000 }), 'super');
  });
  await test('coupons module: resume restores user access', async () => {
    expectOk(await call('ccModuleSet', who.superAdmin, sw('coupons', 'resume')));
    expectOk(await call('couponPreview', who.user, { code: 'NOPE' + T, subtotalTSh: 1000 }));
  });

  console.log('== maintenance (overlay) ==');
  let seededCoupon = 'KEEP' + T;
  await db.doc('coupons/' + seededCoupon).set({ code: seededCoupon, active: true, type: 'percent', value: 5, createdAt: new Date().toISOString() });
  const auditBefore = (await db.collection('admin_audit_log').get()).size;
  await test('maintenance ON: ordinary user refused on normal callables; public reads and identity still work', async () => {
    expectOk(await call('ccOverlaySet', who.superAdmin, ov('maintenance', true, { message: 'Matengenezo ya mfumo' })));
    expectCode(await call('couponPreview', who.user, { code: 'X', subtotalTSh: 1000 }), 'failed-precondition', 'user blocked');
    expectOk(await call('pricingPublicConfig', who.user, {}), 'public plans still readable');
    expectOk(await call('adminWhoAmI', who.user, {}), 'identity');
  });
  await test('maintenance ON: staff keep working; Super Admin keeps working', async () => {
    expectOk(await call('couponPreview', who.finance, { code: 'X', subtotalTSh: 1000 }), 'staff');
    expectOk(await call('couponPreview', who.superAdmin, { code: 'X', subtotalTSh: 1000 }), 'super');
  });
  await test('maintenance OFF: users restored; overlay record kept with who/when (no deletion)', async () => {
    expectOk(await call('ccOverlaySet', who.superAdmin, ov('maintenance', false)));
    expectOk(await call('couponPreview', who.user, { code: 'X', subtotalTSh: 1000 }), 'restored');
    const c = await controls();
    ok(c.maintenance && c.maintenance.active === false && c.maintenance.by === who.superAdmin.uid, 'record of release');
  });

  console.log('== lockdown (emergency) ==');
  await test('lockdown ON: staff and users refused; Super Admin still works; identity still answers', async () => {
    const r = await call('ccOverlaySet', who.superAdmin, ov('lockdown', true));
    expectOk(r);
    expectCode(await call('adminFinanceOverview', who.finance, {}), 'failed-precondition', 'staff');
    expectCode(await call('couponPreview', who.user, { code: 'X', subtotalTSh: 1000 }), 'failed-precondition', 'user');
    expectOk(await call('adminWhoAmI', who.finance, {}), 'identity for staff');
    expectOk(await call('adminFinanceOverview', who.superAdmin, {}), 'super admin still operates');
  });
  await test('lockdown ON: snapshot of module states recorded for recovery', async () => {
    const c = await controls();
    ok(c.lockdown && c.lockdown.active === true && c.lockdown.snapshot && c.lockdown.snapshot.modules, 'snapshot present');
    const plan = await call('ccRecoveryPlan', who.superAdmin, {});
    expectOk(plan); ok(plan.data.lockdown.active === true && plan.data.modules.length === 5, 'recovery plan lists the 5 switch modules');
  });
  await test('lockdown OFF (recovery): staff and users restored; snapshot kept as record', async () => {
    expectOk(await call('ccOverlaySet', who.superAdmin, ov('lockdown', false)));
    expectOk(await call('adminFinanceOverview', who.finance, {}), 'staff restored');
    expectOk(await call('couponPreview', who.user, { code: 'X', subtotalTSh: 1000 }), 'user restored');
    const c = await controls();
    ok(c.lockdown.active === false && c.lockdown.releasedBy === who.superAdmin.uid && !!c.lockdown.snapshot, 'release recorded, snapshot kept');
  });
  await test('emergency controls delete NO data and NO audit history', async () => {
    const s = await db.doc('coupons/' + seededCoupon).get();
    ok(s.exists && s.data().value === 5, 'coupon still exists unchanged');
    const auditAfter = (await db.collection('admin_audit_log').get()).size;
    ok(auditAfter > auditBefore, 'audit grew (' + auditBefore + ' -> ' + auditAfter + ')');
    const cc = await db.collection('admin_audit_log').where('action', '==', 'CC_OVERLAY_SET').get();
    ok(cc.size >= 4, 'overlay changes recorded: ' + cc.size);
    const withReason = cc.docs.filter(d => d.data().details && d.data().details.reason).length;
    ok(withReason === cc.size, 'every overlay change has a reason');
  });
  await test('control actions are audited with reason and before/after', async () => {
    const mods = await db.collection('admin_audit_log').where('action', '==', 'CC_MODULE_SET').get();
    ok(mods.size >= 6, 'module actions audited: ' + mods.size);
    const bad = mods.docs.map(d => d.data()).filter(a => a.result === 'success' && !(a.details && a.details.before && a.details.after));
    ok(mods.docs.some(d => d.data().result === 'denied'), 'denied attempts are audited too');
    ok(bad.length === 0, 'before/after on every module action; missing in ' + bad.length + ': ' + JSON.stringify(bad[0] || {}).slice(0, 400));
  });
  await test('ccOverview: summary and recent control actions are returned', async () => {
    const o = await call('ccOverview', who.superAdmin, {});
    expectOk(o);
    ok(o.data.recentControlActions.length > 0, 'recent actions present');
    ok(typeof o.data.summary.total === 'number', 'summary');
  });

  await resetAll();
  console.log(`\nRESULT control center: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
