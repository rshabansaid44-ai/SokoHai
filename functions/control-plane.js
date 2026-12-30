'use strict';
/* [CONTROL-PLANE 2026-12-29] Global Control Center — Super Admin full platform control, enforced on the SERVER.
 *
 * Authority model
 *  - Only the Super Admin (superAdmin claim / SUPER_ADMIN_EMAILS) can change any control below. Every callable here
 *    requires superAdmin + MFA + reason (>=10 chars) + typed confirmation + an audit row (append-only).
 *  - Staff (any admin role) and ordinary users are refused by the callables AND by the gate wrapper (applyControlGates),
 *    which runs for every exported callable. The frontend never decides access.
 *  - Nothing here deletes data or audit history. Overlays (maintenance, lockdown) only add a refusal in front of
 *    callables; release restores normal behaviour. Module switches remember the previous state for recovery.
 *
 * Storage: system/controls  { maintenance, lockdown, modules: { <id>: {state, reason, by, at, snapshot?} } }
 *          system/launch    (existing feature switches, read by launch-gates.js; module switches write these flags)
 */
const admin = require('firebase-admin');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const logger = require('firebase-functions/logger');
const authz = require('./authz');
const AA = require('./admin-authority')._internal;
const launch = require('./launch-gates');

const REGION = 'europe-west1';
const CONTROLS_DOC = 'system/controls';
const db = () => admin.firestore();
const nowIso = () => new Date().toISOString();

/* ---------- module registry (14 Super Admin modules) ----------
 * kind: 'switch'      on/off/suspend/resume through launchFlags and/or gated callables (fully enforced)
 *       'overlay'     global maintenance / lockdown with confirmation and recovery
 *       'per-record'  actions exist per record in other callables; no platform-wide switch (dependency stated)
 *       'config'      settings edited through adminFeatureFlagSet (audited)
 *       'read-only'   visibility only; dependency stated */
