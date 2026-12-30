/**
 * SokoHai — Central Admin Console (server side)  [ADMIN-CONSOLE 2026-12-29]
 *
 * One module for the modules the Admin Portal manages. Every callable here:
 *   1. re-checks the caller on the SERVER (authz.js policy: roles, permissions, MFA claim);
 *   2. validates its input (no free-form writes; whitelisted fields only);
 *   3. requires a written reason for every change;
 *   4. writes an append-only admin_audit_log row (before/after where a document changes);
 *   5. returns only REAL data read from Firestore / Auth. Nothing here fabricates a success.
 *
 * Privileged money/role/config actions require a second factor (requireMfa reads the VERIFIED
 * token's firebase.sign_in_second_factor claim). Reads of personal data are permission-gated.
 */
'use strict';

const admin = require('firebase-admin');
const { HttpsError } = require('firebase-functions/v2/https');
const { onCall } = require('./errors');
const authz = require('./authz');
const AA = require('./admin-authority')._internal; // writeAudit, securityEvent, requireMfa, requireReason
const launch = require('./launch-gates');             // FEATURES, CALLABLE_FEATURE, featureEnabled, resetCache

const REGION = 'europe-west1';
const db = () => admin.firestore();
const nowIso = () => new Date().toISOString();

/* ---------- authorization helpers (server-side, never trust the client) ---------- */
function uidOf(req) { return (req && req.auth && req.auth.uid) || ''; }
async function deny(req, action, target, permission) {
  await AA.writeAudit(req, action, target, { permission, reason: 'Ruhusa haitoshi.' }, null, 'denied');
  await AA.securityEvent('ADMIN_PERMISSION_DENIED', { uid: uidOf(req), action, target: target || null, permission });
  throw new HttpsError('permission-denied', 'Huna ruhusa ya kufanya hatua hii.');
}
// [SECURITY HARDENING PHASE 1 · F5] every console gate also refuses revoked / stale tokens (AA.assertNotRevoked).
async function needPerm(req, permission, action, target) {
  if (!req || !req.auth) throw new HttpsError('unauthenticated', 'Login inahitajika.');
  await AA.assertNotRevoked(req, action, target);
  if (!authz.hasPermission(req, permission)) await deny(req, action, target, permission);
  return req.auth;
}
async function needAnyPerm(req, permissions, action, target) {
  if (!req || !req.auth) throw new HttpsError('unauthenticated', 'Login inahitajika.');
  await AA.assertNotRevoked(req, action, target);
  if (!permissions.some(p => authz.hasPermission(req, p))) await deny(req, action, target, permissions.join('|'));
  return req.auth;
}
async function needSuper(req, action, target) {
  if (!req || !req.auth) throw new HttpsError('unauthenticated', 'Login inahitajika.');
  await AA.assertNotRevoked(req, action, target);
  if (!authz.isSuperAdmin(req)) await deny(req, action, target, 'superAdmin');
  return req.auth;
}

/* ---------- input helpers ---------- */
function str(v, max, name) {
  const s = String(v == null ? '' : v).trim();
  if (!s) throw new HttpsError('invalid-argument', (name || 'Thamani') + ' inahitajika.');
  if (s.length > max) throw new HttpsError('invalid-argument', (name || 'Thamani') + ' ni ndefu mno.');
  return s;
}
function docId(v, name) {
  const s = str(v, 200, name);
  if (s.indexOf('/') !== -1) throw new HttpsError('invalid-argument', (name || 'id') + ' si sahihi.');
  return s;
}
function limitOf(v, def, max) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(n, max);
}
/* Copy only primitive, bounded values. Used for every document we return to the portal. */
function safe(obj, keys) {
  const out = {};
  for (const k of (keys || Object.keys(obj || {}))) {
    const v = obj ? obj[k] : undefined;
    if (v === undefined) continue;
    if (v === null || typeof v === 'boolean' || typeof v === 'number') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 500);
    else if (v && typeof v.toDate === 'function') out[k] = v.toDate().toISOString();
  }
  return out;
}
function rowOf(doc, keys) { return Object.assign({ id: doc.id }, safe(doc.data(), keys)); }

