/* R-10 (R17 Owner decision 2026-12-31): stock-transfer pickup/delivery tokens.
 * Behaviour under test (server callables in functions/index.js, emulator Firestore):
 *   issue      - server-generated tokens, returned once, stored ONLY as hashes, with expiry;
 *   inspect    - read-only lookup by token (no consumption);
 *   redeem     - one-time use, expiry, transfer BINDING (token must match the record it names);
 *   finalize   - completing -> completed by the redeemer only;
 *   legacy     - transfers issued before R-10 (plaintext, no hash) keep working and are consumed once.
 * Fixtures are valid transfer records; tokens are never printed.
 * Run (emulator only, never production):
 *   XDG_CONFIG_HOME=/tmp/skh-firebase-config npx firebase emulators:exec --only firestore,auth \
 *     --project demo-sokohai "node tools/test_r17_fix_stock_transfer_tokens.mjs" */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is required; emulator only');
const fns = require('../functions/index.js');
const admin = require('../functions/node_modules/firebase-admin');
if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-sokohai' });
const db = admin.firestore();

const RUN = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const O = 'own_' + RUN, D = 'drv_' + RUN, X = 'oth_' + RUN;
const authOf = (uid) => ({ uid, token: { uid, email: uid + '@t.test', email_verified: true } });
const results = [];
async function run(name, fn) {
    try { const d = await fn(); results.push({ name, pass: true }); console.log('PASS ' + name + (d ? '  [' + d + ']' : '')); }
    catch (e) { results.push({ name, pass: false }); console.log('FAIL ' + name + '\n     ' + String((e && e.message) || e).slice(0, 300)); }
}
async function call(name, uid, data) {
    const fn = fns[name];
    if (typeof fn !== 'function' || !fn.run) throw new Error('callable ' + name + ' is not exported');
    try { return { ok: true, data: await fn.run({ data: data || {}, auth: authOf(uid), rawRequest: { headers: {} }, acceptsStreaming: false }) }; }
    catch (e) { return { ok: false, code: e && e.code, message: e && e.message }; }
}
async function mkTransfer(id, extra) {
    await db.doc('stock_transfers/' + id).set(Object.assign({
        transferId: id, shopOwnerId: O, productId: 'p_' + RUN, productName: 'Sugar', quantity: 3,
        sourceBranch: 'HQ', destBranch: 'Tawi B', status: 'awaiting_pickup', createdAt: new Date().toISOString()
    }, extra || {}));
}
const readT = async (id) => (await db.doc('stock_transfers/' + id).get()).data() || {};

const A = 'stA_' + RUN, B = 'stB_' + RUN, C = 'stC_' + RUN, L = 'stL_' + RUN;
// Fixture shape for new transfers = what the browser writes AFTER R-10 (no token fields).
await mkTransfer(A);
await mkTransfer(B);
await mkTransfer(C);
// Legacy shape = a transfer created before R-10 with plaintext tokens.
await mkTransfer(L, { pickupToken: 'PT-LEG' + RUN.slice(-6).toUpperCase(), deliveryToken: 'DT-LEG' + RUN.slice(-6).toUpperCase() });
const legacyPk = (await readT(L)).pickupToken;
const legacyDk = (await readT(L)).deliveryToken;

let tok = {};

await run('S1 owner issues tokens: returned once, stored as hashes only, with expiry, no plaintext in the record', async () => {
    const r = await call('stockTransferIssueTokens', O, { transferId: A });
    assert.ok(r.ok, 'issue ok: ' + r.code + ' ' + r.message);
    assert.match(r.data.pickupToken, /^PT-[0-9A-F]{16}$/);
    assert.match(r.data.deliveryToken, /^DT-[0-9A-F]{16}$/);
    tok.A_pk = r.data.pickupToken; tok.A_dk = r.data.deliveryToken;
    const d = await readT(A);
    assert.ok(d.pickupTokenHash && d.deliveryTokenHash, 'hashes stored');
    assert.equal(d.pickupToken, undefined, 'no plaintext pickupToken stored');
    assert.equal(d.deliveryToken, undefined, 'no plaintext deliveryToken stored');
    assert.ok(!JSON.stringify(d).includes(tok.A_pk) && !JSON.stringify(d).includes(tok.A_dk), 'plaintext absent from whole record');
    assert.ok(Date.parse(d.tokenExpiresAt) > Date.now() + 60 * 60 * 1000, 'expires in the future');
    return 'expiresAt set';
});