const MODULES = [
  { id: 'globalUsers', no: 1, name: 'Global User Control', kind: 'per-record',
    actions: ['search', 'profile', 'suspend account', 'reinstate account', 'change role'],
    callables: ['adminUserSearch', 'adminUserProfile', 'adminSetAccountStatus', 'adminSetRole'],
    dependency: 'Per-account actions only. A platform-wide user switch would be a maintenance/lockdown action, so it is not duplicated here.',
    probe: () => db().collection('users').limit(1).get() },
  { id: 'sellerBusiness', no: 2, name: 'Seller and Business Control', kind: 'per-record',
    actions: ['seller profile', 'listings', 'violation record', 'verification decision', 'trust badge'],
    callables: ['adminSellerProfile', 'adminSellerListings', 'adminSellerViolationAdd', 'adminSetVerification', 'adminSetTrustBadge'],
    dependency: 'Per-seller actions (violations, verification, trust badges). No platform-wide seller switch yet.',
    probe: () => db().collection('seller_violations').limit(1).get() },
  { id: 'marketplace', no: 3, name: 'Marketplace Control', kind: 'switch',
    launchFlags: ['auction', 'priceDrop', 'groupBuy'], callables: [],
    actions: ['on', 'off', 'suspend', 'resume'],
    dependency: 'Switches auction, price-drop and group-buy features on the server (launch-gates). Listing moderation is per listing (adminModerateListing).',
    probe: () => db().doc('system/launch').get() },
  { id: 'financialSokoPay', no: 4, name: 'Financial and SokoPay Control', kind: 'switch',
    launchFlags: ['wallet', 'escrow', 'checkout'], callables: [],
    actions: ['on', 'off', 'suspend', 'resume'],
    dependency: 'Switches wallet, escrow and checkout (PesaPal + SokoPay) on the server. PesaPal credentials are an owner dependency; SokoPay reconcile is not built yet.',
    probe: () => db().doc('system/launch').get() },
  { id: 'pricingSubscription', no: 5, name: 'Pricing and Subscription Control', kind: 'switch',
    launchFlags: ['paidEntitlements'], callables: [],
    actions: ['on', 'off', 'suspend', 'resume'],
    dependency: 'Switches paid entitlements (subscriptions, boosts, agent fee). Plan prices are edited in the pricing module (adminPlanUpsert).',
    probe: () => db().doc('system/pricing').get() },
  { id: 'coupons', no: 6, name: 'Coupons and Promotions Control', kind: 'switch',
    launchFlags: [], callables: ['couponPreview', 'couponApply', 'couponRelease'],
    actions: ['on', 'off', 'suspend', 'resume'],
    dependency: 'Switch blocks coupon preview, apply and release at checkout (Wallet and PesaPal). Services and negotiated orders are refused by design.',
    probe: () => db().collection('coupons').limit(1).get() },
  { id: 'delivery', no: 7, name: 'Delivery and Logistics Control', kind: 'switch',
    launchFlags: ['delivery'], callables: [],
    actions: ['on', 'off', 'suspend', 'resume'],
    dependency: 'Switches delivery acceptance and transport on the server. Admin hold and driver preference are per job (adminDeliveryHold / adminDeliveryPreferDriver).',
    probe: () => db().doc('system/launch').get() },
  { id: 'communication', no: 8, name: 'Communication and Moderation Control', kind: 'per-record',
    actions: ['report queue', 'resolve report', 'moderate listing'],
    callables: ['adminReportsQueue', 'adminReportResolve', 'adminModerateListing'],
    dependency: 'Chat messages are written by clients under Firestore rules, so a server switch for chat needs a rules change (owner approval). Moderation is per report/listing.',
    probe: () => db().collection('listing_reports').limit(1).get() },
  { id: 'adminStaff', no: 9, name: 'Admin and Staff Control', kind: 'per-record',
    actions: ['staff list', 'set role', 'revoke role (role none)'],
    callables: ['adminStaffList', 'adminSetRole', 'adminUserRole'],
    dependency: 'Role changes go through adminSetRole with Super Admin + MFA + typed UID confirmation. The last Super Admin cannot be removed.',
    probe: () => admin.auth().listUsers(1) },
  { id: 'featureFlags', no: 10, name: 'Feature Flags and System Configuration', kind: 'config',
    actions: ['view flags', 'set flag'], callables: ['adminFeatureFlagsGet', 'adminFeatureFlagSet'],
    dependency: 'Flags live in system/launch and are set through adminFeatureFlagSet (audited). Pricing config lives in system/pricing.',
    probe: () => db().doc('system/launch').get() },
  { id: 'maintenance', no: 11, name: 'Global Maintenance Mode', kind: 'overlay', overlay: 'maintenance',
    actions: ['on', 'off'], dependency: 'Users are refused on every callable except public reads. Staff keep working so they can finish fixes.',
    probe: () => db().doc(CONTROLS_DOC).get() },
  { id: 'lockdown', no: 12, name: 'Emergency Lockdown and Recovery', kind: 'overlay', overlay: 'lockdown',
    actions: ['on', 'off (recovery)'], dependency: 'Only the Super Admin can act while lockdown is on. Data and audit history are not changed; release clears the overlay.',
    probe: () => db().doc(CONTROLS_DOC).get() },
  { id: 'analytics', no: 13, name: 'Analytics and Reports', kind: 'read-only',
    actions: ['overview'], callables: ['adminAnalyticsOverview'],
    dependency: 'Read-only by design: reporting does not change platform state, so there is nothing to switch off. Access is Super Admin only.',
    probe: () => db().collection('users').limit(1).get() },
  { id: 'securityAudit', no: 14, name: 'Security and Audit Control', kind: 'read-only',
    actions: ['audit query', 'security events'], callables: ['adminAuditQuery'],
    dependency: 'Read-only by design: admin_audit_log is append-only and cannot be switched off. Control actions are recorded here.',
    probe: () => db().collection('admin_audit_log').limit(1).get() }
];
const MODULE_BY_ID = Object.fromEntries(MODULES.map(m => [m.id, m]));
const SWITCH_IDS = MODULES.filter(m => m.kind === 'switch').map(m => m.id);
const CALLABLE_MODULE = {};
MODULES.forEach(m => (m.callables || []).forEach(c => { if (m.kind === 'switch') CALLABLE_MODULE[c] = m.id; }));
// Callables that keep working in maintenance mode for ordinary users (public reads and own-account claims).
const MAINTENANCE_OPEN = ['adminWhoAmI', 'adminActivateMyClaims', 'pricingPublicConfig'];
// Callables that must always answer (identity checks), even in lockdown.
const ALWAYS_OPEN = ['adminWhoAmI', 'adminActivateMyClaims'];
const OVERLAY_CONFIRM = { maintenance: 'MAINTENANCE', lockdown: 'LOCKDOWN' };
const MODULE_SNAPSHOT_KEY = 'snapshot';