const USER_KEYS = ['email', 'displayName', 'name', 'createdAt', 'accountStatus', 'isSuspended', 'suspended', 'suspendedAt',
  'isSubscribed', 'subscriptionType', 'subscriptionValidUntil', 'walletBalanceTSh', 'isSeller', 'verified', 'sellerVerified', 'trustBadge'];
const PRODUCT_KEYS = ['title', 'name', 'price', 'status', 'publicationStatus', 'adminHidden', 'category', 'sellerId', 'createdAt', 'updatedAt'];
const REPORT_KINDS = ['listing_reports', 'chatReports', 'story_reports', 'live_reports'];
const RIDE_STATUSES = ['searching', 'offered', 'accepted', 'pickup_pending', 'in_transit', 'delivered', 'completed',
  'cancelled', 'expired', 'failed', 'disputed', 'reassignment_required'];
const COUPON_TYPES = ['percent', 'fixed'];

/* ================= Module 1 — Super Admin: staff & admin accounts ================= */

const adminStaffList = onCall({ region: REGION }, async (req) => {
  await needSuper(req, 'STAFF_LIST');
  await AA.requireMfa(req, 'STAFF_LIST');
  const staff = []; let pageToken; let scanned = 0; let truncated = false;
  for (let page = 0; page < 5; page++) {
    const r = await admin.auth().listUsers(1000, pageToken);
    for (const u of r.users) {
      scanned++;
      const c = u.customClaims || {};
      let role = '';
      if (c.superAdmin === true || c.role === 'superAdmin') role = 'superAdmin';
      else if (c.role && authz.ADMIN_ROLE_PERMISSIONS[c.role]) role = c.role;
      else if (c.role === 'support') role = 'customerSupportAdmin';
      else if (c.admin === true || c.role === 'admin') role = 'admin';
      if (role) staff.push({ uid: u.uid, email: u.email || null, role, disabled: u.disabled === true, lastSignIn: u.metadata && u.metadata.lastSignInTime || null });
    }
    pageToken = r.pageToken;
    if (!pageToken) break;
    if (page === 4) truncated = true;
  }
  await AA.writeAudit(req, 'STAFF_LIST', { kind: 'auth', id: 'users' }, { scanned, returned: staff.length, truncated }, null, 'success');
  return { staff, scanned, truncated };
});

const adminStaffActivity = onCall({ region: REGION }, async (req) => {
  await needSuper(req, 'STAFF_ACTIVITY');
  await AA.requireMfa(req, 'STAFF_ACTIVITY');
  const uid = docId(req.data && req.data.uid, 'uid');
  const limit = limitOf(req.data && req.data.limit, 50, 200);
  const snap = await db().collection('admin_audit_log').where('actorUid', '==', uid).limit(500).get();
  const rows = snap.docs.map(d => Object.assign({ id: d.id }, d.data()))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, limit);
  return { uid, rows };
});

const adminRolesMatrix = onCall({ region: REGION }, async (req) => {
  await needSuper(req, 'ROLES_MATRIX');
  const roles = Object.keys(authz.ADMIN_ROLE_PERMISSIONS).map(role => ({
    role, permissions: Array.from(authz.ADMIN_ROLE_PERMISSIONS[role])
  }));
  return { roles };
});

/* ================= Module 2 — User management ================= */

const adminUserSearch = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'users.read', 'USER_SEARCH');
  const q = str(req.data && req.data.q, 120, 'Utafutaji').toLowerCase();
  if (q.length < 3) throw new HttpsError('invalid-argument', 'Andika angalau herufi 3 za barua pepe.');
  const limit = limitOf(req.data && req.data.limit, 25, 50);
  const snap = await db().collection('users').where('email', '>=', q).where('email', '<=', q + '\uf8ff').limit(limit).get();
  return { users: snap.docs.map(d => rowOf(d, USER_KEYS)) };
});