await run('S2 a stranger cannot issue tokens for someone else\'s transfer', async () => {
    await mkTransfer('stX_' + RUN);
    const r = await call('stockTransferIssueTokens', X, { transferId: 'stX_' + RUN });
    assert.equal(r.ok, false); assert.equal(r.code, 'permission-denied', 'got ' + r.code);
    assert.equal((await readT('stX_' + RUN)).pickupTokenHash, undefined, 'nothing stored');
});

await run('S3 issuing twice is refused; first tokens stay valid (no silent re-issue)', async () => {
    const r = await call('stockTransferIssueTokens', O, { transferId: A });
    assert.equal(r.ok, false); assert.equal(r.code, 'already-exists', 'got ' + r.code);
    const i = await call('stockTransferTokenInspect', O, { token: tok.A_pk });
    assert.ok(i.ok && i.data.kind === 'pickup', 'original token still valid');
});

await run('S4 inspect: right token identifies the transfer (read-only); wrong token -> not_found', async () => {
    const ok = await call('stockTransferTokenInspect', D, { token: tok.A_pk });
    assert.ok(ok.ok && ok.data.found === true && ok.data.kind === 'pickup' && ok.data.transferId === A, 'pickup inspect');
    assert.equal(ok.data.pickupToken, undefined); assert.equal(ok.data.deliveryTokenHash, undefined, 'no internal fields');
    const bad = await call('stockTransferTokenInspect', D, { token: 'PT-0000000000000000' });
    assert.ok(bad.ok && bad.data.found === false, 'not found: ' + JSON.stringify(bad));
    const still = await readT(A);
    assert.equal(still.status, 'awaiting_pickup', 'inspect did not consume');
});

await run('S5 redeem pickup (bound to transfer A) -> in_transit, one-time use recorded', async () => {
    const r = await call('stockTransferTokenRedeem', D, { transferId: A, kind: 'pickup', token: tok.A_pk });
    assert.ok(r.ok, 'redeem ok: ' + r.code + ' ' + r.message);
    const d = await readT(A);
    assert.equal(d.status, 'in_transit');
    assert.ok(d.pickupTokenUsedAt, 'used marker set');
});

await run('S6 replay of the same pickup token is refused', async () => {
    const r = await call('stockTransferTokenRedeem', D, { transferId: A, kind: 'pickup', token: tok.A_pk });
    assert.equal(r.ok, false, 'replay must be refused');
    assert.equal((await readT(A)).status, 'in_transit');
});

await run('S7 binding: a token of transfer A cannot redeem transfer B, and B\'s token cannot redeem A', async () => {
    const rb = await call('stockTransferIssueTokens', O, { transferId: B });
    assert.ok(rb.ok, 'issue B');
    tok.B_pk = rb.data.pickupToken; tok.B_dk = rb.data.deliveryToken;
    const r1 = await call('stockTransferTokenRedeem', D, { transferId: B, kind: 'pickup', token: tok.A_pk });
    assert.equal(r1.ok, false, 'A token must not redeem B');
    assert.equal((await readT(B)).status, 'awaiting_pickup', 'B untouched');
    const r2 = await call('stockTransferTokenRedeem', D, { transferId: A, kind: 'delivery', token: tok.B_dk });
    assert.equal(r2.ok, false, 'B delivery token must not redeem A');
});

