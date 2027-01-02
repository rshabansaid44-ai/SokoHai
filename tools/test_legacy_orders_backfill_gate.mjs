/* R5: gate test for tools/legacy_orders_sellerid_backfill.mjs. No network, no Firestore.
 * Proves production migration and production reads are refused in every configuration,
 * including when the old approval variables are set. Also proves the classifier still holds. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const TOOL = new URL('./legacy_orders_sellerid_backfill.mjs', import.meta.url).pathname;
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^FIRESTORE_EMULATOR_HOST$|^SKH_ORDERS_BACKFILL/.test(k)));
function run(args, extraEnv = {}) {
    return spawnSync(process.execPath, [TOOL, ...args], { env: Object.assign({}, base, extraEnv), encoding: 'utf8', timeout: 30000 });
}
let pass = 0;
const check = (name, fn) => { fn(); pass++; console.log('  PASS  ' + name); };
check('dry-run against production project is refused (exit 2)', () => {
    const r = run(['--project', 'sokonet-3b847']);
    assert.equal(r.status, 2); assert.match(r.stderr, /REFUSED \(R5\)/);
});
check('apply against production is refused even with the old approval variables set', () => {
    const r = run(['--project', 'sokonet-3b847', '--confirm-project', 'sokonet-3b847', '--apply'],
        { SKH_ORDERS_BACKFILL_APPROVED: 'sokonet-3b847' });
    assert.equal(r.status, 2); assert.match(r.stderr, /REFUSED \(R5\)/);
    assert.ok(!/written|APPLY/.test(r.stdout));
});
check('a non-emulator demo project is also refused (no implicit remote path)', () => {
    const r = run(['--project', 'demo-sokohai']);
    assert.equal(r.status, 2);
});
check('classifier self-test still passes', () => {
    const r = run(['--self-test']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
});
console.log(`BACKFILL GATE (R5): ${pass} passed, 0 failed. Production migration disabled.`);