const adminUserProfile = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'users.read', 'USER_PROFILE');
  const uid = docId(req.data && req.data.uid, 'uid');
  const u = await db().collection('users').doc(uid).get();
  if (!u.exists) throw new HttpsError('not-found', 'Mtumiaji hapatikani.');
  const orders = await db().collection('orders').where('buyerId', '==', uid).count().get();
  const hist = await db().collection('admin_audit_log').where('target.id', '==', uid).limit(200).get();
  const history = hist.docs.map(d => Object.assign({ id: d.id }, d.data()))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 100).map(r => safe(r, ['createdAt', 'action', 'actorEmail', 'actorRole', 'result']));
  return { uid, profile: safe(u.data(), USER_KEYS), counts: { ordersAsBuyer: orders.data().count }, history };
});

/* ================= Module 3 — Sellers & business ================= */

const adminSellerProfile = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'marketplace.read', 'SELLER_PROFILE');
  const uid = docId(req.data && req.data.uid, 'uid');
  const u = await db().collection('users').doc(uid).get();
  if (!u.exists) throw new HttpsError('not-found', 'Muuzaji hapatikani.');
  const products = await db().collection('products').where('sellerId', '==', uid).count().get();
  const sellerOrders = await db().collection('orders').where('sellerId', '==', uid).count().get();
  const violations = await db().collection('seller_violations').where('sellerUid', '==', uid).orderBy('createdAt', 'desc').limit(200).get();
  const hist = await db().collection('admin_audit_log').where('target.id', '==', uid).limit(200).get();
  return {
    uid,
    business: safe(u.data(), USER_KEYS),
    counts: { products: products.data().count, orders: sellerOrders.data().count, violations: violations.size },
    violations: violations.docs.map(d => rowOf(d, ['type', 'note', 'createdAt', 'createdBy'])),
    history: hist.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 100)
      .map(r => safe(r, ['createdAt', 'action', 'actorEmail', 'result']))
  };
});

const adminSellerListings = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'marketplace.read', 'SELLER_LISTINGS');
  const uid = docId(req.data && req.data.uid, 'uid');
  const limit = limitOf(req.data && req.data.limit, 50, 100);
  const snap = await db().collection('products').where('sellerId', '==', uid).limit(limit).get();
  return { listings: snap.docs.map(d => rowOf(d, PRODUCT_KEYS)) };
});

const adminSellerViolationAdd = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'moderation.manage', 'SELLER_VIOLATION_ADD');
  const uid = docId(req.data && req.data.uid, 'uid');
  const type = str(req.data && req.data.type, 40, 'Aina ya ukiukaji').toLowerCase().replace(/[^a-z_]/g, '_');
  const reason = AA.requireReason(req.data && req.data.reason, 10);
  const u = await db().collection('users').doc(uid).get();
  if (!u.exists) throw new HttpsError('not-found', 'Muuzaji hapatikani.');
  const ref = db().collection('seller_violations').doc();
  const entry = { sellerUid: uid, type, note: reason, createdAt: nowIso(), createdBy: req.auth.uid };
  await db().runTransaction(async (t) => {
    t.set(ref, entry);
    await AA.writeAudit(req, 'SELLER_VIOLATION_ADD', { kind: 'users', id: uid }, { reason, after: { violationId: ref.id, type } }, t, 'success');
  });
  return { id: ref.id, sellerUid: uid, type };
});

/* ================= Module 4 — Marketplace: reports, listings, categories ================= */

