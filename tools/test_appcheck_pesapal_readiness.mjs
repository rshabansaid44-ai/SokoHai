/* R5 readiness test: App Check and PesaPal. NO network, NO live call, NO enablement.
 * PASS = the wiring exists and behaves as designed. OWNER_REQUIRED = a switch that must be set
 * by the Owner (printed, never counted as PASS). Exit 0 if every wiring check passes, 1 if wiring is broken. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const ROOT = new URL('../', import.meta.url);
const fn = fs.readFileSync(new URL('functions/index.js', ROOT), 'utf8');
const cfg = fs.readFileSync(new URL('js/00-config.js', ROOT), 'utf8');
const boot = fs.readFileSync(new URL('js/app/00-bootstrap.js', ROOT), 'utf8');
const results = [];
const wired = (name, fn2) => { try { fn2(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name + ' :: ' + e.message]); } };
const owner = (name) => results.push(['OWNER_REQUIRED', name]);

// ---- App Check
wired('App Check: server enforcement is wired through APP_CHECK_ENFORCE (default OFF)', () => {
    assert.match(fn, /const APP_CHECK_ENFORCE = String\(process\.env\.APP_CHECK_ENFORCE \|\| ''\)\.toLowerCase\(\) === 'true';/);
    assert.match(fn, /setGlobalOptions\(\{[^}]*enforceAppCheck: APP_CHECK_ENFORCE/);
});
wired('App Check: client initialises App Check only with a non-empty site key', () => {
    assert.match(boot, /if \(acKey && !skh\.emulator\)/);
    assert.match(cfg, /APP_CHECK_SITE_KEY: ''/);
});
owner('App Check: enforcement is OFF until the Owner sets APP_CHECK_ENFORCE=true (D-AC)');
owner('App Check: reCAPTCHA Enterprise site key APP_CHECK_SITE_KEY is empty; Owner must create and set it');

// ---- PesaPal (guard function exercised in-process, non-enumerable test hook)
let guard = null;
try {
    process.env.GCLOUD_PROJECT = 'demo-sokohai';
    const cjsRequire = createRequire(new URL('functions/index.js', ROOT));
    const mod = cjsRequire(new URL('functions/index.js', ROOT).pathname);
    guard = mod._pesapalGuardForTest;
} catch (e) { console.log('NOTE load error: ' + String(e.message).slice(0, 200)); guard = null; }
const LIVE = 'https://pay.pesapal.com/v3', SANDBOX = 'https://cybqa.pesapal.com/pesapalv3';
if (!guard || typeof guard.pesapalLiveGuard !== 'function') {
    results.push(['FAIL', 'PesaPal: guard hook not reachable (functions/index.js did not load in-process)']);
} else {
    const g = guard.pesapalLiveGuard;
    wired('PesaPal: LIVE host refused on a non-production project without PESAPAL_ALLOW_LIVE', () => {
        delete process.env.PESAPAL_ALLOW_LIVE;
        assert.throws(() => g(LIVE), (e) => /PAYMENTS_LIVE_BLOCKED/.test(String(e.message)));
    });
    wired('PesaPal: sandbox host allowed on a non-production project', () => {
        delete process.env.PESAPAL_ALLOW_LIVE;
        assert.equal(g(SANDBOX).live, false);
    });
    wired('PesaPal: malformed base URL -> typed PAYMENTS_NOT_CONFIGURED error', () => {
        assert.throws(() => g('not a url'), (e) => /PAYMENTS_NOT_CONFIGURED/.test(String(e.message)));
    });
    owner('PesaPal: PESAPAL_BASE_URL unset defaults to LIVE (pay.pesapal.com). Set it explicitly per environment.');
    owner('PesaPal: PESAPAL_ALLOW_LIVE=true would permit live on a non-production project. Keep unset unless approved.');
    owner('PesaPal: no sandbox credentials available in this workspace; sandbox end-to-end is BLOCKED');
}
delete process.env.GCLOUD_PROJECT;
for (const [st, name] of results) console.log(`${st.padEnd(15)} ${name}`);
const fails = results.filter(r => r[0] === 'FAIL').length;
const pass = results.filter(r => r[0] === 'PASS').length;
const owners = results.filter(r => r[0] === 'OWNER_REQUIRED').length;
console.log(`APPCHECK+PESAPAL READINESS (R5): wiring ${pass} pass, ${fails} fail; ${owners} items need the Owner. Live payments NOT enabled.`);
process.exit(fails ? 1 : 0);
