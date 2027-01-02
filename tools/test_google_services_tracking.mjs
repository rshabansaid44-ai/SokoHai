#!/usr/bin/env node
/* [R7 D8 2026-12-26] google-services.json tracking / comment consistency. No values are printed.
 * PASS/FAIL: the ignore rule and gate comment match the real paths; no private key material in the file.
 * OPEN (Owner D8): the copy at native-app/app/google-services.json is still tracked in git. Removing it from
 * the index and restricting/rotating the Firebase Android API key are Owner actions; they are reported, never PASS.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0, open = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' :: ' + d : '')); } };
const ignore = read('.gitignore').split(/\r?\n/).map((l) => l.trim());
ok('1 .gitignore ignores the real app-module path native-app/app/google-services.json', ignore.includes('native-app/app/google-services.json'));
ok('2 .gitignore keeps the root-level gate path native-app/google-services.json', ignore.includes('native-app/google-services.json'));
const gradle = read('native-app/build.gradle');
ok('3 build.gradle gate checks native-app/google-services.json (comment names the real path)',
  gradle.includes("file('google-services.json').exists()") && /native-app\/google-services\.json/.test(gradle));
const sample = JSON.parse(read('native-app/app/google-services.json'));
const text = JSON.stringify(sample);
ok('4 tracked file has no private_key or client_secret material', !/private_key|client_secret/.test(text));
let tracked = null;
try { tracked = execFileSync('git', ['ls-files', '--', 'native-app/app/google-services.json'], { cwd: ROOT, encoding: 'utf8' }).trim() !== ''; }
catch (e) { tracked = null; }
if (tracked === null) console.log('  BLOCKED 5 git tracking check: git unavailable');
else if (tracked) { open++; console.log('  OPEN 5 native-app/app/google-services.json is TRACKED in git (Owner D8: untrack + restrict/rotate key; not changed here)'); }
else { pass++; console.log('  PASS 5 not tracked in git'); }
console.log(`\nGOOGLE-SERVICES TRACKING: ${pass} passed, ${fail} failed, ${open} open`);
process.exit(fail ? 1 : 0);
