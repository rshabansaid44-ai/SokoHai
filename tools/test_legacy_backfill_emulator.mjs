#!/usr/bin/env node
/* R6 emulator proof for tools/legacy_orders_sellerid_backfill.mjs.
 * Run ONLY under the Firestore emulator:
 *   firebase emulators:exec --only firestore --project demo-sokohai "node tools/test_legacy_backfill_emulator.mjs"
 * Seeds synthetic orders (prefix "bft_") into the emulator, then proves:
 *   1. dry-run writes nothing and reports the expected classes
 *   2. apply writes sellerId ONLY for the single-legacy-owner orders
 *   3. REVIEW / CANONICAL_CONFLICT / SKIP orders are byte-for-byte unchanged
 *   4. a second apply is a no-op (idempotent)
 *   5. after apply, every backfilled order is SKIP_CANONICAL and keeps its legacy field
 * Uses firebase-admin from functions/node_modules (CJS, honours FIRESTORE_EMULATOR_HOST).
 * Refuses to run without the emulator host. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.log('BLOCKED: FIRESTORE_EMULATOR_HOST not set. Run under firebase emulators:exec. Not a PASS.');
    process.exit(3);
}
const admin = require(path.join(ROOT, 'functions/node_modules/firebase-admin'));
if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-sokohai' });
const db = admin.firestore();
const { run, classifyOrder } = await import(pathToFileURL(path.join(ROOT, 'tools/legacy_orders_sellerid_backfill.mjs')).href);

const P = 'bft_';
const SELLER = 'SELLER_ABC123', OTHER = 'OTHER_XYZ789', BUYER = 'BUYER_123456';
const fixtures = {
    // expected classes
    bft_01_single_sellerUid: { data: { sellerUid: SELLER, buyerId: BUYER, total: 100 }, want: 'BACKFILL', value: SELLER },
    bft_02_single_ownerId:   { data: { ownerId: OTHER, buyerId: BUYER, total: 200 }, want: 'BACKFILL', value: OTHER },
    bft_03_two_owners:       { data: { sellerUid: SELLER, ownerId: OTHER, buyerId: BUYER }, want: 'REVIEW', reason: 'multiple_legacy_owners' },
    bft_04_email_as_owner:   { data: { sellerUid: 'someone@example.com', buyerId: BUYER }, want: 'REVIEW', reason: 'email_is_not_ownership' },
    bft_05_buyer_is_seller:  { data: { sellerUid: BUYER, buyerId: BUYER }, want: 'REVIEW', reason: 'buyer_is_seller' },
    bft_06_canonical_ok:     { data: { sellerId: SELLER, sellerUid: SELLER, buyerId: BUYER }, want: 'SKIP_CANONICAL' },
    bft_07_canonical_conflict: { data: { sellerId: SELLER, sellerUid: OTHER, buyerId: BUYER }, want: 'CANONICAL_CONFLICT' },
    bft_08_no_legacy:        { data: { buyerId: BUYER, total: 5 }, want: 'SKIP_NO_LEGACY' },
};

let pass = 0, fail = 0;
const results = [];
function check(name, fn) {
    try { fn(); pass++; results.push('PASS  ' + name); }
    catch (e) { fail++; results.push('FAIL  ' + name + ' :: ' + (e && e.message ? e.message.split('\n')[0] : e)); }
}
const tmpReport = path.join(os.tmpdir(), 'bft_report_' + process.pid + '.json');

async function snapshot() {
    const out = {};
    const snap = await db.collection('orders').get();
    for (const d of snap.docs) if (d.id.startsWith(P)) out[d.id] = d.data();
    return out;
}

async function main() {
    // clean any leftovers of this prefix, then seed
    const old = await db.collection('orders').get();
    await Promise.all(old.docs.filter((d) => d.id.startsWith(P)).map((d) => d.ref.delete()));
    await Promise.all(Object.entries(fixtures).map(([id, f]) => db.collection('orders').doc(id).set(f.data)));

    // classifier agrees with the expectation for every fixture
    for (const [id, f] of Object.entries(fixtures)) {
        check(`classifier ${id} -> ${f.want}`, () => {
            const c = classifyOrder(f.data);
            assert.equal(c.action, f.want, `got ${c.action}`);
            if (f.reason) assert.equal(c.reason, f.reason);
            if (f.value) assert.equal(c.value, f.value);
        });
    }

    const before = await snapshot();

    // 1. dry run: no writes
    const dry = await run({ apply: false, report: tmpReport, idPrefix: P, project: 'demo-sokohai', confirmProject: '', selfTest: false, limit: Infinity });
    const afterDry = await snapshot();
    check('dry-run writes nothing', () => assert.deepEqual(afterDry, before));
    check('dry-run counts: 8 scanned, 2 BACKFILL, 2 REVIEW-or-conflict classes as expected', () => {
        assert.equal(dry.counts.scanned, 8, JSON.stringify(dry.counts));
        assert.equal(dry.counts.BACKFILL, 2, JSON.stringify(dry.counts));
        assert.equal(dry.counts.REVIEW, 3, JSON.stringify(dry.counts));
        assert.equal(dry.counts.CANONICAL_CONFLICT, 1, JSON.stringify(dry.counts));
        assert.equal(dry.counts.SKIP_CANONICAL, 1, JSON.stringify(dry.counts));
        assert.equal(dry.counts.SKIP_NO_LEGACY, 1, JSON.stringify(dry.counts));
        assert.equal(dry.counts.written, 0);
    });
    check('dry-run report file written with mode DRY_RUN and emulator=true', () => {
        const r = JSON.parse(fs.readFileSync(tmpReport, 'utf8'));
        assert.equal(r.mode, 'DRY_RUN'); assert.equal(r.emulator, true);
    });

    // 2. apply
    const applied = await run({ apply: true, report: tmpReport, idPrefix: P, project: 'demo-sokohai', confirmProject: '', selfTest: false, limit: Infinity });
    check('apply writes exactly 2 orders', () => assert.equal(applied.counts.written, 2, JSON.stringify(applied.counts)));
    const after = await snapshot();
    check('bft_01 gains sellerId = sellerUid and a backfill marker', () => {
        const d = after.bft_01_single_sellerUid;
        assert.equal(d.sellerId, SELLER);
        assert.equal(d.sellerIdBackfill.source, 'sellerUid');
        assert.equal(d.sellerIdBackfill.tool, 'legacy_orders_sellerid_backfill@1');
        assert.equal(d.sellerUid, SELLER, 'legacy field must be kept');
    });
    check('bft_02 gains sellerId from ownerId', () => {
        const d = after.bft_02_single_ownerId;
        assert.equal(d.sellerId, OTHER);
        assert.equal(d.sellerIdBackfill.source, 'ownerId');
    });

    // 3. everything else unchanged
    for (const id of Object.keys(fixtures)) {
        if (id === 'bft_01_single_sellerUid' || id === 'bft_02_single_ownerId') continue;
        check(`${id} unchanged by apply`, () => assert.deepEqual(after[id], before[id]));
    }

    // 4. idempotent second apply
    const again = await run({ apply: true, report: tmpReport, idPrefix: P, project: 'demo-sokohai', confirmProject: '', selfTest: false, limit: Infinity });
    check('second apply is a no-op (0 written)', () => assert.equal(again.counts.written, 0, JSON.stringify(again.counts)));
    const again2 = await snapshot();
    check('data identical after second apply', () => assert.deepEqual(again2, after));

    // 5. backfilled orders are now canonical
    check('backfilled orders classify as SKIP_CANONICAL', () => {
        assert.equal(classifyOrder(after.bft_01_single_sellerUid).action, 'SKIP_CANONICAL');
        assert.equal(classifyOrder(after.bft_02_single_ownerId).action, 'SKIP_CANONICAL');
    });

    // seller query on the canonical field now finds the backfilled order (emulator, admin SDK)
    const q = await db.collection('orders').where('sellerId', '==', SELLER).get();
    // bft_07 already stores sellerId = SELLER (its legacy alias conflicts, so the tool reports it and never writes it)
    check('query sellerId == SELLER returns bft_01, bft_06, bft_07 (the rows that hold sellerId = SELLER)', () => {
        const ids = q.docs.map((d) => d.id).filter((id) => id.startsWith(P)).sort();
        const want = ['bft_01_single_sellerUid', 'bft_06_canonical_ok', 'bft_07_canonical_conflict'];
        assert.ok(JSON.stringify(ids) === JSON.stringify(want), 'got [' + ids.join(', ') + ']');
    });

    // cleanup
    await Promise.all(Object.keys(fixtures).map((id) => db.collection('orders').doc(id).delete()));
    try { fs.unlinkSync(tmpReport); } catch (e) {}
}

try {
    await main();
} catch (e) {
    fail++;
    results.push('FAIL  harness :: ' + (e && e.message ? e.message : String(e)));
}
for (const line of results) console.log(line);
console.log(`LEGACY SELLERID BACKFILL (emulator, R6): ${pass} passed, ${fail} failed.`);
console.log(fail ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = fail ? 1 : 0;
process.exit(process.exitCode);