const adminReportsQueue = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'moderation.read', 'REPORTS_QUEUE');
  const kind = req.data && req.data.kind ? String(req.data.kind) : '';
  if (kind && REPORT_KINDS.indexOf(kind) === -1) throw new HttpsError('invalid-argument', 'Aina ya ripoti haijulikani.');
  const kinds = kind ? [kind] : REPORT_KINDS;
  const limit = limitOf(req.data && req.data.limit, 30, 100);
  const out = [];
  for (const k of kinds) {
    const snap = await db().collection(k).where('status', '==', 'open').limit(limit).get();
    snap.docs.forEach(d => out.push(Object.assign({ kind: k }, rowOf(d, ['status', 'reason', 'category', 'targetId', 'productId', 'reportedBy', 'createdAt', 'note']))));
  }
  return { reports: out };
});

const adminReportResolve = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'moderation.manage', 'REPORT_RESOLVE');
  const kind = String((req.data && req.data.kind) || '');
  if (REPORT_KINDS.indexOf(kind) === -1) throw new HttpsError('invalid-argument', 'Aina ya ripoti haijulikani.');
  const id = docId(req.data && req.data.id, 'id');
  const decision = String((req.data && req.data.decision) || '');
  if (['resolved', 'dismissed'].indexOf(decision) === -1) throw new HttpsError('invalid-argument', 'Uamuzi lazima uwe resolved au dismissed.');
  const reason = AA.requireReason(req.data && req.data.reason, 5);
  const ref = db().collection(kind).doc(id);
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Ripoti haipo.');
    const cur = s.data() || {};
    if (cur.status !== 'open') throw new HttpsError('failed-precondition', 'Ripoti hii tayari imeshughulikiwa.');
    t.update(ref, { status: decision, resolvedBy: req.auth.uid, resolvedAt: nowIso(), resolution: reason });
    await AA.writeAudit(req, 'REPORT_RESOLVE', { kind, id }, { reason, before: { status: cur.status }, after: { status: decision } }, t, 'success');
  });
  return { kind, id, status: decision };
});

const adminCategoriesCount = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'marketplace.read', 'CATEGORIES_COUNT');
  /* Live counts per category value stored on products. Categories are not admin-editable yet (see roadmap). */
  const snap = await db().collection('products').limit(2000).get();
  const counts = {};
  snap.docs.forEach(d => { const c = String((d.data() || {}).category || 'bila_jamii').slice(0, 80); counts[c] = (counts[c] || 0) + 1; });
  return { counts, scanned: snap.size, truncated: snap.size >= 2000 };
});

/* ================= Module 5 — Finance & SokoPay (read; mutations stay in their own audited callables) ================= */

const adminFinanceOverview = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.read', 'FINANCE_OVERVIEW');
  const c = async (q) => (await q.count().get()).data().count;
  const withdrawalsPending = await c(db().collection('withdrawal_requests').where('status', '==', 'pending'));
  const disputesOpen = await c(db().collection('disputes').where('status', '==', 'open'));
  const refundsPending = await c(db().collection('refunds').where('status', '==', 'pending'));
  const escrowHeld = await c(db().collection('escrow_holds').where('status', '==', 'held'));
  const paymentReviews = await c(db().collection('payment_reviews').where('status', '==', 'pending'));
  const platform = await db().doc('platform_stats/current').get();
  return {
    counts: { withdrawalsPending, disputesOpen, refundsPending, escrowHeld, paymentReviews },
    platformStats: platform.exists ? safe(platform.data(), Object.keys(platform.data() || {}).slice(0, 40)) : null
  };
});

/* ================= Module 6 — Coupons & discounts (new; not yet redeemed at checkout) ================= */

