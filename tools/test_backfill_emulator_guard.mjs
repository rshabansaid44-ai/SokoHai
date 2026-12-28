#!/usr/bin/env node
/* [REVIEW 2026-12-28 #2] tools/test_backfill_emulator_guard.mjs
 *
 * Proves FIRESTORE_EMULATOR_HOST is parsed strictly: only loopback hosts
 * with a valid port count as emulator; remote hosts lose emulator
 * privileges (production interlocks); malformed values fail closed.
 * Unit tests for parseEmulatorHost/resolveEnvironment + CLI spawns that
 * exit BEFORE any Firebase import (no network, no production contact).
 *
 * Run: node tools/test_backfill_emulator_guard.mjs
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEmulatorHost, resolveEnvironment } from './backfill_createdat.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0, failed = 0;
const ok = (name, cond, extra) => {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  — ' + extra : '')); }
};

/* ---- accepted loopback hosts ------------------------------------------- */
for (const [label, raw] of [
  ['localhost', 'localhost:8085'],
  ['IPv4 loopback 127.0.0.1', '127.0.0.1:8085'],
  ['IPv4 loopback range 127.0.0.2', '127.0.0.2:9099'],
  ['IPv6 loopback [::1]', '[::1]:8085']
]) {
  const p = parseEmulatorHost(raw);
  const r = resolveEnvironment(raw);
  ok(label + ' -> valid loopback emulator', p.valid && p.loopback && r.emu === true && r.mode === 'emulator', JSON.stringify(p));
}

/* ---- remote hosts: valid format, NOT emulator (production path) -------- */
for (const [label, raw] of [
  ['remote hostname', 'example.com:8085'],
  ['remote IP', '8.8.8.8:8085'],
  ['LAN hostname', 'db.internal:8085']
]) {
  const p = parseEmulatorHost(raw);
  const r = resolveEnvironment(raw);
  ok(label + ' -> remote, emu=false (production interlocks)', p.valid && !p.loopback && r.emu === false && r.remote === true, JSON.stringify(r));
}

/* ---- empty / unset: production path, not malformed ---------------------- */
for (const raw of ['', null, undefined]) {
  const r = resolveEnvironment(raw);
  ok('empty/unset (' + String(raw) + ') -> production, not blocked', r.emu === false && !r.malformed && !r.remote, JSON.stringify(r));
}

/* ---- malformed: fail closed -------------------------------------------- */
for (const [label, raw, reason] of [
  ['missing port', 'localhost', 'missing-port'],
  ['non-numeric port', 'localhost:abc', 'bad-port'],
  ['port out of range', 'localhost:70000', 'bad-port'],
  ['port zero', 'localhost:0', 'bad-port'],
  ['leading whitespace', ' localhost:8085', 'whitespace'],
  ['trailing whitespace', 'localhost:8085 ', 'whitespace'],
  ['inner whitespace', 'local host:8085', 'whitespace'],
  ['unbracketed IPv6', '::1:8085', 'unbracketed-ipv6'],
  ['missing host', ':8085', 'missing-host'],
  ['non-string value', 12345, 'not-a-string']
]) {
  const p = parseEmulatorHost(raw);
  const r = resolveEnvironment(raw);
  ok('malformed: ' + label + ' (' + reason + ')', p.valid === false && p.reason === reason && r.malformed === true && r.emu === false, JSON.stringify(p));
}

/* ---- CLI: malformed env fails closed BEFORE Firebase import ------------ */
function spawn(env, args) {
  return spawnSync('node', [path.join(ROOT, 'tools', 'backfill_createdat.mjs'), ...args], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: env }
  });
}
const cliBad = spawn('not a host at all', ['--report', 'plan.json']);
ok('CLI malformed host exits 2', cliBad.status === 2, 'status=' + cliBad.status);
ok('CLI malformed refusal explains fail-closed', /malformed|refusing to guess/i.test(String(cliBad.stderr || '')), String(cliBad.stderr || '').slice(0, 200));
ok('CLI malformed refusal happens BEFORE firebase-admin import', !/firebase-admin not found/.test(String(cliBad.stderr || '')));

/* ---- CLI: remote host is treated as production (interlocks demand flags) */
const cliRemote = spawn('example.com:8085', ['--report', 'plan.json']);
ok('CLI remote host exits 2 without production-read flag', cliRemote.status === 2, 'status=' + cliRemote.status);
ok('CLI remote host takes PRODUCTION path (demands --allow-production-read)', /allow-production-read/.test(String(cliRemote.stderr || '')), String(cliRemote.stderr || '').slice(0, 200));
ok('CLI remote-host warning emitted', /not a loopback host/i.test(String(cliRemote.stderr || '')));

console.log(`\nBACKFILL EMULATOR GUARD TESTS: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
