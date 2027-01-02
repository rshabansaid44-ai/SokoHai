/* R-09 (R17 Owner decision 2026-12-31): Firestore Rules allow an order PARTY to write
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
const U = { buyer: 'buyer_' + suffix, seller: 'seller_' + suffix, other: 'other_' + suffix, courier: 'courier_' + suffix };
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
const T = { buyer: token(U.buyer), seller: token(U.seller), other: token(U.other), courier: token(U.courier) };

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

// ---- fixtures (admin SDK, local emulator only; ppinit mirrors pesapalCheckout's server record) ----
await db.collection('escrow_holds').doc('ppinit_' + REF_OWN).set({ kind: 'pesapal_init', uid: U.buyer, merchantReference: REF_OWN, amount: 5000 });
await db.collection('escrow_holds').doc('ppinit_' + REF_OTHER).set({ kind: 'pesapal_init', uid: U.other, merchantReference: REF_OTHER, amount: 5000 });
await db.collection('escrow_holds').doc('ppinit_' + REF_PAID).set({ kind: 'pesapal_init', uid: U.buyer, merchantReference: REF_PAID, amount: 5000 });
const O = { unpaid: 'ord_unpaid_' + suffix, paid: 'ord_paid_' + suffix };
const orderBase = { buyerId: U.buyer, sellerId: U.seller, amount: 5000, unitPrice: 5000, quantity: 1 };
await db.collection('orders').doc(O.unpaid).set({ ...orderBase, status: 'payment_pending', paymentStatus: 'pending', paymentVerified: false });
await db.collection('orders').doc(O.paid).set({ ...orderBase, status: 'held', paymentStatus: 'paid', paymentVerified: true, paymentRef: REF_PAID, transactionId: REF_PAID });

const results = [];
function check(name, actual, expected) {
    const pass = actual === expected;
    results.push({ name, pass });
    console.log((pass ? 'PASS ' : 'FAIL ') + name + ' (' + actual + (pass ? '' : ', expected ' + expected) + ')');
}
const OK = 200, DENY = 403;
const ordPath = (id) => 'orders/' + id;

// ---- A. update by a party (the seller or another user writing a reference they do not own) ----
check('A1 seller writes paymentRef=<buyer-owned ref> on an unpaid order -> DENY',
    await write('patch', ordPath(O.unpaid), T.seller, { paymentRef: REF_OWN }, ['paymentRef']), DENY);
check('A2 other user writes paymentRef=<other-owned ref> on buyer order -> DENY',
    await write('patch', ordPath(O.unpaid), T.other, { paymentRef: REF_OTHER }, ['paymentRef']), DENY);
check('A3 buyer writes paymentRef=<other user ppinit> -> DENY',
    await write('patch', ordPath(O.unpaid), T.buyer, { paymentRef: REF_OTHER }, ['paymentRef']), DENY);
check('A4 buyer writes paymentRef/transactionId on an ALREADY PAID order -> DENY',
    await write('patch', ordPath(O.paid), T.buyer, { paymentRef: REF_OWN, transactionId: REF_OWN }, ['paymentRef', 'transactionId']), DENY);
check('A5 buyer writes transactionId=<arbitrary string> with own ref -> DENY',
    await write('patch', ordPath(O.unpaid), T.buyer, { paymentRef: REF_OWN, transactionId: 'ZZ_NOT_OWNED' }, ['paymentRef', 'transactionId']), DENY);
check('A6 buyer writes paymentRef=WLT_ (wallet reference) -> DENY (control: already denied)',
    await write('patch', ordPath(O.unpaid), T.buyer, { paymentRef: 'WLT_' + suffix }, ['paymentRef']), DENY);
check('A7 courier writes paymentRef on an unpaid order -> DENY',
    await write('patch', ordPath(O.unpaid), T.courier, { paymentRef: REF_OWN }, ['paymentRef']), DENY);

// ---- B. legitimate checkout linkage (must keep working) ----
check('B1 buyer links OWN ppinit ref + transactionId on own UNPAID order -> ALLOW (checkout linkage)',
    await write('patch', ordPath(O.unpaid), T.buyer, { paymentRef: REF_OWN, transactionId: REF_OWN }, ['paymentRef', 'transactionId']), OK);
check('B2 buyer normal update (status/field not payment) on unpaid order -> ALLOW (control)',
    await write('patch', ordPath(O.unpaid), T.buyer, { note: 'ok' }, ['note']), OK);

// ---- C. create with a payment reference ----
const newOwn = 'ord_new_own_' + suffix, newOther = 'ord_new_oth_' + suffix;
check('C1 buyer creates order with OWN ppinit ref -> ALLOW (checkout create)',
    await write('create', 'orders/' + newOwn, T.buyer, { ...orderBase, status: 'payment_pending', paymentStatus: 'pending', paymentVerified: false, paymentRef: REF_OWN, transactionId: REF_OWN }, null), OK);
check('C2 buyer creates order with OTHER user ppinit ref -> DENY',
    await write('create', 'orders/' + newOther, T.buyer, { ...orderBase, status: 'payment_pending', paymentStatus: 'pending', paymentVerified: false, paymentRef: REF_OTHER }, null), DENY);

const pass = results.filter((r) => r.pass).length;
console.log('\nRULES R-09 MATRIX: ' + pass + ' pass, ' + (results.length - pass) + ' fail of ' + results.length);
process.exit(pass === results.length ? 0 : 1);
