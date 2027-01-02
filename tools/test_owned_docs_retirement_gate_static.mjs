#!/usr/bin/env node
/* [R7 D4 2026-12-26] Static guard for the owned-docs legacy retirement gate.
 * The gate (orders legacy alias reads) must default OFF in shipped code, must never be set to true
 * by application code, and must stay limited to `orders`. Turning it on in production is an Owner
 * decision (see OWNER_DECISIONS_BLOCKING_R7.md, D4) and must follow the migration + empty REVIEW list.
 * Run: node tools/test_owned_docs_retirement_gate_static.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
function check(name, ok, detail) { if (ok) { pass++; console.log('  PASS ' + name); } else { fail++; console.log('  FAIL ' + name + (detail ? ' :: ' + detail : '')); } }

const boot = read('js/app/00-bootstrap.js');
const gateLine = boot.split('\n').find((l) => l.includes('legacyReadsRetired === true'));
check('gate is read from an explicit opt-in (opts or skh flag), not hard-coded true', !!gateLine && !/legacyReadsRetired\s*=\s*true/.test(boot));
check('gate is limited to the orders collection', /=== 'orders'\s*\n\s*&& \(opts\.legacyReadsRetired/.test(boot), 'pattern not found in legacyRetired expression');
check('shipped code never sets skh.ownedLegacyAliasReadsRetired = true', !/ownedLegacyAliasReadsRetired\s*=\s*true/.test(boot));

// application callers (js/, excluding tests and generated copies) must not pass legacyReadsRetired:true
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/node_modules|dist|sourcemaps/.test(e.name)) walk(rel); }
    else if (/\.js$/.test(e.name)) files.push(rel);
  }
})('js');
const offenders = files.filter((f) => /legacyReadsRetired\s*:\s*true/.test(read(f)));
check('no application caller passes legacyReadsRetired:true', offenders.length === 0, offenders.join(', '));

const emu = read('tools/test_owned_docs_paged_emulator.mjs');
check('emulator test still covers gate OFF and gate ON', emu.includes('bOff.legacyFailed, true') && emu.includes('b.legacyFailed, false'));

console.log(`\nOWNED DOCS RETIREMENT GATE (static): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