function couponView(d) {
  const x = d.data() || {};
  return Object.assign({ code: d.id }, safe(x, ['type', 'value', 'minOrderTSh', 'maxUses', 'usedCount', 'expiresAt', 'active', 'createdAt', 'createdBy', 'updatedAt', 'platformSharePct', 'sellerSharePct']));
}
// [COUPON 2026-12-29] Owner-set cost sharing per campaign: integers, both >= 0, sum exactly 100.
function splitOf(d) {
  const p = Number(d && d.platformSharePct), q = Number(d && d.sellerSharePct);
  if (!Number.isInteger(p) || !Number.isInteger(q) || p < 0 || q < 0 || p + q !== 100) {
    throw new HttpsError('invalid-argument', 'Asilimia lazima ziwe nambari kamili (0–100) na jumla yake iwe 100 (jukwaa + muuzaji).');
  }
  return { platformSharePct: p, sellerSharePct: q };
}
const adminCouponCreate = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.manage', 'COUPON_CREATE');
  await AA.requireMfa(req, 'COUPON_CREATE');
  const d = req.data || {};
  const code = str(d.code, 20, 'Kodi').toUpperCase();
  if (!/^[A-Z0-9_-]{4,20}$/.test(code)) throw new HttpsError('invalid-argument', 'Kodi lazima liwe herufi/nambari 4–20 (A-Z, 0-9, _ -).');
  const type = String(d.type || '');
  if (COUPON_TYPES.indexOf(type) === -1) throw new HttpsError('invalid-argument', 'Aina ya punguzo lazima iwe percent au fixed.');
  const value = Math.floor(Number(d.value));
  if (!Number.isFinite(value) || value <= 0) throw new HttpsError('invalid-argument', 'Thamani ya punguzo lazima iwe nambari chanya.');
  if (type === 'percent' && value > 90) throw new HttpsError('invalid-argument', 'Punguzo la asilimia haliwezi kuzidi 90.');
  if (type === 'fixed' && value > 10000000) throw new HttpsError('invalid-argument', 'Punguzo la kudumu ni kubwa mno.');
  const minOrderTSh = Math.max(0, Math.floor(Number(d.minOrderTSh) || 0));
  let maxUses = null;
  if (d.maxUses !== undefined && d.maxUses !== null && d.maxUses !== '') {
    maxUses = Math.floor(Number(d.maxUses));
    if (!Number.isFinite(maxUses) || maxUses < 1) throw new HttpsError('invalid-argument', 'Idadi ya matumizi lazima iwe 1 au zaidi.');
  }
  const expiresAt = str(d.expiresAt, 40, 'Tarehe ya mwisho');
  const exp = Date.parse(expiresAt);
  if (!Number.isFinite(exp) || exp <= Date.now()) throw new HttpsError('invalid-argument', 'Tarehe ya mwisho lazima iwe baadaye.');
  const reason = AA.requireReason(d.reason, 10);
  // Cost sharing is the Owner's decision: a campaign created without it stays unredeemable until the Super Admin sets it.
  const unsetSplit = d.platformSharePct == null && d.sellerSharePct == null;
  const split = unsetSplit ? { platformSharePct: null, sellerSharePct: null } : splitOf(d);
  const ref = db().collection('coupons').doc(code);
  const entry = { type, value, minOrderTSh, maxUses, usedCount: 0, expiresAt: new Date(exp).toISOString(), active: true, createdAt: nowIso(), createdBy: req.auth.uid, platformSharePct: split.platformSharePct, sellerSharePct: split.sellerSharePct };
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (s.exists) throw new HttpsError('already-exists', 'Kodi hili tayari lipo.');
    t.set(ref, entry);
    await AA.writeAudit(req, 'COUPON_CREATE', { kind: 'coupons', id: code }, { reason, after: entry }, t, 'success');
  });
  return { code, coupon: entry };
});

const adminCouponList = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.read', 'COUPON_LIST');
  const limit = limitOf(req.data && req.data.limit, 100, 200);
  const snap = await db().collection('coupons').orderBy('createdAt', 'desc').limit(limit).get();
  return { coupons: snap.docs.map(couponView) };
});