/* ---------- control state (cached per instance; a change reaches every instance within CACHE_TTL_MS) ---------- */
let cache = { at: 0, data: null };
const CACHE_TTL_MS = 10000;
async function controlsDoc(t) {
  if (!t && cache.data && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  let data = {};
  try { const s = t ? await t.get(db().doc(CONTROLS_DOC)) : await db().doc(CONTROLS_DOC).get(); data = (s.exists && s.data()) || {}; }
  catch (e) { logger.warn('[control] system/controls unreadable', { code: e && e.code }); }
  if (!t) cache = { at: Date.now(), data };
  return data;
}
function resetCache() { cache = { at: 0, data: null }; launch.resetCache(); }
function overlayOn(c, name) { return !!(c && c[name] && c[name].active === true); }
function moduleState(c, id) {
  const m = c && c.modules && c.modules[id];
  return m && typeof m.state === 'string' ? m.state : 'on';
}

/* ---------- gate: runs before every exported callable (see applyControlGates) ---------- */
async function enforceControls(name, req) {
  const c = await controlsDoc();
  const lock = overlayOn(c, 'lockdown'), maint = overlayOn(c, 'maintenance');
  const moduleId = CALLABLE_MODULE[name];
  const suspended = moduleId && ['off', 'suspended'].indexOf(moduleState(c, moduleId)) !== -1;
  if (!lock && !maint && !suspended) return;
  if (ALWAYS_OPEN.indexOf(name) !== -1) return;
  if (authz.isSuperAdmin(req)) { await AA.assertNotRevoked(req, name); return; } // the owner always works (F5: but never on a revoked token)
  if (lock) throw new HttpsError('failed-precondition', 'LOCKDOWN: mfumo umefungwa kwa dharura. Subiri tangazo la Super Admin.', { control: 'lockdown' });
  const staff = authz.hasAdminAccess(req);
  if (maint && !staff && MAINTENANCE_OPEN.indexOf(name) === -1) {
    throw new HttpsError('failed-precondition', 'MAINTENANCE_MODE: SokoHai iko kwenye matengenezo. Jaribu tena baadaye.', { control: 'maintenance' });
  }
  if (suspended && !staff) {
    throw new HttpsError('failed-precondition', 'MODULE_UNAVAILABLE: huduma hii imesimamishwa kwa muda.', { control: 'module', module: moduleId });
  }
}

function callableOptions(e) {
  const o = { region: (e.region && e.region[0]) || REGION };
  if (e.timeoutSeconds) o.timeoutSeconds = e.timeoutSeconds;
  if (e.availableMemoryMb) o.memory = (e.availableMemoryMb >= 1024 && e.availableMemoryMb % 1024 === 0) ? (e.availableMemoryMb / 1024) + 'GiB' : e.availableMemoryMb + 'MiB';
  if (e.minInstances) o.minInstances = e.minInstances;
  if (e.maxInstances) o.maxInstances = e.maxInstances;
  return o;
}
/* Wrap every exported callable (after launch gates). Original handlers run unchanged via orig.run. */
function applyControlGates(exp) {
  const wrapped = [];
  for (const name of Object.keys(exp)) {
    const orig = exp[name];
    if (!orig || !orig.__endpoint || !orig.__endpoint.callableTrigger || typeof orig.run !== 'function') continue;
    if (orig.__skhControlGated) continue;
    const w = onCall(callableOptions(orig.__endpoint), async (req) => {
      await enforceControls(name, req);
      return orig.run(req);
    });
    if (orig.__skhLabel) Object.defineProperty(w, '__skhLabel', { value: orig.__skhLabel, enumerable: false });
    // [PHASE 1 FINAL] keep the launch-gate metadata: the wrapper below still calls orig.run (which holds the feature check)
    if (orig.__skhLaunchFeature) Object.defineProperty(w, '__skhLaunchFeature', { value: orig.__skhLaunchFeature, enumerable: false });
    Object.defineProperty(w, '__skhControlGated', { value: true, enumerable: false });
    exp[name] = w;
    wrapped.push(name);
  }
  return wrapped;
}

/* ---------- helpers for the Super Admin callables ---------- */
async function requireSuper(req, action, target) {
  await AA.requireSuperAdmin(req, action, target);
  await AA.requireMfa(req, action, target);
}
function requireConfirm(v, expected) {
  if (String(v || '').trim() !== expected) throw new HttpsError('invalid-argument', 'Uthibitisho haujakamilika: andika "' + expected + '" kwa usahihi.');
}

/* ---------- module state reading ---------- */
async function launchFlagsView(launchDoc) {
  const out = {};
  for (const f of launch.FEATURES) out[f] = typeof launchDoc[f] === 'boolean' ? launchDoc[f] : null;
  return out;
}
async function healthOf(m) {
  try { await m.probe(); return { ok: true }; }
  catch (e) { return { ok: false, message: (e && (e.code || e.message)) || 'probe failed' }; }
}
async function moduleView(m, c, launchDoc) {
  const base = { id: m.id, no: m.no, name: m.name, kind: m.kind, actions: m.actions, dependency: m.dependency || null, lastChangedBy: null, lastChangedAt: null };
  const h = await healthOf(m);
  if (m.kind === 'switch') {
    const flags = {};
    (m.launchFlags || []).forEach(f => { flags[f] = typeof launchDoc[f] === 'boolean' ? launchDoc[f] : null; });
    const recorded = c.modules && c.modules[m.id];
    const offState = recorded && ['off', 'suspended'].indexOf(recorded.state) !== -1 ? recorded.state : 'off';
    let state = 'on';
    const vals = Object.values(flags);
    if (vals.length) {
      if (vals.some(v => v === null)) state = 'unknown';
      else if (vals.every(v => v === true)) state = 'on';
      else if (vals.every(v => v === false)) state = offState;
      else state = 'partial';
    } else {
      state = recorded && recorded.state ? recorded.state : 'on';
    }
    base.flags = flags;
    base.state = h.ok ? state : 'error';
    base.reason = recorded ? recorded.reason || null : null;
    base.lastChangedBy = recorded ? recorded.by || null : null;
    base.lastChangedAt = recorded ? recorded.at || null : null;
    base.canRecover = !!(recorded && recorded[MODULE_SNAPSHOT_KEY]);
  } else if (m.kind === 'overlay') {
    const o = c[m.overlay] || {};
    base.state = !h.ok ? 'error' : (o.active === true ? 'active' : 'off');
    base.reason = o.reason || null; base.lastChangedBy = o.by || null; base.lastChangedAt = o.at || null;
    base.message = o.message || null;
  } else {
    base.state = h.ok ? 'available' : 'error';
  }
  base.health = h.ok ? 'ok' : 'error';
  if (!h.ok) base.healthMessage = h.message;
  return base;
}

/* ---------- Super Admin callables ---------- */
const ccOverview = onCall({ region: REGION }, async (req) => {
  await requireSuper(req, 'CC_OVERVIEW', { kind: 'system', id: 'control-center' });
  const c = await controlsDoc();
  const launchDoc = (await db().doc('system/launch').get()).data() || {};
  const modules = [];
  for (const m of MODULES) modules.push(await moduleView(m, c, launchDoc));
  const recent = await db().collection('admin_audit_log').where('action', 'in', ['CC_MODULE_SET', 'CC_OVERLAY_SET', 'ROLE_SET', 'FEATURE_FLAG_SET']).limit(200).get();
  const rows = recent.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 25)
    .map(a => ({ id: a.id, action: a.action, target: a.target || null, actorUid: a.actorUid || a.uid || null, reason: a.details && a.details.reason || null, at: a.createdAt || null, result: a.result || null }));
  await AA.writeAudit(req, 'CC_OVERVIEW', { kind: 'system', id: 'control-center' }, { modules: modules.length }, null, 'success');
  return {
    modules, flags: await launchFlagsView(launchDoc),
    maintenance: c.maintenance || { active: false }, lockdown: c.lockdown || { active: false },
    summary: { total: modules.length, errors: modules.filter(m => m.health === 'error').length, switchesOff: modules.filter(m => m.kind === 'switch' && ['off', 'suspended', 'partial'].indexOf(m.state) !== -1).length },
    recentControlActions: rows, cacheTtlMs: CACHE_TTL_MS
  };
});

