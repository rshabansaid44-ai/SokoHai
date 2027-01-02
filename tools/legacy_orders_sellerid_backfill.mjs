/* R17 / OWNED-DOCS-PAGED migration: legacy order seller backfill.
 *
 * Problem: orders created before `sellerId` was canonical may carry the seller
 * only in a legacy alias (sellerUid | ownerId | ownerUid | uid) with NO
 * `sellerId` field. The canonical reader (rules: canonicalOrderSeller) cannot
 * see those rows, and the legacy alias queries are denied by rules, so the
 * seller's list is incomplete. Rules are NOT loosened here.
 *
 * This tool proposes the minimal, reversible repair: write `sellerId` on rows
 * where exactly ONE valid legacy owner UID exists and nothing conflicts.
 * Everything else goes to a REVIEW list and is left untouched.
 *
 * Rules of the tool:
 *   - Dry-run by default. `--apply` writes only when approved (see below).
 *   - Never deletes. Never overwrites a non-empty `sellerId`. Never edits legacy alias fields.
 *   - Never treats an e-mail address as ownership (identity-recovery rule).
 *   - Idempotent: a second run finds nothing new to write.
 *   - Writes a stamp `sellerIdBackfill` {source, at, tool} for audit.
 *   - Report contains document ids and masked UIDs only (first 6 chars).
 *
 * Approval gates for --apply:
 *   - Emulator: FIRESTORE_EMULATOR_HOST set -> allowed.
 *   - Any non-emulator project: REFUSED in R5 (no env override). Production migration is disabled.
 *
 * Usage:
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 node tools/legacy_orders_sellerid_backfill.mjs [--id-prefix P] [--apply] [--report file.json]
 *   node tools/legacy_orders_sellerid_backfill.mjs --self-test
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const LEGACY_FIELDS = ['sellerUid', 'ownerId', 'ownerUid', 'uid'];
const UID_RE = /^[A-Za-z0-9_-]{6,128}$/;
const TOOL = 'legacy_orders_sellerid_backfill@1';

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** Pure classifier. Returns one of:
 *  SKIP_CANONICAL | SKIP_NO_LEGACY | BACKFILL | REVIEW | CANONICAL_CONFLICT */
export function classifyOrder(data) {
    const d = data || {};
    const sellerId = str(d.sellerId);
    const legacy = LEGACY_FIELDS.map((f) => ({ field: f, value: str(d[f]) })).filter((x) => x.value);
    if (sellerId) {
        // Canonical row. Any legacy alias pointing elsewhere is a data conflict: report, never write.
        const conflict = legacy.some((x) => x.value !== sellerId);
        return { action: conflict ? 'CANONICAL_CONFLICT' : 'SKIP_CANONICAL', reason: conflict ? 'legacy_alias_differs_from_sellerId' : null };
    }
    if (!legacy.length) return { action: 'SKIP_NO_LEGACY', reason: null };
    const distinct = [...new Set(legacy.map((x) => x.value))];
    if (distinct.length > 1) return { action: 'REVIEW', reason: 'multiple_legacy_owners', fields: legacy.map((x) => x.field) };
    const value = distinct[0];
    if (value.includes('@')) return { action: 'REVIEW', reason: 'email_is_not_ownership' };
    if (!UID_RE.test(value)) return { action: 'REVIEW', reason: 'malformed_uid' };
    if (str(d.buyerId) === value) return { action: 'REVIEW', reason: 'buyer_is_seller' };
    return { action: 'BACKFILL', value, source: legacy[0].field, fields: legacy.map((x) => x.field), reason: null };
}

const mask = (v) => (typeof v === 'string' && v.length > 6 ? v.slice(0, 6) + '…' : '(none)');

function parseArgs(argv) {
    const o = { apply: false, report: null, idPrefix: '', project: process.env.GCLOUD_PROJECT || 'demo-sokohai', confirmProject: '', selfTest: false, limit: Infinity };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--apply') o.apply = true;
        else if (a === '--self-test') o.selfTest = true;
        else if (a === '--report') o.report = argv[++i];
        else if (a === '--id-prefix') o.idPrefix = argv[++i] || '';
        else if (a === '--project') o.project = argv[++i];
        else if (a === '--confirm-project') o.confirmProject = argv[++i];
        else if (a === '--limit') o.limit = Number(argv[++i]) || Infinity;
        else throw new Error('unknown argument: ' + a);
    }
    return o;
}

function gateRemote(o, emulator) {
    // [R5] Production migration is DISABLED in this release. Any non-emulator run (dry-run reads included)
    // is refused, whatever environment variables are set. Re-enabling needs a reviewed code change and
    // explicit Owner approval (see RUNBOOK_orders_sellerid_backfill.md).
    if (emulator) return;
    throw new Error('REFUSED (R5): non-emulator run disabled. Production migration and production reads are not allowed in this release.');
}

