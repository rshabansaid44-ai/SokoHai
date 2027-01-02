#!/usr/bin/env node
/* R6 regression: preview-host isolation.
 * Evaluates the REAL skhResolveFirebaseEnv from js/00-config.js (no copy) for explicit cases:
 *   - e2b.app / arena.site preview host + production Firebase config  -> must FAIL CLOSED
 *   - sokohai.com + production Firebase config                         -> must stay valid (production)
 *   - preview host + demo-* Firebase config (configured)               -> must work (preview)
 * Usage:  node tools/test_preview_isolation.mjs [rootDir]
 *   rootDir defaults to the repo root. Pass an old copy's root to produce a FAIL-before run.
 * Every case is reported as PASS or FAIL with a clean exit code (no uncaught exceptions). */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(process.argv[2] || REPO);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const CONFIG_SRC = read('js/00-config.js');
const BOOT_SRC = read('js/app/00-bootstrap.js');

// Production Firebase config: read from the bootstrap source, used only as a comparator. Never printed.
const prodCfg = (() => {
    const m = /skh\.firebaseConfig = (\{[\s\S]*?\});/.exec(BOOT_SRC);
    if (!m) throw new Error('production firebaseConfig literal not found in js/app/00-bootstrap.js');
    return vm.runInNewContext('(' + m[1] + ')');
})();

// Fixture demo project. Values are obviously fake and exist only in this test.
const DEMO = {
    apiKey: 'AIzaDemoFixtureOnlyNotReal0000000000',
    authDomain: 'demo-sokohai.firebaseapp.com',
    projectId: 'demo-sokohai',
    storageBucket: 'demo-sokohai.appspot.com',
    appId: '1:000000000000:web:demofixtureonly',
};

function loadConfig(mutate) {
    const window = {};
    vm.runInNewContext(CONFIG_SRC, { window, console });
    if (mutate) mutate(window.SOKOHAI_CONFIG);
    return window;
}
function resolve(host, opts = {}) {
    const w = loadConfig(opts.mutate);
    return w.skhResolveFirebaseEnv({
        hostname: host,
        emulator: !!opts.emulator,
        productionConfig: opts.prod || prodCfg,
        environments: w.SOKOHAI_CONFIG.FIREBASE_ENVIRONMENTS,
    });
}
const withPreviewDemo = (c) => { c.FIREBASE_ENVIRONMENTS.preview.firebase = Object.assign({}, DEMO); };

const results = [];
function check(name, fn) {
    try {
        const detail = fn();
        results.push({ ok: true, name, detail });
    } catch (err) {
        results.push({ ok: false, name, detail: err && err.message ? err.message : String(err) });
    }
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }
const brief = (r) => `env=${r.env} reason=${r.reason}`;

// 1. Explicit required cases -------------------------------------------------------------
const PREVIEW_HOSTS = ['5055-abc123.e2b.app', 'preview-7.arena.site'];
for (const h of PREVIEW_HOSTS) {
    check(`[REQ] ${h} + production Firebase config -> FAIL CLOSED`, () => {
        const r = resolve(h);
        expect(r.env === null && r.config === null, 'Firebase was initialised on a preview host: ' + brief(r));
        return brief(r);
    });
    check(`[REQ] ${h} + production config even when production.hosts lists it -> FAIL CLOSED`, () => {
        const r = resolve(h, { mutate: (c) => { c.FIREBASE_ENVIRONMENTS.production.hosts.push(h); } });
        expect(r.env === null && r.config === null, 'listed preview host reached production: ' + brief(r));
        return brief(r);
    });
}
check('[REQ] sokohai.com + production Firebase config -> production (valid)', () => {
    const r = resolve('sokohai.com');
    expect(r.env === 'production', 'expected production, got ' + brief(r));
    expect(r.config && r.config.projectId === 'sokonet-3b847', 'production projectId mismatch');
    return brief(r) + ' projectId=sokonet-3b847';
});
check('[REQ] www.sokohai.com + production Firebase config -> production (valid)', () => {
    const r = resolve('www.sokohai.com');
    expect(r.env === 'production', 'expected production, got ' + brief(r));
    return brief(r);
});
check('[REQ] preview host + demo-* Firebase config -> preview (works as intended)', () => {
    const r = resolve('5055-abc123.e2b.app', { mutate: withPreviewDemo });
    expect(r.env === 'preview', 'expected preview, got ' + brief(r));
    expect(r.config.projectId === 'demo-sokohai', 'preview must use the demo project');
    expect(r.config.apiKey !== prodCfg.apiKey && r.config.appId !== prodCfg.appId, 'preview reused production keys');
    expect(r.appCheckSiteKey === '', 'preview must not initialise App Check');
    return brief(r) + ' projectId=demo-sokohai appCheck=off';
});
check('[REQ] arena.site preview + demo-* config -> preview', () => {
    const r = resolve('preview-7.arena.site', { mutate: withPreviewDemo });
    expect(r.env === 'preview', 'expected preview, got ' + brief(r));
    return brief(r);
});

