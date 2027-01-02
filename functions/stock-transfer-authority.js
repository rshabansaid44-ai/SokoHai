'use strict';

const crypto = require('crypto');
const admin = require('firebase-admin');
const { onCall, HttpsError } = require('./errors');
const authz = require('./authz');

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
const TOKEN_TTL_HOURS = 72;

function uidOf(req) {
  if (!req || !req.auth || !req.auth.uid) {
    throw new HttpsError('unauthenticated', 'Login required.');
  }
  return req.auth.uid;
}

function cleanToken(value) {
  return String(value || '').trim().toUpperCase();
}

function tokenHash(kind, token) {
  return crypto.createHash('sha256')
    .update('stk|' + kind + '|' + cleanToken(token))
    .digest('hex');
}

function sameHash(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 &&
    crypto.timingSafeEqual(x, y);
}

function newToken(prefix) {
  return prefix + crypto.randomBytes(8).toString('hex').toUpperCase();
}

function legacyAllowed(data) {
  const raw = process.env.STK_LEGACY_MAX_AGE_HOURS;
  if (raw === undefined || raw === '') return true;

  const maxHours = Number(raw);
  if (!Number.isFinite(maxHours) || maxHours <= 0) return false;

  const created = Date.parse(data.createdAt || '');
  if (!Number.isFinite(created)) return false;

  return Date.now() - created <= maxHours * 3600000;
}

function expiryValid(data) {
  if (!data.tokenExpiresAt) return false;
  const expiry = Date.parse(data.tokenExpiresAt);
  return Number.isFinite(expiry) && expiry > Date.now();
}

// Migrated legacy hashes have no tokenExpiresAt by design.
// They remain subject to the legacy age gate.
function hashTokenValid(data) {
  if (data.tokenExpiresAt) return expiryValid(data);
  if (data.legacyTokenMigratedAt) return legacyAllowed(data);
  return false;
}

function ownerAllowed(uid, data) {
  return data.shopOwnerId === uid;
}

function fail(code, message) {
  throw new HttpsError(code, message);
}

exports.stockTransferIssueTokens = onCall(async (req) => {
  const uid = uidOf(req);
  const transferId = String(req.data && req.data.transferId || '').trim();
  if (!transferId || transferId.length > 180) {
    fail('invalid-argument', 'Invalid transferId.');
  }

  const ref = db.collection('stock_transfers').doc(transferId);
  const pickupToken = newToken('PT-');
  const deliveryToken = newToken('DT-');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_HOURS * 3600000).toISOString();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'Transfer not found.');

    const d = snap.data() || {};
    if (!ownerAllowed(uid, d) && !authz.isAdmin(req.auth)) {
      fail('permission-denied', 'Only the transfer owner may issue tokens.');
    }
    if (d.status !== 'awaiting_pickup') {
      fail('failed-precondition', 'Transfer is not awaiting pickup.');
    }
    if (d.pickupTokenHash || d.deliveryTokenHash ||
        d.pickupToken || d.deliveryToken) {
      fail('already-exists', 'Transfer tokens have already been issued.');
    }

    tx.update(ref, {
      pickupTokenHash: tokenHash('pickup', pickupToken),
      deliveryTokenHash: tokenHash('delivery', deliveryToken),
      tokenExpiresAt: expiresAt,
      tokensIssuedAt: new Date().toISOString()
    });
  });

  return { pickupToken, deliveryToken, tokenExpiresAt: expiresAt };
});

exports.stockTransferTokenInspect = onCall(async (req) => {
  const uid = uidOf(req);
  const token = cleanToken(req.data && req.data.token);
  if (!token || token.length > 100) {
    return { found: false };
  }

  for (const kind of ['pickup', 'delivery']) {
    const hashField = kind + 'TokenHash';
    const legacyField = kind + 'Token';
    const expectedHash = tokenHash(kind, token);

    const hashed = await db.collection('stock_transfers')
      .where(hashField, '==', expectedHash).limit(2).get();

    if (!hashed.empty) {
      const doc = hashed.docs[0];
      const d = doc.data() || {};
      const expectedStatus = kind === 'pickup' ? 'awaiting_pickup' : 'in_transit';

      const resumableDelivery = kind === 'delivery'
        && d.status === 'completing'
        && d.redeemedBy === uid;
      if (d.status !== expectedStatus && !resumableDelivery) return { found: false };
      if (!hashTokenValid(d)) fail('failed-precondition', 'Token expired or legacy token age limit exceeded.');

      return { found: true, kind, transferId: doc.id };
    }

    const legacy = await db.collection('stock_transfers')
      .where(legacyField, '==', token).limit(2).get();

    if (!legacy.empty) {
      const doc = legacy.docs[0];
      const d = doc.data() || {};
      const expectedStatus = kind === 'pickup' ? 'awaiting_pickup' : 'in_transit';

      if (d.status !== expectedStatus || d[legacyField] === 'USED') {
        continue;
      }
      if (!legacyAllowed(d)) {
        fail('failed-precondition', 'Legacy token expired.');
      }

      return { found: true, kind, transferId: doc.id };
    }
  }

  return { found: false };
});

