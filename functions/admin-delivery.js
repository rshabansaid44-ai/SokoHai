'use strict';
/* [DELIVERY-ADMIN 2026-12-29] Admin dispatch controls for ride_requests (delivery jobs).
 * Scope (deliberately narrow — custody/payment state machine stays in the delivery callables):
 *  - adminDeliveryDetail      : read (marketplace.read)
 *  - adminDeliveryHold        : pause/resume acceptance of an OPEN job (marketplace.manage + reason)
 *  - adminDeliveryPreferDriver: set/clear preferredDriverId on an OPEN job; the chosen driver must be an
 *                               approved, non-suspended transporter. The driver still has to accept via
 *                               deliveryAccept, so custody tokens and agreedFare logic are untouched.
 * Not provided here (by design): status transitions and fee edits. Status moves after acceptance are driven by
 * custody-token callables; agreedFare is frozen at acceptance, so a fee edit would need the quote flow. */
const admin = require('firebase-admin');
const { onCall, HttpsError } = require('./errors');
const AA = require('./admin-authority')._internal;
const REGION = 'europe-west1';
const db = () => admin.firestore();
const OPEN = ['searching', 'pending_acceptance'];
const TARGET = (id) => ({ kind: 'ride_request', id });
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

// Same rule as index.js transporterAccountProblem (duplicated pure check to avoid a require cycle with index.js).
function transporterOk(u) {
  if (!u) return 'not_registered';
  if (u.suspended === true || u.isSuspended === true || u.accountStatus === 'suspended' || u.accountStatus === 'banned' || u.agentStatus === 'suspended') return 'suspended';
  if (u.isApprovedAgent !== true || !String(u.agentApprovedBy || '')) return 'not_approved_agent';
  return null;
}
const rideView = (id, d) => ({
  id, status: d.status || '', driverId: d.driverId || null, preferredDriverId: d.preferredDriverId || null,
  orderId: d.orderId || null, createdAt: d.createdAt || null, updatedAt: d.updatedAt || null,
  agreedFare: d.agreedFare == null ? null : d.agreedFare, deliveryFeeTSh: d.deliveryFeeTSh == null ? null : d.deliveryFeeTSh,
  assignmentStatus: d.assignmentStatus || null, failureReason: d.failureReason || null,
  adminHold: d.adminHold && d.adminHold.active ? { active: true, reason: d.adminHold.reason || '', at: d.adminHold.at || null } : null,
  open: OPEN.indexOf(d.status) !== -1
});

const adminDeliveryDetail = onCall({ region: REGION }, async (req) => {
  await AA.requirePermission(req, 'marketplace.read', 'DELIVERY_DETAIL', TARGET(''));
  const id = str(req.data && req.data.rideId, 120);
  if (!id || id.indexOf('/') !== -1) throw new HttpsError('invalid-argument', 'rideId inahitajika.');
  const s = await db().doc('ride_requests/' + id).get();
  if (!s.exists) throw new HttpsError('not-found', 'Safari haipatikani.');
  return { ride: rideView(id, s.data() || {}) };
});

const adminDeliveryHold = onCall({ region: REGION }, async (req) => {
  await AA.requirePermission(req, 'marketplace.manage', 'DELIVERY_HOLD', TARGET(''));
  const d = req.data || {};
  const id = str(d.rideId, 120);
  if (!id || id.indexOf('/') !== -1) throw new HttpsError('invalid-argument', 'rideId inahitajika.');
  if (typeof d.hold !== 'boolean') throw new HttpsError('invalid-argument', 'hold lazima iwe true au false.');
  const reason = AA.requireReason(d.reason, 10);
  const ref = db().doc('ride_requests/' + id);
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Safari haipatikani.');
    const rd = s.data() || {};
    if (OPEN.indexOf(rd.status) === -1) throw new HttpsError('failed-precondition', 'Safari si wazi (status: ' + (rd.status || 'haijulikani') + '); hold inaweza kuwekwa kabla ya kukubaliwa tu.');
    const before = !!(rd.adminHold && rd.adminHold.active);
    const at = new Date().toISOString();
    t.update(ref, { adminHold: { active: d.hold, reason: d.hold ? reason : (rd.adminHold && rd.adminHold.reason) || '', at, by: req.auth.uid } });
    await AA.writeAudit(req, 'DELIVERY_HOLD', TARGET(id), { reason, before: { hold: before }, after: { hold: d.hold } }, t, 'success');
  });
  return { ok: true, rideId: id, hold: d.hold };
});

const adminDeliveryPreferDriver = onCall({ region: REGION }, async (req) => {
  await AA.requirePermission(req, 'marketplace.manage', 'DELIVERY_PREFER_DRIVER', TARGET(''));
  const d = req.data || {};
  const id = str(d.rideId, 120);
  const driverId = str(d.driverId, 128);
  if (!id || id.indexOf('/') !== -1) throw new HttpsError('invalid-argument', 'rideId inahitajika.');
  if (driverId.indexOf('/') !== -1) throw new HttpsError('invalid-argument', 'driverId si sahihi.');
  const reason = AA.requireReason(d.reason, 10);
  const ref = db().doc('ride_requests/' + id);
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Safari haipatikani.');
    const rd = s.data() || {};
    if (OPEN.indexOf(rd.status) === -1) throw new HttpsError('failed-precondition', 'Safari si wazi (status: ' + (rd.status || 'haijulikani') + ').');
    if (driverId) {
      const u = await t.get(db().doc('users/' + driverId));
      const problem = transporterOk(u.exists ? (u.data() || {}) : null);
      if (problem) throw new HttpsError('failed-precondition', 'Dereva hafai kupewa kazi: ' + problem);
      if (rd.customerId && rd.customerId === driverId) throw new HttpsError('failed-precondition', 'Mteja hawezi kuwa dereva wa safari yake.');
    }
    t.update(ref, { preferredDriverId: driverId || null, preferredDriverSetBy: req.auth.uid, preferredDriverSetAt: new Date().toISOString() });
    await AA.writeAudit(req, 'DELIVERY_PREFER_DRIVER', TARGET(id), { reason, before: { preferredDriverId: rd.preferredDriverId || null }, after: { preferredDriverId: driverId || null } }, t, 'success');
  });
  return { ok: true, rideId: id, preferredDriverId: driverId || null };
});

module.exports = { adminDeliveryDetail, adminDeliveryHold, adminDeliveryPreferDriver, transporterOk };