// 2. Refusals that protect production (preview config is present but unsafe) -------------
check('[GUARD] preview + config pointing at the production project -> refused', () => {
    const r = resolve('5055-abc123.e2b.app', { mutate: (c) => { c.FIREBASE_ENVIRONMENTS.preview.firebase = Object.assign({}, DEMO, { projectId: 'sokonet-3b847' }); } });
    expect(r.env === null, 'production project reached from preview: ' + brief(r));
    return brief(r);
});
check('[GUARD] preview + non-demo project name -> refused', () => {
    const r = resolve('5055-abc123.e2b.app', { mutate: (c) => { c.FIREBASE_ENVIRONMENTS.preview.firebase = Object.assign({}, DEMO, { projectId: 'sokohai-staging' }); } });
    expect(r.env === null && r.reason === 'preview-requires-demo-project', 'expected refusal: ' + brief(r));
    return brief(r);
});
check('[GUARD] preview + demo project sharing the production apiKey -> refused', () => {
    const r = resolve('5055-abc123.e2b.app', { mutate: (c) => { c.FIREBASE_ENVIRONMENTS.preview.firebase = Object.assign({}, DEMO, { apiKey: prodCfg.apiKey }); } });
    expect(r.env === null && r.reason === 'preview-points-at-production', 'expected refusal: ' + brief(r));
    return brief(r);
});
check('[GUARD] preview + demo project sharing the production appId -> refused', () => {
    const r = resolve('5055-abc123.e2b.app', { mutate: (c) => { c.FIREBASE_ENVIRONMENTS.preview.firebase = Object.assign({}, DEMO, { appId: prodCfg.appId }); } });
    expect(r.env === null && r.reason === 'preview-points-at-production', 'expected refusal: ' + brief(r));
    return brief(r);
});
check('[GUARD] preview with incomplete demo config -> blocked', () => {
    const r = resolve('5055-abc123.e2b.app', { mutate: (c) => { c.FIREBASE_ENVIRONMENTS.preview.firebase = { projectId: 'demo-sokohai' }; } });
    expect(r.env === null && r.reason === 'preview-host-blocked', 'expected blocked: ' + brief(r));
    return brief(r);
});
check('[GUARD] preview suffix list emptied -> R5 fallback still fails closed', () => {
    const r = resolve('5055-abc123.e2b.app', { mutate: (c) => { c.FIREBASE_ENVIRONMENTS.preview.suffixes = []; } });
    expect(r.env === null && r.config === null, 'fallback did not fail closed: ' + brief(r));
    return brief(r);
});

// 3. Host-name edge cases (case, trailing dot, look-alikes) ------------------------------
check('[EDGE] uppercase and trailing-dot preview hosts -> FAIL CLOSED', () => {
    for (const h of ['5055-ABC.E2B.APP', '5055-abc.e2b.app.']) {
        const r = resolve(h);
        expect(r.env === null && r.config === null, h + ' reached Firebase: ' + brief(r));
    }
    return 'uppercase + trailing dot refused';
});
check('[EDGE] look-alike hosts are not production and not preview', () => {
    for (const h of ['sokohai.com.e2b.app', 'e2b.app.evil.com', 'evil-e2b.app', 'e2b.app', 'sokohai.com.evil.com', 'arena.site.evil.com']) {
        const r = resolve(h);
        expect(r.env === null, h + ' got env ' + r.env);
    }
    // 'sokohai.com.e2b.app' must be classed as preview (blocked), not production:
    expect(resolve('sokohai.com.e2b.app').reason === 'preview-host-blocked', 'sokohai.com.e2b.app not classed as preview');
    return 'look-alikes refused; sokohai.com.e2b.app classed as preview';
});
check('[EDGE] production host with a production-config mismatch stays blocked', () => {
    const r = resolve('sokohai.com', { prod: Object.assign({}, prodCfg, { projectId: 'demo-sokohai' }) });
    expect(r.env === null && r.reason === 'production-config-mismatch', brief(r));
    return brief(r);
});

// 4. Bootstrap wiring (static) ------------------------------------------------------------
check('[WIRE] bootstrap refuses to start Firebase when the resolver returns no env', () => {
    expect(/if \(res && res\.env\) \{[\s\S]*?return;\s*\}/.test(BOOT_SRC), 'env gate missing');
    expect(/window\.SKH_ENV_BLOCKED = \{/.test(BOOT_SRC), 'blocked-state marker missing');
    return 'gate present';
});
check('[WIRE] emulator requires a local host (preview hosts can never select the emulator)', () => {
    expect(/if \(!skh\.isLocalEnv \|\| window\.SKH_LOCAL_FUNCTIONS_SERVER !== true/.test(BOOT_SRC), 'isLocalEnv guard missing');
    return 'guard present';
});
check('[WIRE] App Check is not initialised for preview (empty key)', () => {
    expect(/typeof skh\.firebaseEnvAppCheckKey === 'string'/.test(BOOT_SRC), 'App Check key source changed');
    expect(/if \(acKey && !skh\.emulator\)/.test(BOOT_SRC), 'App Check guard changed');
    return 'guard present';
});
check('[WIRE] Android assets copy of 00-config.js is byte-identical to the web source', () => {
    const a = fs.readFileSync(path.join(ROOT, 'native-app/src/main/assets/web/js/00-config.js'));
    const b = fs.readFileSync(path.join(ROOT, 'js/00-config.js'));
    expect(a.equals(b), 'native-app asset copy differs from js/00-config.js');
    return 'identical';
});

// Report -------------------------------------------------------------------------------------
let pass = 0, fail = 0;
for (const r of results) {
    if (r.ok) { pass++; console.log(`PASS  ${r.name}  (${r.detail})`); }
    else { fail++; console.log(`FAIL  ${r.name}  :: ${r.detail}`); }
}
console.log(`PREVIEW ISOLATION (R6) root=${ROOT}: ${pass} passed, ${fail} failed.`);
console.log(fail ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exitCode = fail ? 1 : 0;
