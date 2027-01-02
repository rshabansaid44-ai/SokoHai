/* R5 regression: the PWA dev-host detector must not match look-alike hosts, and the
 * preview routing stays fail-closed. Pure evaluation of the real snippet in js/00-pwa.js. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src = fs.readFileSync(new URL('../js/00-pwa.js', import.meta.url), 'utf8');
const start = src.indexOf('var host = location.hostname;');
const end = src.indexOf('/* [R15] a tester can opt in', start);
if (!(start > 0 && end > start)) { console.log('FAIL  isDevHost snippet not located in js/00-pwa.js'); console.log('RESULT: FAIL'); process.exit(1); }
const snippet = src.slice(start, end);
function isDev(hostname) {
    const ctx = { location: { hostname }, isDevHostOut: null };
    vm.createContext(ctx);
    vm.runInContext(snippet + '\nisDevHostOut = isDevHost;', ctx);
    return ctx.isDevHostOut;
}
const cases = [
    ['localhost', true], ['127.0.0.1', true], ['10.0.0.5', true], ['192.168.1.20', true],
    ['10.evil.com', false], ['192.168.evil.com', false], ['10.0.0.5.evil.com', false], ['notlocalhost.com', false],
    ['sokohai.com', false], ['www.sokohai.com', false],
];
// Each case is evaluated inside try/catch so a wrong answer is reported as a clean FAIL line
// with an exit code of 1, never as an uncaught exception. Structural problems (snippet not found)
// are reported the same way.
let pass = 0;
const failures = [];
for (const [h, want] of cases) {
    let got;
    try {
        got = isDev(h);
    } catch (err) {
        failures.push(`${h}: evaluation error: ${err && err.message}`);
        console.log(`FAIL  isDevHost(${h}) threw: ${err && err.message}`);
        continue;
    }
    if (got === want) {
        pass++;
        console.log(`PASS  isDevHost(${h}) = ${got}`);
    } else {
        failures.push(`isDevHost(${h}) = ${got}, expected ${want}`);
        console.log(`FAIL  isDevHost(${h}) = ${got}, expected ${want}`);
    }
}
const fail = cases.length - pass;
console.log(`PREVIEW FAIL-CLOSED (PWA dev-host look-alikes): ${pass} passed, ${fail} failed.`);
if (fail) {
    console.log('RESULT: FAIL');
    process.exitCode = 1;
} else {
    console.log('RESULT: PASS');
}