const adminCouponSetActive = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.manage', 'COUPON_SET_ACTIVE');
  await AA.requireMfa(req, 'COUPON_SET_ACTIVE');
  const code = str(req.data && req.data.code, 20, 'Kodi').toUpperCase();
  if (typeof (req.data && req.data.active) !== 'boolean') throw new HttpsError('invalid-argument', 'active lazima iwe true au false.');
  const active = req.data.active;
  const reason = AA.requireReason(req.data && req.data.reason, 10);
  const ref = db().collection('coupons').doc(code);
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Kodi halipo.');
    const before = !!(s.data() || {}).active;
    t.update(ref, { active, updatedAt: nowIso(), updatedBy: req.auth.uid });
    await AA.writeAudit(req, 'COUPON_SET_ACTIVE', { kind: 'coupons', id: code }, { reason, before: { active: before }, after: { active } }, t, 'success');
  });
  return { code, active };
});


// [COUPON 2026-12-29] Only the Super Admin (Owner) changes cost sharing; refused once the campaign has any redemption.
const adminCouponSetSplit = onCall({ region: REGION }, async (req) => {
  await AA.requireSuperAdmin(req, 'COUPON_SET_SPLIT');
  await AA.requireMfa(req, 'COUPON_SET_SPLIT');
  const d = req.data || {};
  const code = str(d.code, 20, 'Kodi').toUpperCase();
  const split = splitOf(d);
  const reason = AA.requireReason(d.reason, 10);
  if (String(d.confirm || '').trim().toUpperCase() !== code) throw new HttpsError('invalid-argument', 'Uthibitisho haujakamilika: andika kodi kwenye confirm.');
  const ref = db().collection('coupons').doc(code);
  const used = await db().collection('coupon_redemptions').where('code', '==', code).where('status', 'in', ['reserved', 'paid']).limit(1).get();
  if (!used.empty) throw new HttpsError('failed-precondition', 'Kodi lina matumizi yaliyo hai; asilimia haziwezi kubadilishwa.');
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Kodi halipo.');
    const before = { platformSharePct: (s.data() || {}).platformSharePct ?? null, sellerSharePct: (s.data() || {}).sellerSharePct ?? null };
    t.update(ref, Object.assign({}, split, { updatedAt: nowIso(), updatedBy: req.auth.uid }));
    await AA.writeAudit(req, 'COUPON_SET_SPLIT', { kind: 'coupons', id: code }, { reason, before, after: split }, t, 'success');
  });
  return { code, split };
});

/* Quote only: computes what a coupon WOULD discount. Writes nothing and does not mark a redemption. */
const couponPreview = onCall({ region: REGION }, async (req) => {
  if (!req || !req.auth) throw new HttpsError('unauthenticated', 'Login inahitajika.');
  const code = str(req.data && req.data.code, 20, 'Kodi').toUpperCase();
  const subtotal = Math.floor(Number(req.data && req.data.subtotalTSh));
  if (!Number.isFinite(subtotal) || subtotal <= 0) throw new HttpsError('invalid-argument', 'Jumla ya bidhaa si sahihi.');
  const s = await db().collection('coupons').doc(code).get();
  if (!s.exists) return { valid: false, reason: 'not_found' };
  const c = s.data() || {};
  if (!c.active) return { valid: false, reason: 'inactive' };
  if (Date.parse(c.expiresAt) <= Date.now()) return { valid: false, reason: 'expired' };
  if (c.maxUses != null && (c.usedCount || 0) >= c.maxUses) return { valid: false, reason: 'exhausted' };
  if (subtotal < (c.minOrderTSh || 0)) return { valid: false, reason: 'min_order', minOrderTSh: c.minOrderTSh || 0 };
  const discountTSh = c.type === 'percent' ? Math.floor(subtotal * c.value / 100) : Math.min(c.value, subtotal);
  const platformTSh = Math.floor(discountTSh * Number(c.platformSharePct || 0) / 100);
  return { valid: true, code, discountTSh, platformTSh, sellerTSh: discountTSh - platformTSh, payableTSh: subtotal - discountTSh, note: 'Makadirio tu: punguzo halijatumika. Hesabu rasmi inafanyika kwenye server wakati wa kuomba kodi kwenye oda.' };
});

