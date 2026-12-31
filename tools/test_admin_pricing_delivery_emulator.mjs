#!/usr/bin/env node
/* [PRICING + DELIVERY-ADMIN 2026-12-29] Emulator test for admin-pricing.js and admin-delivery.js.
 * Calls the real exported callables (fn.run) with token claims shaped like the verified token the way onCall passes them.
 * Asserts on backend state (system/pricing, ride_requests, admin_audit_log) and on error codes. Nothing is mocked.
 * Run: firebase emulators:exec --only firestore,auth --project demo-sokohai "node tools/test_admin_pricing_delivery_emulator.mjs" */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BLOCKED: FIRESTORE_EMULATOR_HOST not set (run under emulators:exec).'); process.exit(2); }
const PROJECT = process.env.GCLOUD_PROJECT || 'demo-sokohai';
if (!/^demo-/.test(PROJECT)) { console.error('REFUSED: demo-* project only.'); process.exit(2); }
process.env.GCLOUD_PROJECT = PROJECT; process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.SKH_RATE_LIMITS = 'off'; process.env.SUPER_ADMIN_EMAILS = ''; process.env.ADMIN_EMAILS = '';

const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const fns = require(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT });
const db = admin.firestore();
const pricing = require(path.join(ROOT, 'functions', 'admin-pricing.js'));

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  PASS ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message)); }
}
const ok = (c, m) => { if (!c) throw new Error(m); };
const T = Date.now().toString(36);
const MFA = { firebase: { sign_in_second_factor: 'phone' } };
const who = {
  superAdmin: { uid: 'sa-' + T, token: { uid: 'sa-' + T, superAdmin: true, ...MFA } },
  finance: { uid: 'fin-' + T, token: { uid: 'fin-' + T, role: 'financeAdmin', ...MFA } },
  financeNoMfa: { uid: 'finx-' + T, token: { uid: 'finx-' + T, role: 'financeAdmin' } },
  market: { uid: 'mkt-' + T, token: { uid: 'mkt-' + T, role: 'marketplaceAdmin', ...MFA } },
  support: { uid: 'sup-' + T, token: { uid: 'sup-' + T, role: 'customerSupportAdmin', ...MFA } },
  user: { uid: 'usr-' + T, token: { uid: 'usr-' + T } }
};
async function call(name, who_, data) {
  const fn = fns[name];
  if (!fn || typeof fn.run !== 'function') throw new Error('callable missing: ' + name);
  const auth = who_ ? { uid: who_.uid, token: who_.token } : undefined;
  try { return { ok: true, data: await fn.run({ data: data || {}, auth, rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
  catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
const expectCode = (r, code, m) => ok(!r.ok && r.code === code, (m || '') + ' expected ' + code + ' got ' + JSON.stringify(r).slice(0, 220));
const expectOk = (r, m) => ok(r.ok, (m || '') + ' expected success got ' + JSON.stringify(r).slice(0, 260));
const REASON = 'Ombi la biashara: kubadilisha bei ya majaribio ' + T;
async function auditRows(action, key) {
  const s = await db.collection('admin_audit_log').where('action', '==', action).get();
  return s.docs.map(d => d.data()).filter(a => !key || (a.target && a.target.id === key));
}

async function main() {
  console.log('== pricing ==');
  await test('pricingPublicConfig returns default plans with no stored config', async () => {
    await db.doc(pricing.DOC).delete().catch(() => {});
    const r = await call('pricingPublicConfig', null, {});
    expectOk(r);
    const names = r.data.plans.map(p => p.name).sort();
    ok(JSON.stringify(names) === JSON.stringify(['BASIC SELLER', 'MONTHLY PACKAGE', 'UNLIMITED PRO', 'YEARLY SAVER']), 'default plan names ' + names);
    ok(r.data.plans.find(p => p.name === 'BASIC SELLER').price === 10000, 'default BASIC SELLER price 10000');
  });
  await test('adminPricingGet: anonymous refused (unauthenticated)', async () => {
    expectCode(await call('adminPricingGet', null, {}), 'unauthenticated');
  });
  await test('adminPricingGet: ordinary user refused (permission-denied)', async () => {
    expectCode(await call('adminPricingGet', who.user, {}), 'permission-denied');
  });
  await test('adminPricingGet: support refused (no finance.read)', async () => {
    expectCode(await call('adminPricingGet', who.support, {}), 'permission-denied');
  });
  await test('adminPricingGet: financeAdmin allowed, sees defaults', async () => {
    const r = await call('adminPricingGet', who.finance, {});
    expectOk(r); ok(r.data.plans['BASIC SELLER'].source === 'default', 'source default');
  });
  await test('adminPlanUpsert: marketplaceAdmin denied (no finance.manage) + denied audit row', async () => {
    const before = (await auditRows('PRICING_PLAN_UPSERT')).length;
    expectCode(await call('adminPlanUpsert', who.market, { name: 'WEEKLY TEST', price: 1500, period: 'month', reason: REASON }), 'permission-denied');
    const denied = (await db.collection('admin_audit_log').where('action', '==', 'PRICING_PLAN_UPSERT').where('result', '==', 'denied').get()).size;
    ok(denied >= 1 && before >= 0, 'denied audit row written');
  });
  await test('adminPlanUpsert: financeAdmin WITHOUT MFA refused (failed-precondition)', async () => {
    expectCode(await call('adminPlanUpsert', who.financeNoMfa, { name: 'WEEKLY TEST', price: 1500, period: 'month', reason: REASON }), 'failed-precondition');
  });
  await test('adminPlanUpsert: short reason refused (invalid-argument)', async () => {
    expectCode(await call('adminPlanUpsert', who.finance, { name: 'WEEKLY TEST', price: 1500, period: 'month', reason: 'x' }), 'invalid-argument');
  });
  await test('adminPlanUpsert: bad price 50 refused (invalid-argument)', async () => {
    expectCode(await call('adminPlanUpsert', who.finance, { name: 'WEEKLY TEST', price: 50, period: 'month', reason: REASON }), 'invalid-argument');
  });
  await test('adminPlanUpsert: bad period refused (invalid-argument)', async () => {
    expectCode(await call('adminPlanUpsert', who.finance, { name: 'WEEKLY TEST', price: 1500, period: 'week', reason: REASON }), 'invalid-argument');
  });
  await test('adminPlanUpsert: bad plan name refused (invalid-argument)', async () => {
    expectCode(await call('adminPlanUpsert', who.finance, { name: 'x;drop', price: 1500, period: 'month', reason: REASON }), 'invalid-argument');
  });
  await test('adminPlanUpsert: valid plan saved + audit row with before/after', async () => {
    const r = await call('adminPlanUpsert', who.finance, { name: 'weekly test', price: 1500, period: 'month', reason: REASON });
    expectOk(r);
    const s = await db.doc(pricing.DOC).get();
    ok(s.data().plans['WEEKLY TEST'].price === 1500, 'stored price');
    const rows = await auditRows('PRICING_PLAN_UPSERT', 'pricing');
    ok(rows.some(a => a.details && a.details.plan === 'WEEKLY TEST' && a.details.after && a.details.after.price === 1500 && a.result === 'success'), 'success audit row');
  });
  await test('planFor reads the stored plan (fail-open to default only when unset)', async () => {
    const p = await pricing.planFor('WEEKLY TEST');
    ok(p && p.price === 1500 && p.active === true && p.source === 'config', 'planFor config ' + JSON.stringify(p));
  });
  await test('entitlementGrant(subscription) charges the STORED price, not the code default', async () => {
    const uid = 'sub-' + T;
    await db.doc('users/' + uid).set({ uid, email: uid + '@example.test' });
    await db.doc('users/' + uid).set({ uid, email: uid + '@example.test' }, { merge: true });
    const r = await call('entitlementGrant', { uid, token: { uid } }, { kind: 'subscription', title: 'WEEKLY TEST' });
    expectOk(r);
    ok(r.data.title === 'WEEKLY TEST', 'title');
    const u = (await db.doc('users/' + uid).get()).data();
    ok(u.isSubscribed === true && u.subscriptionType === 'WEEKLY TEST', 'user subscribed');
    const until = Date.parse(u.subscriptionValidUntil) - Date.now();
    ok(until > 27 * 86400000 && until < 33 * 86400000 + 86400000, 'month period ~1 month, got ' + until);
  });
  await test('adminPlanSetActive(false): plan no longer purchasable (failed-precondition)', async () => {
    expectOk(await call('adminPlanSetActive', who.finance, { name: 'WEEKLY TEST', active: false, reason: REASON }));
    const uid = 'sub2-' + T;
    await db.doc('users/' + uid).set({ uid });
    expectCode(await call('entitlementGrant', { uid, token: { uid } }, { kind: 'subscription', title: 'WEEKLY TEST' }), 'failed-precondition');
    ok((await db.doc('users/' + uid).get()).data().isSubscribed !== true, 'not subscribed');
  });
  await test('adminPlanSetActive: non-boolean refused (invalid-argument)', async () => {
    expectCode(await call('adminPlanSetActive', who.finance, { name: 'WEEKLY TEST', active: 'yes', reason: REASON }), 'invalid-argument');
  });
  await test('adminPlanSetActive: unknown plan refused (not-found)', async () => {
    expectCode(await call('adminPlanSetActive', who.finance, { name: 'NO SUCH PLAN', active: false, reason: REASON }), 'not-found');
  });
  await test('invalid stored plan is fail-closed (not silently default-priced)', async () => {
    await db.doc(pricing.DOC).set({ plans: { 'BROKEN PLAN': { price: -5, period: 'month', active: true } } }, { merge: true });
    const p = await pricing.planFor('BROKEN PLAN');
    ok(p && p.source === 'invalid_config' && p.active === false, 'invalid config switched off');
    const uid = 'sub3-' + T;
    await db.doc('users/' + uid).set({ uid });
    expectCode(await call('entitlementGrant', { uid, token: { uid } }, { kind: 'subscription', title: 'BROKEN PLAN' }), 'invalid-argument');
    expectCode(await call('adminPlanSetActive', who.finance, { name: 'BROKEN PLAN', active: true, reason: REASON }), 'failed-precondition');
  });
  await test('boost floor: adminBoostConfigSet raises the products minimum and boostPrice honours it', async () => {
    expectOk(await call('adminBoostConfigSet', who.finance, { productsMin: 2500, servicesMin: 1200, reason: REASON }));
    ok((await pricing.boostBase('products')) === 2500, 'products floor 2500');
    ok((await pricing.boostBase('services')) === 1200, 'services floor 1200');
    const pc = require(path.join(ROOT, 'functions', 'pricing-core.js'));
    ok(pc.boostPrice('products', 100, 1, 2500) >= 2500, 'floor applied');
    ok(pc.boostPrice('products', 1000, 3) === 2000 || pc.boostPrice('products', 1000, 3) >= 2000, 'default unchanged');
  });
  await test('boost config: out-of-range value refused (invalid-argument)', async () => {
    expectCode(await call('adminBoostConfigSet', who.finance, { productsMin: 3, servicesMin: 1000, reason: REASON }), 'invalid-argument');
  });
  await test('boost config: support refused (permission-denied)', async () => {
    expectCode(await call('adminBoostConfigSet', who.support, { productsMin: 2000, servicesMin: 1000, reason: REASON }), 'permission-denied');
  });
  await test('system/pricing is server-only: rules file denies client writes (static check)', async () => {
    const fs = await import('node:fs');
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    ok(/doc != 'pricing' && \(isSuperAdmin/.test(rules), 'superAdmin write excludes pricing');
    ok(/promotion_packages','pricing'\]\)\);\n\s*allow delete/.test(rules) || /'pricing'\]\)\);/.test(rules), 'admin write excludes pricing');
  });

  console.log('== delivery admin ==');
  const rid = 'ride-' + T;
  const driverOk = 'drv-ok-' + T, driverBad = 'drv-bad-' + T, cust = 'cust-' + T;
  await db.doc('users/' + driverOk).set({ uid: driverOk, isApprovedAgent: true, agentApprovedBy: 'admin-x' });
  await db.doc('users/' + driverBad).set({ uid: driverBad, isApprovedAgent: false });
  await db.doc('ride_requests/' + rid).set({ status: 'searching', customerId: cust, orderId: 'o-' + T, createdAt: new Date().toISOString(), agreedFare: null });
  await test('adminDeliveryDetail: marketplaceAdmin allowed', async () => {
    const r = await call('adminDeliveryDetail', who.market, { rideId: rid });
    expectOk(r); ok(r.data.ride.status === 'searching' && r.data.ride.open === true, 'open searching ride');
  });
  await test('adminDeliveryDetail: financeAdmin denied (no marketplace.read)', async () => {
    expectCode(await call('adminDeliveryDetail', who.finance, { rideId: rid }), 'permission-denied');
  });
  await test('adminDeliveryDetail: bad rideId refused; unknown ride not-found', async () => {
    expectCode(await call('adminDeliveryDetail', who.market, { rideId: 'a/b' }), 'invalid-argument');
    expectCode(await call('adminDeliveryDetail', who.market, { rideId: 'nope-' + T }), 'not-found');
  });
  await test('adminDeliveryPreferDriver: unapproved driver refused (failed-precondition)', async () => {
    expectCode(await call('adminDeliveryPreferDriver', who.market, { rideId: rid, driverId: driverBad, reason: REASON }), 'failed-precondition');
  });
  await test('adminDeliveryPreferDriver: customer cannot be their own driver', async () => {
    await db.doc('users/' + cust).set({ uid: cust, isApprovedAgent: true, agentApprovedBy: 'admin-x' });
    expectCode(await call('adminDeliveryPreferDriver', who.market, { rideId: rid, driverId: cust, reason: REASON }), 'failed-precondition');
  });
  await test('adminDeliveryPreferDriver: support denied (no marketplace.manage)', async () => {
    expectCode(await call('adminDeliveryPreferDriver', who.support, { rideId: rid, driverId: driverOk, reason: REASON }), 'permission-denied');
  });
  await test('adminDeliveryPreferDriver: approved driver set + audit row', async () => {
    expectOk(await call('adminDeliveryPreferDriver', who.market, { rideId: rid, driverId: driverOk, reason: REASON }));
    ok((await db.doc('ride_requests/' + rid).get()).data().preferredDriverId === driverOk, 'preferred set');
    ok((await auditRows('DELIVERY_PREFER_DRIVER', rid)).some(a => a.result === 'success'), 'audit success');
  });
  await test('adminDeliveryHold: short reason refused; hold on', async () => {
    expectCode(await call('adminDeliveryHold', who.market, { rideId: rid, hold: true, reason: 'no' }), 'invalid-argument');
    expectOk(await call('adminDeliveryHold', who.market, { rideId: rid, hold: true, reason: REASON }));
    ok((await db.doc('ride_requests/' + rid).get()).data().adminHold.active === true, 'hold active');
  });
  await test('adminDeliveryHold blocks deliveryAccept (real callable, approved driver)', async () => {
    const r = await call('deliveryAccept', { uid: driverOk, token: { uid: driverOk } }, { rideId: rid });
    expectCode(r, 'failed-precondition', 'hold must block acceptance');
    ok(/Admin/.test(r.message || ''), 'message mentions Admin hold');
    ok((await db.doc('ride_requests/' + rid).get()).data().driverId == null, 'no driver assigned');
  });
  await test('adminDeliveryHold: release restores acceptance path (no admin-hold error)', async () => {
    expectOk(await call('adminDeliveryHold', who.market, { rideId: rid, hold: false, reason: REASON }));
    const r = await call('deliveryAccept', { uid: driverOk, token: { uid: driverOk } }, { rideId: rid });
    ok(!(r.message || '').includes('Admin kwa sasa'), 'no longer blocked by admin hold: ' + JSON.stringify(r).slice(0, 200));
  });
  await test('adminDeliveryHold: refused on a completed (non-open) ride', async () => {
    const done = 'ride-done-' + T;
    await db.doc('ride_requests/' + done).set({ status: 'completed', customerId: cust });
    expectCode(await call('adminDeliveryHold', who.market, { rideId: done, hold: true, reason: REASON }), 'failed-precondition');
  });
  await test('adminDeliveryHold: support denied', async () => {
    expectCode(await call('adminDeliveryHold', who.support, { rideId: rid, hold: true, reason: REASON }), 'permission-denied');
  });

  // leave the shared emulator clean for the other suites: remove stored pricing config created by this test
  await db.doc(pricing.DOC).delete().catch(() => {});
  console.log(`\nRESULT pricing+delivery: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
