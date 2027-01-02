/* R17 preview-host routing check (pure function, no network, no Firebase).
 * Evaluates window.skhResolveFirebaseEnv from js/00-config.js for preview hosts.
 * Policy under review (OWNER DECISION D10): preview hosts (*.arena.site, *.e2b.app) currently resolve to the
 * PRODUCTION Firebase project. This test reports the CURRENT routing and does NOT treat it as acceptable.
 * Exit codes: 0 = preview hosts fail closed (no production), 3 = BLOCKED_OWNER_DECISION (production routing present).
 * It never prints a PASS for the production routing. */
import fs from 'node:fs';
import vm from 'node:vm';
const src = fs.readFileSync(new URL('../js/00-config.js', import.meta.url), 'utf8');
const boot = fs.readFileSync(new URL('../js/app/00-bootstrap.js', import.meta.url), 'utf8');
// Production web config lives in 00-bootstrap.js (skh.firebaseConfig). Read it without printing secrets.
const m = boot.match(/skh\.firebaseConfig = (\{[\s\S]*?\});/);
if (!m) { console.log('BLOCKED: production firebaseConfig literal not found'); process.exit(2); }
const prodCfg = vm.runInNewContext('(' + m[1] + ')', {});
const win = {};
const ctx = { window: win, console };
vm.createContext(ctx);
vm.runInContext(src, ctx);
const resolve = win.skhResolveFirebaseEnv;
if (typeof resolve !== 'function') { console.log('BLOCKED: skhResolveFirebaseEnv not found'); process.exit(2); }
const envs = win.SOKOHAI_CONFIG.FIREBASE_ENVIRONMENTS;
console.log('production projectId (from bootstrap): ' + prodCfg.projectId);
const hosts = ['sandbox-abc123.e2b.app', 'preview-x.arena.site', 'x.e2b.dev', 'y.arena.ai', 'sokohai.com', 'sokohai-staging.netlify.app', 'localhost'];
let prodPreview = 0, failures = 0;
for (const h of hosts) {
    const r = resolve({ hostname: h, emulator: false, productionConfig: prodCfg, environments: envs });
    const isPreview = /\.(e2b\.app|arena\.site|e2b\.dev|arena\.ai)$/.test(h);
    console.log(`${h.padEnd(34)} env=${String(r.env).padEnd(11)} project=${(r.config && r.config.projectId) || '-'} reason=${r.reason}`);
    if (isPreview && r.env !== null) { prodPreview++; failures++; }
    if (isPreview && r.env === null && r.reason !== 'preview-host-blocked') failures++;
}
// Production host must still resolve to production (isolation works in both directions).
const prod = resolve({ hostname: 'sokohai.com', emulator: false, productionConfig: prodCfg, environments: envs });
if (!(prod.env === 'production' && prod.config.projectId === 'sokonet-3b847')) failures++;
if (failures) {
    console.log(`FAIL: ${failures} preview-host check(s) failed (preview host with a Firebase project: ${prodPreview}).`);
    process.exit(1);
}
console.log('PREVIEW ROUTING (R5): every preview host fails closed with no Firebase project; production host unchanged. PASS');