await run('S8 expiry: an expired token is refused with "expired" and nothing moves', async () => {
    const rc = await call('stockTransferIssueTokens', O, { transferId: C });
    assert.ok(rc.ok, 'issue C');
    await db.doc('stock_transfers/' + C).update({ tokenExpiresAt: new Date(Date.now() - 1000).toISOString() });
    const r = await call('stockTransferTokenRedeem', D, { transferId: C, kind: 'pickup', token: rc.data.pickupToken });
    assert.equal(r.ok, false); assert.match(String(r.message), /expired/i, 'got ' + r.message);
    assert.equal((await readT(C)).status, 'awaiting_pickup');
});

await run('S9 delivery: redeem -> completing; only the redeemer finalizes; replay refused', async () => {
    const i = await call('stockTransferTokenInspect', X, { token: tok.A_dk });
    assert.ok(i.ok && i.data.kind === 'delivery' && i.data.transferId === A, 'delivery inspect');
    const r = await call('stockTransferTokenRedeem', D, { transferId: A, kind: 'delivery', token: tok.A_dk });
    assert.ok(r.ok, 'delivery redeem ok: ' + r.code + ' ' + r.message);
    assert.equal((await readT(A)).status, 'completing');
    const other = await call('stockTransferFinalize', X, { transferId: A });
    assert.equal(other.ok, false, 'a stranger cannot finalize');
    // [R7 D1] finalize needs the verified destination credit: without it the redeemer is refused.
    const early = await call('stockTransferFinalize', D, { transferId: A });
    assert.equal(early.ok, false, 'finalize without destination credit must be refused');
    assert.equal((await readT(A)).status, 'completing', 'still completing without credit');
    // Fixture: the product/business scope is not set up in this suite, so the inbound TRANSFER
    // movement is written directly with the shape inventoryAdjust writes (same key, same actor).
    await db.doc('inventory_movements/adjust_onboarding-receive-' + A).set({
        movementId: 'adjust_onboarding-receive-' + A, type: 'TRANSFER', movementType: 'TRANSFER',
        source: 'ONBOARDING_TRANSFER', productId: 'p_' + RUN, quantity: 3, actorUid: D, createdBy: D, ownerUid: O,
        createdAt: new Date().toISOString() });
    const fin = await call('stockTransferFinalize', D, { transferId: A });
    assert.ok(fin.ok, 'redeemer finalizes: ' + fin.code);
    assert.equal((await readT(A)).status, 'completed');
    const replay = await call('stockTransferTokenRedeem', D, { transferId: A, kind: 'delivery', token: tok.A_dk });
    assert.equal(replay.ok, false, 'delivery replay refused');
});

await run('S10 legacy transfer (plaintext tokens, issued before R-10) still works and is consumed once', async () => {
    const i = await call('stockTransferTokenInspect', D, { token: legacyPk });
    assert.ok(i.ok && i.data.kind === 'pickup' && i.data.transferId === L, 'legacy inspect');
    const r = await call('stockTransferTokenRedeem', D, { transferId: L, kind: 'pickup', token: legacyPk });
    assert.ok(r.ok, 'legacy redeem ok: ' + r.code + ' ' + r.message);
    const d = await readT(L);
    assert.equal(d.status, 'in_transit');
    assert.equal(d.pickupToken, 'USED', 'legacy plaintext replaced by USED on consumption');
    const replay = await call('stockTransferTokenRedeem', D, { transferId: L, kind: 'pickup', token: legacyPk });
    assert.equal(replay.ok, false, 'legacy replay refused');
    assert.ok(legacyDk, 'legacy delivery token existed (not invalidated by pickup)');
});

const passed = results.filter((r) => r.pass).length;
console.log('\nR-10 STOCK TRANSFER TOKENS: ' + passed + ' pass, ' + (results.length - passed) + ' fail of ' + results.length);
process.exit(passed === results.length ? 0 : 1);
