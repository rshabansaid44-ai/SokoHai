#!/usr/bin/env node
/* [R7 D5 2026-12-26] minSdk consistency. Does NOT change release policy.
 * Checks (static, no Gradle):
 *  1 native-app/build.gradle defaultConfig minSdk == 24 (current policy)
 *  2 minSdk >= dependency floor recorded in evidence/android/minsdk_rows.json (floor 23)
 *  3 native-app/build.gradle targetSdk == downloads/sokohai-android.json targetSdk
 *  4 downloads/sokohai-android.json minSdk == build.gradle minSdk (was null before R7)
 *  5 tracked APK minSdkVersion (aapt2 dump badging) == build.gradle minSdk  -> BLOCKED if aapt2 absent (not PASS)
 * Exit 1 on any FAIL. BLOCKED lines are printed but never counted as PASS.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0, blocked = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' :: ' + d : '')); } };
const gradle = read('native-app/build.gradle');
const minSdk = Number((gradle.match(/defaultConfig\s*\{[\s\S]*?minSdk\s+(\d+)/) || [])[1]);
const targetSdk = Number((gradle.match(/defaultConfig\s*\{[\s\S]*?targetSdk\s+(\d+)/) || [])[1]);
const meta = JSON.parse(read('downloads/sokohai-android.json'));
const rows = JSON.parse(read('evidence/android/minsdk_rows.json')).concat(JSON.parse(read('evidence/android/firebase_rows.json')));
const floor = Math.max(...rows.map((r) => r[3]).filter((v) => typeof v === 'number'));
ok('1 build.gradle minSdk is 24 (current release policy)', minSdk === 24, 'found ' + minSdk);
ok('2 minSdk >= dependency floor (' + floor + ')', minSdk >= floor, 'minSdk ' + minSdk + ' < floor ' + floor);
ok('3 targetSdk matches sokohai-android.json', targetSdk === meta.targetSdk, targetSdk + ' vs ' + meta.targetSdk);
ok('4 sokohai-android.json minSdk matches build.gradle', meta.minSdk === minSdk, meta.minSdk + ' vs ' + minSdk);
const aapt2 = '/home/user/android-sdk/build-tools/36.0.0/aapt2';
if (!fs.existsSync(aapt2)) { blocked++; console.log('  BLOCKED 5 APK minSdk check: aapt2 not found at ' + aapt2); }
else {
  const out = execFileSync(aapt2, ['dump', 'badging', path.join(ROOT, 'downloads/sokohai-1.0.1-2.apk')], { encoding: 'utf8' });
  const apkMin = Number((out.match(/minSdkVersion:'(\d+)'/) || [])[1]);
  ok('5 tracked APK minSdkVersion matches build.gradle', apkMin === minSdk, 'APK ' + apkMin);
}
console.log(`\nANDROID MINSDK CONSISTENCY: ${pass} passed, ${fail} failed, ${blocked} blocked`);
process.exit(fail ? 1 : 0);
