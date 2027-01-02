/* R-10 rules (R17 Owner decision 2026-12-31): stock_transfers token/status fields must be server-only.
 * (Header below is the shared emulator REST harness.) Original R-09 note: Firestore Rules allow an order PARTY to write
 * paymentRef / transactionId on an order. Settlement finds orders by `where('paymentRef','==',ref)`,
 * so a party-written reference can attach an order to a payment it does not belong to.
 * This test is an emulator-only allow/deny matrix with valid fixtures:
 *   - ppinit_<ref> records are written by the admin SDK (as pesapalCheckout does on the server);
 *   - the browser calls are REST requests with the real rules loaded into the emulator.
 * Expected: DENY where the client writes a payment reference it does not own, or writes to a paid order;
 *           ALLOW the legitimate checkout linkage (own ppinit ref, unpaid order, buyer only).
 * Run (emulator only, never production):
 *   XDG_CONFIG_HOME=/tmp/skh-firebase-config npx firebase emulators:exec --only firestore,auth \
 *     --project demo-sokohai "node tools/test_r17_fix_orders_paymentref_rules.mjs"
 * RULES_FILE=<path> selects another rules file (used to prove FAIL on the original rules). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is required; run only in the local emulator');
const project = 'demo-sokohai';
const base = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
const admin = require('../functions/node_modules/firebase-admin');
if (!admin.apps.length) admin.initializeApp({ projectId: project });
const db = admin.firestore();
const rulesPath = process.env.RULES_FILE || new URL('../firestore.rules', import.meta.url);
const rules = fs.readFileSync(rulesPath, 'utf8');
const loaded = await fetch(`http://${host}/emulator/v1/projects/${project}:securityRules`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: rules }] } })
});
assert.ok(loaded.ok, 'rules load ' + loaded.status);
console.log('rules loaded from ' + (process.env.RULES_FILE || 'firestore.rules'));

const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const U = { buyer: 'buyer_' + suffix, seller: 'seller_' + suffix, other: 'other_' + suffix, courier: 'courier_' + suffix, driver: 'driver_' + suffix };
const REF_OWN = 'SKH_OWN_' + suffix;     // ppinit owned by buyer
const REF_OTHER = 'SKH_OTH_' + suffix;   // ppinit owned by another user
const REF_PAID = 'SKH_PAID_' + suffix;   // ppinit owned by buyer, used by the already-paid order

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(uid) {
    const now = Math.floor(Date.now() / 1000);
    return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({
        iss: 'https://securetoken.google.com/' + project, aud: project, auth_time: now,
        user_id: uid, sub: uid, iat: now, exp: now + 3600,
        firebase: { identities: {}, sign_in_provider: 'password' }
    }) + '.';
}
const T = { buyer: token(U.buyer), seller: token(U.seller), other: token(U.other), courier: token(U.courier), driver: token(U.driver) };

function enc(value) {
    if (value === null) return { nullValue: null };
    if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    if (typeof value === 'boolean') return { booleanValue: value };
    if (typeof value === 'string') return { stringValue: value };
    if (Array.isArray(value)) return { arrayValue: { values: value.map(enc) } };
    return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, enc(v)])) } };
}
const fields = (object) => Object.fromEntries(Object.entries(object).map(([k, v]) => [k, enc(v)]));
// PATCH with updateMask (update), POST for create. Returns HTTP status.
async function write(method, path, tok, data, mask) {
    const q = mask && mask.length ? '?' + mask.map((m) => 'updateMask.fieldPaths=' + encodeURIComponent(m)).join('&') : '';
    const url = base + '/' + path + q;
    const body = { fields: fields(data) };
    const r = method === 'create'
        ? await fetch(base + '/' + path.split('/').slice(0, -1).join('/') + '?documentId=' + path.split('/').pop(), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) })
        : await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) });
    return r.status;
}

// ---- fixtures: a shop-owned transfer in the NEW shape (no token fields) and a driver assigned to it
const TR = 'st_rules_' + suffix;
await db.collection('stock_transfers').doc(TR).set({ transferId: TR, shopOwnerId: U.seller, driverId: U.driver, productId: 'p1', productName: 'Sugar',
    quantity: 3, sourceBranch: 'HQ', destBranch: 'Tawi B', status: 'awaiting_pickup', pickupTokenHash: 'h1', deliveryTokenHash: 'h2', createdAt: new Date().toISOString() });
const TRP = 'st_plain_' + suffix;
const results = [];
function check(name, actual, expected) {
    const pass = actual === expected;
    results.push({ name, pass });
    console.log((pass ? 'PASS ' : 'FAIL ') + name + ' (' + actual + (pass ? '' : ', expected ' + expected) + ')');
}
const OK = 200, DENY = 403;
const path = (id) => 'stock_transfers/' + id;

// ---- A. create: client may not write token material or a non-initial status
check('A1 owner creates transfer WITH plaintext pickupToken -> DENY',
    await write('create', path(TRP), T.seller, { transferId: TRP, shopOwnerId: U.seller, productId: 'p1', quantity: 1, status: 'awaiting_pickup', pickupToken: 'PT-PLAIN0001' }, null), DENY);
check('A2 owner creates transfer WITHOUT token fields (new flow) -> ALLOW (control)',
    await write('create', path(TRP + '_ok'), T.seller, { transferId: TRP + '_ok', shopOwnerId: U.seller, productId: 'p1', quantity: 1, status: 'awaiting_pickup' }, null), OK);
check('A3 owner creates transfer already "completed" -> DENY',
    await write('create', path(TRP + '_done'), T.seller, { transferId: TRP + '_done', shopOwnerId: U.seller, productId: 'p1', quantity: 1, status: 'completed' }, null), DENY);

// ---- B. update: status and token/hash fields are server-only
check('B1 owner sets status=completed directly -> DENY',
    await write('patch', path(TR), T.seller, { status: 'completed' }, ['status']), DENY);
check('B2 driver sets status=in_transit directly -> DENY',
    await write('patch', path(TR), T.driver, { status: 'in_transit' }, ['status']), DENY);
check('B3 owner rewrites pickupTokenHash -> DENY',
    await write('patch', path(TR), T.seller, { pickupTokenHash: 'attacker' }, ['pickupTokenHash']), DENY);
check('B4 driver writes deliveryToken plaintext -> DENY',
    await write('patch', path(TR), T.driver, { deliveryToken: 'DT-X' }, ['deliveryToken']), DENY);
check('B5 owner rewrites tokenExpiresAt (extend expiry) -> DENY',
    await write('patch', path(TR), T.seller, { tokenExpiresAt: '2099-01-01T00:00:00.000Z' }, ['tokenExpiresAt']), DENY);
check('B6 owner updates a non-security field (productName) -> ALLOW (control)',
    await write('patch', path(TR), T.seller, { productName: 'Sugar 2kg' }, ['productName']), OK);
check('B7 stranger updates transfer -> DENY (control)',
    await write('patch', path(TR), T.other, { productName: 'x' }, ['productName']), DENY);

const pass = results.filter((r) => r.pass).length;
console.log('\nRULES R-10 MATRIX: ' + pass + ' pass, ' + (results.length - pass) + ' fail of ' + results.length);
process.exit(pass === results.length ? 0 : 1);
