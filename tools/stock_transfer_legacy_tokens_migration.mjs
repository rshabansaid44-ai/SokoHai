// [R7 D2 2026-12-26] Legacy stock-transfer token migration (plaintext -> sha256 hash).
// Purpose: remove plaintext transfer tokens from Firestore WITHOUT changing what a token allows,
// when it expires, or whether it is consumed.
// Rules (conservative):
//   - Only UNUSED legacy plaintext is migrated: pickupToken (status awaiting_pickup) and
//     deliveryToken (status in_transit), with no existing hash field and value not 'USED'.
//   - The hash is exactly the server hash: sha256('stk|' + kind + '|' + TOKEN_UPPERCASE_TRIMMED).
//   - Expiry fields are NEVER added or changed (no transfer is invalidated by this migration).
//   - Records already consumed ('USED') or already hashed are skipped untouched.
//   - dry-run by default. apply requires a Firestore emulator host: production apply is refused here
//     and needs a separate Owner-approved run.
// Tokens are never returned or logged; the report contains counts only.
import crypto from 'node:crypto';

const KINDS = [
  { kind: 'pickup', status: 'awaiting_pickup', legacy: 'pickupToken', hash: 'pickupTokenHash' },
  { kind: 'delivery', status: 'in_transit', legacy: 'deliveryToken', hash: 'deliveryTokenHash' },
];

export function stkTokenHashFor(kind, token) {
  return crypto.createHash('sha256').update('stk|' + kind + '|' + String(token || '').trim().toUpperCase()).digest('hex');
}

// Pure classifier: returns { action: 'migrate' | 'skip-used' | 'skip-hashed' | 'skip-none' | 'skip-status', ... }
export function classifyLegacyToken(d, spec) {
  const hashed = !!d[spec.hash];
  const raw = d[spec.legacy];
  if (hashed) return { action: 'skip-hashed' };
  if (raw === undefined || raw === null || String(raw).trim() === '') return { action: 'skip-none' };
  if (String(raw).trim().toUpperCase() === 'USED') return { action: 'skip-used' };
  if (d.status !== spec.status) return { action: 'skip-status' };
  return { action: 'migrate' };
}

export async function migrateLegacyStockTokens({ db, admin, apply = false, emulatorHost = process.env.FIRESTORE_EMULATOR_HOST } = {}) {
  if (!db || !admin) throw new Error('db and admin are required');
  if (apply && !emulatorHost) throw new Error('apply refused: emulator only (FIRESTORE_EMULATOR_HOST unset). Production needs a separate Owner-approved run.');
  const report = { mode: apply ? 'apply' : 'dry-run', scanned: 0, wouldMigrate: 0, migrated: 0, skippedUsed: 0, skippedHashed: 0, skippedNone: 0, skippedStatus: 0 };
  const seen = new Set();
  for (const spec of KINDS) {
    const snap = await db.collection('stock_transfers').where('status', '==', spec.status).get();
    for (const doc of snap.docs) {
      if (seen.has(doc.id + ':' + spec.kind)) continue;
      seen.add(doc.id + ':' + spec.kind);
      report.scanned++;
      const cls = classifyLegacyToken(doc.data() || {}, spec);
      if (cls.action === 'skip-used') report.skippedUsed++;
      else if (cls.action === 'skip-hashed') report.skippedHashed++;
      else if (cls.action === 'skip-none') report.skippedNone++;
      else if (cls.action === 'skip-status') report.skippedStatus++;
      if (cls.action !== 'migrate') continue;
      report.wouldMigrate++;
      if (!apply) continue;
      const ref = doc.ref;
      const changed = await db.runTransaction(async (t) => {
        const s = await t.get(ref);
        const d = s.exists ? (s.data() || {}) : {};
        if (classifyLegacyToken(d, spec).action !== 'migrate') return false; // re-checked inside the transaction
        const token = String(d[spec.legacy]).trim().toUpperCase();
        t.update(ref, {
          [spec.hash]: stkTokenHashFor(spec.kind, token),
          [spec.legacy]: admin.firestore.FieldValue.delete(),
          legacyTokenMigratedAt: new Date().toISOString(),
        });
        return true;
      });
      if (changed) report.migrated++; // counted after commit only (transactions may retry)
    }
  }
  return report;
}