export async function run(o) {
    const emulator = !!process.env.FIRESTORE_EMULATOR_HOST;
    gateRemote(o, emulator);
    const admin = require('../functions/node_modules/firebase-admin');
    const app = admin.apps.length ? admin.app() : admin.initializeApp({ projectId: o.project });
    const db = admin.firestore(app);
    const FieldValue = admin.firestore.FieldValue;
    const counts = { scanned: 0, SKIP_CANONICAL: 0, SKIP_NO_LEGACY: 0, CANONICAL_CONFLICT: 0, BACKFILL: 0, REVIEW: 0, written: 0 };
    const items = { BACKFILL: [], REVIEW: [], CANONICAL_CONFLICT: [] };
    let last = null;
    const base = () => {
        let q = db.collection('orders').orderBy(admin.firestore.FieldPath.documentId());
        if (o.idPrefix) q = q.where(admin.firestore.FieldPath.documentId(), '>=', o.idPrefix).where(admin.firestore.FieldPath.documentId(), '<', o.idPrefix + '\uf8ff');
        return q;
    };
    for (;;) {
        let q = base().limit(300);
        if (last) q = q.startAfter(last);
        const snap = await q.get();
        if (snap.empty) break;
        for (const doc of snap.docs) {
            if (counts.scanned >= o.limit) break;
            counts.scanned++;
            const c = classifyOrder(doc.data());
            counts[c.action] = (counts[c.action] || 0) + 1;
            if (c.action === 'BACKFILL') {
                items.BACKFILL.push({ id: doc.id, field: c.source, uid: mask(c.value) });
                if (o.apply) {
                    const ok = await db.runTransaction(async (tx) => {
                        const fresh = await tx.get(doc.ref);
                        const again = fresh.exists ? classifyOrder(fresh.data()) : null;
                        if (!again || again.action !== 'BACKFILL' || again.value !== c.value) return false;
                        tx.update(doc.ref, { sellerId: c.value, sellerIdBackfill: { source: c.source, at: FieldValue.serverTimestamp(), tool: TOOL } });
                        return true;
                    });
                    if (ok) counts.written++;
                }
            } else if (c.action === 'REVIEW') {
                items.REVIEW.push({ id: doc.id, reason: c.reason, fields: c.fields || [] });
            } else if (c.action === 'CANONICAL_CONFLICT') {
                items.CANONICAL_CONFLICT.push({ id: doc.id });
            }
        }
        last = snap.docs[snap.docs.length - 1];
        if (counts.scanned >= o.limit) break;
    }
    const report = { tool: TOOL, mode: o.apply ? 'APPLY' : 'DRY_RUN', project: o.project, emulator, idPrefix: o.idPrefix || null, counts, items, generatedAt: new Date().toISOString() };
    if (o.report) fs.writeFileSync(o.report, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ mode: report.mode, counts }));
    return report;
}

function selfTest() {
    const cases = [
        ['canonical', { sellerId: 'SELLER_ABC123', buyerId: 'b' }, 'SKIP_CANONICAL'],
        ['no legacy', { buyerId: 'b' }, 'SKIP_NO_LEGACY'],
        ['legacy only', { sellerUid: 'SELLER_ABC123', buyerId: 'b' }, 'BACKFILL'],
        ['empty canonical + legacy', { sellerId: '', ownerId: 'SELLER_ABC123', buyerId: 'b' }, 'BACKFILL'],
        ['same value twice', { sellerUid: 'SELLER_ABC123', ownerId: 'SELLER_ABC123', buyerId: 'b' }, 'BACKFILL'],
        ['two owners', { sellerUid: 'SELLER_ABC123', ownerId: 'OTHER_XYZ789', buyerId: 'b' }, 'REVIEW'],
        ['email as owner', { sellerUid: 'someone@example.com', buyerId: 'b' }, 'REVIEW'],
        ['malformed', { sellerUid: 'bad uid!', buyerId: 'b' }, 'REVIEW'],
        ['buyer is seller', { sellerUid: 'BUYER_123456', buyerId: 'BUYER_123456' }, 'REVIEW'],
        ['canonical conflict', { sellerId: 'SELLER_ABC123', sellerUid: 'OTHER_XYZ789' }, 'CANONICAL_CONFLICT'],
    ];
    let pass = 0, fail = 0;
    for (const [name, data, want] of cases) {
        const got = classifyOrder(data).action;
        if (got === want) pass++; else { fail++; console.error('FAIL', name, 'want', want, 'got', got); }
    }
    console.log(`BACKFILL CLASSIFIER SELF-TEST: ${pass} pass, ${fail} fail`);
    if (fail) process.exit(1);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
    const o = parseArgs(process.argv.slice(2));
    if (o.selfTest) selfTest();
    else run(o).catch((e) => { console.error(e.message); process.exit(2); });
}