const ccModuleSet = onCall({ region: REGION }, async (req) => {
  const d = req.data || {};
  const id = String(d.module || '');
  const m = MODULE_BY_ID[id];
  await requireSuper(req, 'CC_MODULE_SET', { kind: 'module', id });
  if (!m) throw new HttpsError('invalid-argument', 'Module haijulikani: ' + id);
  const action = String(d.action || '');
  if (['disable', 'suspend', 'enable', 'resume'].indexOf(action) === -1) throw new HttpsError('invalid-argument', 'action: disable | suspend | enable | resume');
  const reason = AA.requireReason(d.reason, 10);
  requireConfirm(d.confirm, id);
  if (m.kind !== 'switch') {
    throw new HttpsError('failed-precondition', 'Module "' + id + '" haina switch ya platform-wide. ' + (m.dependency || ''), { kind: m.kind });
  }
  const off = action === 'disable' || action === 'suspend';
  const stateAfter = action === 'disable' ? 'off' : action === 'suspend' ? 'suspended' : 'on';
  const ref = db().doc(CONTROLS_DOC), lref = db().doc('system/launch');
  let before = null, after = null;
  await db().runTransaction(async (t) => {
    const cs = await t.get(ref), ls = await t.get(lref);
    const c = (cs.exists && cs.data()) || {};
    const L = (ls.exists && ls.data()) || {};
    const rec = (c.modules && c.modules[id]) || {};
    before = { state: rec.state || 'on', flags: {} };
    const patchLaunch = {};
    const newRec = Object.assign({}, rec);
    if (m.launchFlags.length) {
      m.launchFlags.forEach(f => { before.flags[f] = typeof L[f] === 'boolean' ? L[f] : null; });
      if (off) {
        // remember the values before the first switch-off so resume can restore them exactly
        if (!rec[MODULE_SNAPSHOT_KEY]) newRec[MODULE_SNAPSHOT_KEY] = Object.assign({}, before.flags);
        m.launchFlags.forEach(f => { patchLaunch[f] = false; });
      } else {
        const snap = rec[MODULE_SNAPSHOT_KEY] || {};
        m.launchFlags.forEach(f => { patchLaunch[f] = snap[f] === false ? false : true; });
        // merge-set keeps keys that are left out, so the snapshot must be deleted explicitly
        newRec[MODULE_SNAPSHOT_KEY] = admin.firestore.FieldValue.delete();
      }
    } else if (!off) {
      newRec[MODULE_SNAPSHOT_KEY] = admin.firestore.FieldValue.delete();
    }
    newRec.state = stateAfter; newRec.reason = reason; newRec.by = req.auth.uid; newRec.at = nowIso();
    // audit row must not contain the sentinel (not JSON-serialisable): keep only plain values
    const auditAfterSnap = Object.assign({}, after);
    after = { state: stateAfter, flags: Object.assign({}, patchLaunch) };
    if (Object.keys(patchLaunch).length) {
      t.set(lref, Object.assign({}, patchLaunch, { lastChangedBy: req.auth.uid, lastChangedAt: nowIso(), lastChangedVia: 'controlCenter:' + id }), { merge: true });
    }
    t.set(ref, { modules: Object.assign({}, c.modules || {}, { [id]: newRec }) }, { merge: true });
    await AA.writeAudit(req, 'CC_MODULE_SET', { kind: 'module', id }, { reason, action, before, after }, t, 'success');
  });
  resetCache();
  return { ok: true, module: id, action, state: stateAfter, before, after };
});