exports.stockTransferTokenRedeem = onCall(async (req) => {
  const uid = uidOf(req);
  const transferId = String(req.data && req.data.transferId || '').trim();
  const kind = String(req.data && req.data.kind || '');
  const token = cleanToken(req.data && req.data.token);

  if (!transferId || !['pickup', 'delivery'].includes(kind) ||
      !token || token.length > 100) {
    fail('invalid-argument', 'Invalid redemption request.');
  }

  const ref = db.collection('stock_transfers').doc(transferId);
  const hashField = kind + 'TokenHash';
  const legacyField = kind + 'Token';
  const usedField = kind + 'TokenUsedAt';
  const expectedStatus = kind === 'pickup' ? 'awaiting_pickup' : 'in_transit';
  const nextStatus = kind === 'pickup' ? 'in_transit' : 'completing';
  const candidateHash = tokenHash(kind, token);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'Transfer not found.');

    const d = snap.data() || {};

    if (kind === 'delivery' && d.status === 'completing' && d.redeemedBy === uid) {
      if (d[hashField]) {
        if (!sameHash(d[hashField], candidateHash)) fail('permission-denied', 'Invalid token.');
        if (!hashTokenValid(d)) fail('failed-precondition', 'Token expired or legacy token age limit exceeded.');
      } else {
        if (cleanToken(d[legacyField]) !== token || token === 'USED') fail('permission-denied', 'Invalid token.');
        if (!legacyAllowed(d)) fail('failed-precondition', 'Legacy token expired.');
      }
      return { already: true, status: 'completing', transferId };
    }

    if (d.status !== expectedStatus || d[usedField]) {
      fail('failed-precondition', 'Token already used or transfer stage changed.');
    }

    const hashed = !!d[hashField];
    if (hashed) {
      if (!sameHash(d[hashField], candidateHash)) {
        fail('permission-denied', 'Invalid token.');
      }
      if (!hashTokenValid(d)) fail('failed-precondition', 'Token expired or legacy token age limit exceeded.');
    } else {
      if (cleanToken(d[legacyField]) !== token || token === 'USED') {
        fail('permission-denied', 'Invalid token.');
      }
      if (!legacyAllowed(d)) fail('failed-precondition', 'Legacy token expired.');
    }

    const now = new Date().toISOString();
    const update = {
      status: nextStatus,
      [usedField]: now
    };

    if (!hashed) update[legacyField] = 'USED';

    if (kind === 'delivery') {
      update.redeemedBy = uid;
      update.deliveryRedeemedBy = uid;
    } else {
      update.pickupRedeemedBy = uid;
      update.pickedUpBy = uid;
      update.pickedUpAt = now;
    }

    tx.update(ref, update);
    return { status: nextStatus, transferId };
  });
});

exports.stockTransferFinalize = onCall(async (req) => {
  const uid = uidOf(req);
  const transferId = String(req.data && req.data.transferId || '').trim();
  if (!transferId || transferId.length > 180) {
    fail('invalid-argument', 'Invalid transferId.');
  }

  const ref = db.collection('stock_transfers').doc(transferId);
  const movementRef = db.collection('inventory_movements')
    .doc('adjust_onboarding-receive-' + transferId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'Transfer not found.');

    const d = snap.data() || {};
    if (d.status === 'completed') return { already: true, status: 'completed' };
    if (d.status !== 'completing') {
      fail('failed-precondition', 'Transfer is not ready to finalize.');
    }
    if (d.redeemedBy !== uid) {
      fail('permission-denied', 'Only the delivery-token redeemer may finalize.');
    }

    const movementSnap = await tx.get(movementRef);
    if (!movementSnap.exists) {
      fail('failed-precondition', 'Destination inventory credit is missing.');
    }

    const m = movementSnap.data() || {};
    const qty = Number(d.quantity);
    const credited = Number(m.quantity);

    const valid =
      m.source === 'ONBOARDING_TRANSFER' &&
      m.movementType === 'TRANSFER' &&
      m.type === 'TRANSFER' &&
      m.productId === d.productId &&
      Number.isFinite(qty) && qty > 0 &&
      credited === qty &&
      m.actorUid === uid &&
      m.createdBy === uid &&
      m.ownerUid === d.shopOwnerId;

    if (!valid) {
      fail('failed-precondition', 'Destination inventory credit does not match this transfer.');
    }

    tx.update(ref, {
      status: 'completed',
      completedAt: new Date().toISOString()
    });

    return { status: 'completed', transferId };
  });
});
