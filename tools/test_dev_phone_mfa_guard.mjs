#!/usr/bin/env node
/* [ADMIN-CONSOLE 2026-12-29] Proves the emulator-only phone MFA guard is fail-closed (SMS MFA refused in production). */
import { devPhoneMfaAllowed } from '../js/admin/dev-phone-mfa-guard.js';
const good = { env: 'emulator', authEmulatorUrl: 'http://127.0.0.1:9099', hostname: '127.0.0.1', projectId: 'demo-sokohai' };
const cases = [
  ['emulator + localhost + demo project => allowed', good, true],
  ['emulator + localhost name => allowed', { ...good, hostname: 'localhost' }, true],
  ['PRODUCTION env => refused', { ...good, env: 'production' }, false],
  ['STAGING env => refused', { ...good, env: 'staging' }, false],
  ['env null (fail-closed resolver) => refused', { ...good, env: null }, false],
  ['env missing => refused', { ...good, env: undefined }, false],
  ['emulator flag but Auth emulator NOT connected => refused', { ...good, authEmulatorUrl: '' }, false],
  ['emulator but authEmulatorUrl boolean true => refused', { ...good, authEmulatorUrl: true }, false],
  ['production hostname with emulator env => refused', { ...good, hostname: 'sokohai.co.tz' }, false],
  ['preview host with emulator env => refused', { ...good, hostname: '5055-abc.e2b.app' }, false],
  ['production project id with emulator env => refused', { ...good, projectId: 'sokonet-3b847' }, false],
  ['project id "demo" without dash => refused', { ...good, projectId: 'demo' }, false],
  ['string "true" instead of env => refused', { ...good, env: 'true' }, false],
  ['undefined input => refused', undefined, false],
  ['null input => refused', null, false],
  ['string input => refused', 'emulator', false],
];
let pass = 0, fail = 0;
for (const [name, input, want] of cases) {
  const got = devPhoneMfaAllowed(input);
  if (got === want) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name + ' got ' + got); }
}
console.log(`DEV PHONE MFA GUARD: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