/* ================= Module 7 — Subscription plans & billing (catalogue is code-defined today) ================= */

const adminSubscriptionPlans = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.read', 'SUBSCRIPTION_PLANS');
  // [PRICING] source of truth = system/pricing (defaults from pricing-core.js when unset)
  const pricing = require('./admin-pricing');
  const cfg = await pricing.loadPricing();
  const plans = Object.values(cfg.plans).map(p => ({ name: p.name, priceTSh: p.price, period: p.period, active: p.active, source: p.source }));
  const active = await db().collection('users').where('isSubscribed', '==', true).count().get();
  const feeSwitch = await db().doc('system/config').get();
  const subscriptionFeeOn = !!(feeSwitch.exists && feeSwitch.data() && feeSwitch.data().fees && feeSwitch.data().fees.subscription && feeSwitch.data().fees.subscription.enabled === true);
  return { plans, boost: cfg.boost, activeSubscribers: active.data().count, subscriptionFeeOn, editable: true };
});

/* ================= Module 8 — Delivery & logistics (read + triage; state changes stay in delivery callables) ================= */

const adminDeliveryOverview = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'marketplace.read', 'DELIVERY_OVERVIEW');
  const counts = {};
  for (const s of RIDE_STATUSES) counts[s] = (await db().collection('ride_requests').where('status', '==', s).count().get()).data().count;
  return { counts };
});

const adminDeliveryList = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'marketplace.read', 'DELIVERY_LIST');
  const status = String((req.data && req.data.status) || '');
  if (RIDE_STATUSES.indexOf(status) === -1) throw new HttpsError('invalid-argument', 'Hali ya delivery haijulikani.');
  const limit = limitOf(req.data && req.data.limit, 30, 100);
  const snap = await db().collection('ride_requests').where('status', '==', status).limit(limit).get();
  return { status, rides: snap.docs.map(d => rowOf(d, ['orderId', 'status', 'providerId', 'driverId', 'createdAt', 'updatedAt', 'fee', 'deliveryFeeTSh', 'failureReason'])) };
});

/* ================= Module 9 — System control center & feature flags (enforced by launch-gates.js) ================= */

async function flagsView() {
  const doc = await db().doc('system/launch').get();
  const explicit = (doc.exists && doc.data()) || {};
  const perFeature = {};
  for (const f of launch.FEATURES) {
    const gated = Object.keys(launch.CALLABLE_FEATURE).filter(k => launch.CALLABLE_FEATURE[k] === f);
    perFeature[f] = {
      value: typeof explicit[f] === 'boolean' ? explicit[f] : null,   // null = no explicit switch set
      effective: await launch.featureEnabled(f),
      callables: gated.length,
      lastChangedBy: explicit.lastChangedBy || null,
      lastChangedAt: explicit.lastChangedAt || null
    };
  }
  return { features: perFeature, cacheTtlMs: launch.CACHE_TTL_MS, note: 'Mabadiliko yanaanza ndani ya sekunde 30 kwenye instances zote.' };
}

const adminFeatureFlagsGet = onCall({ region: REGION }, async (req) => {
  await needSuper(req, 'FEATURE_FLAGS_GET');
  await AA.requireMfa(req, 'FEATURE_FLAGS_GET');
  return flagsView();
});