const ccOverlaySet = onCall({ region: REGION }, async (req) => {
  const d = req.data || {};
  const name = String(d.overlay || '');
  if (!OVERLAY_CONFIRM[name]) throw new HttpsError('invalid-argument', 'overlay: maintenance | lockdown');
  if (typeof d.active !== 'boolean') throw new HttpsError('invalid-argument', 'active lazima iwe true au false.');
  await requireSuper(req, d.active ? 'CC_OVERLAY_ON' : 'CC_OVERLAY_OFF', { kind: 'system', id: name });
  const reason = AA.requireReason(d.reason, 10);
  requireConfirm(d.confirm, OVERLAY_CONFIRM[name] + (d.active ? ' ON' : ' OFF'));
  const message = name === 'maintenance' ? String(d.message || '').trim().slice(0, 200) : '';
  const ref = db().doc(CONTROLS_DOC);
  let before = null;
  await db().runTransaction(async (t) => {
    const cs = await t.get(ref);
    const c = (cs.exists && cs.data()) || {};
    before = { active: overlayOn(c, name) };
    const at = nowIso();
    const rec = { active: d.active, reason, by: req.auth.uid, at, message: message || null };
    if (name === 'lockdown') {
      // snapshot of module states at activation, so recovery shows exactly what was running
      if (d.active) rec.snapshot = { modules: Object.fromEntries(SWITCH_IDS.map(id => [id, moduleState(c, id)])) };
      else { rec.releasedAt = at; rec.releasedBy = req.auth.uid; rec.snapshot = (c.lockdown && c.lockdown.snapshot) || null; }
    }
    t.set(ref, { [name]: rec }, { merge: true });
    await AA.writeAudit(req, 'CC_OVERLAY_SET', { kind: 'system', id: name }, { reason, before, after: { active: d.active }, message: message || null }, t, 'success');
  });
  resetCache();
  return { ok: true, overlay: name, active: d.active };
});

/* Recovery view for the Super Admin: what the lockdown froze and what would be restored. */
const ccRecoveryPlan = onCall({ region: REGION }, async (req) => {
  await requireSuper(req, 'CC_RECOVERY_VIEW', { kind: 'system', id: 'recovery' });
  const c = await controlsDoc();
  const modules = SWITCH_IDS.map(id => ({ id, state: moduleState(c, id), canRestore: !!(c.modules && c.modules[id] && c.modules[id][MODULE_SNAPSHOT_KEY]), snapshot: (c.modules && c.modules[id] && c.modules[id][MODULE_SNAPSHOT_KEY]) || null }));
  return { maintenance: c.maintenance || { active: false }, lockdown: c.lockdown || { active: false }, modules, note: 'Restoring a module uses ccModuleSet(action=resume). Releasing an overlay uses ccOverlaySet(active=false).' };
});

module.exports = {
  MODULES, SWITCH_IDS, CALLABLE_MODULE, MAINTENANCE_OPEN, ALWAYS_OPEN, CONTROLS_DOC,
  enforceControls, applyControlGates, resetCache, controlsDoc, moduleState, callableOptions,
  ccOverview, ccModuleSet, ccOverlaySet, ccRecoveryPlan
};
