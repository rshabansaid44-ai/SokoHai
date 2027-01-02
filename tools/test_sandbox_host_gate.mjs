#!/usr/bin/env node
/* [R17 2026-12-31] Regression guard: the client test sandbox must open only on loopback/private hosts.
 * Before: isDevHost() also matched hostnames containing 'staging', 'test', '.local', 'e2b.app'.
 * Run: node tools/test_sandbox_host_gate.mjs [path-to-53-test-sandbox.js]  (default: the working tree file) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2] || path.join(ROOT, 'js/app/53-test-sandbox.js');
let passed = 0, failed = 0;
function ok(cond, name) { if (cond) { passed++; console.log('  PASS', name); } else { failed++; console.log('  FAIL', name); } }
const src = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const m = /function isDevHost\(\)\s*\{([\s\S]*?)\n\s*\}/.exec(src);
const body = m ? m[1] : '';
ok(!!m, 'isDevHost() is present');
ok(!/indexOf\(\s*'staging'\s*\)|indexOf\(\s*'test'\s*\)|indexOf\(\s*'\.local'\s*\)|indexOf\(\s*'e2b\.app'\s*\)/.test(body), 'no substring host rules (staging, test, .local, e2b.app)');
ok(/'localhost'/.test(body) && /'127\.0\.0\.1'/.test(body) && /'::1'/.test(body), 'loopback hosts still allowed (localhost, 127.0.0.1, ::1)');
ok(/\^192\\\.168\\\./.test(body) && /\^10\\\./.test(body), 'private LAN ranges still allowed (192.168.x, 10.x)');
ok(/ALLOW_SANDBOX === true/.test(src), 'explicit config switch still required for other hosts');
console.log(`SANDBOX HOST GATE: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