const adminFeatureFlagSet = onCall({ region: REGION }, async (req) => {
  await needSuper(req, 'FEATURE_FLAG_SET');
  await AA.requireMfa(req, 'FEATURE_FLAG_SET');
  const feature = String((req.data && req.data.feature) || '');
  if (launch.FEATURES.indexOf(feature) === -1) throw new HttpsError('invalid-argument', 'Feature haijulikani: ' + feature);
  if (typeof (req.data && req.data.enabled) !== 'boolean') throw new HttpsError('invalid-argument', 'enabled lazima iwe true au false.');
  const enabled = req.data.enabled;
  const reason = AA.requireReason(req.data && req.data.reason, 10);
  const ref = db().doc('system/launch');
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    const cur = (s.exists && s.data()) || {};
    const before = typeof cur[feature] === 'boolean' ? cur[feature] : null;
    t.set(ref, { [feature]: enabled, lastChangedBy: req.auth.uid, lastChangedAt: nowIso(), lastChangedVia: 'adminFeatureFlagSet' }, { merge: true });
    await AA.writeAudit(req, 'FEATURE_FLAG_SET', { kind: 'system', id: 'launch.' + feature }, { reason, before: { [feature]: before }, after: { [feature]: enabled } }, t, 'success');
  });
  launch.resetCache();
  return { feature, enabled };
});

const adminSystemHealth = onCall({ region: REGION }, async (req) => {
  await needSuper(req, 'SYSTEM_HEALTH');
  const [flags, open, withdrawals] = await Promise.all([
    flagsView(),
    Promise.all(REPORT_KINDS.map(k => db().collection(k).where('status', '==', 'open').count().get())).then(rs => rs.reduce((n, r) => n + r.data().count, 0)),
    db().collection('withdrawal_requests').where('status', '==', 'pending').count().get()
  ]);
  return {
    checkedAt: nowIso(),
    firestore: 'ok',
    openReports: open,
    pendingWithdrawals: withdrawals.data().count,
    features: flags.features
  };
});

/* ================= Module 10 — Analytics & reports (real counts from Firestore) ================= */

const adminAnalyticsOverview = onCall({ region: REGION }, async (req) => {
  await needSuper(req, 'ANALYTICS_OVERVIEW'); // platform-wide metrics: Super Admin only
  const c = async (q) => (await q.count().get()).data().count;
  const now = Date.now();
  const d7 = new Date(now - 7 * 864e5).toISOString(), d30 = new Date(now - 30 * 864e5).toISOString();
  const [users, users7, users30, subscribers, products, services, orders, ordersCompleted, rides, ridesFailed, openReports, disputes] = await Promise.all([
    c(db().collection('users')),
    c(db().collection('users').where('createdAt', '>=', d7)),
    c(db().collection('users').where('createdAt', '>=', d30)),
    c(db().collection('users').where('isSubscribed', '==', true)),
    c(db().collection('products')),
    c(db().collection('services')),
    c(db().collection('orders')),
    c(db().collection('orders').where('status', '==', 'completed')),
    c(db().collection('ride_requests')),
    c(db().collection('ride_requests').where('status', '==', 'failed')),
    Promise.all(REPORT_KINDS.map(k => c(db().collection(k).where('status', '==', 'open')))).then(a => a.reduce((x, y) => x + y, 0)),
    c(db().collection('disputes').where('status', '==', 'open'))
  ]);
  return {
    generatedAt: nowIso(),
    source: 'Firestore count() aggregation (live)',
    users: { total: users, newLast7Days: users7, newLast30Days: users30, subscribers },
    marketplace: { products, services },
    orders: { total: orders, completed: ordersCompleted },
    delivery: { rides, failed: ridesFailed },
    moderation: { openReports, openDisputes: disputes }
  };
});

module.exports = {
  adminStaffList, adminStaffActivity, adminRolesMatrix,
  adminUserSearch, adminUserProfile,
  adminSellerProfile, adminSellerListings, adminSellerViolationAdd,
  adminReportsQueue, adminReportResolve, adminCategoriesCount,
  adminFinanceOverview,
  adminCouponCreate, adminCouponList, adminCouponSetActive, adminCouponSetSplit, couponPreview,
  adminSubscriptionPlans,
  adminDeliveryOverview, adminDeliveryList,
  adminFeatureFlagsGet, adminFeatureFlagSet, adminSystemHealth,
  adminAnalyticsOverview,
  _testing: { needPerm, needSuper }
};
