#!/usr/bin/env node
/* [R17 FIX MA-13 2026-12-29] Deploy safety regression (static; no network; no deploy).
 * Before fix: .firebaserc default = sokonet-3b847 (PRODUCTION) -> plain `firebase deploy` targets production.
 * After fix:  default = demo-sokohai; production only via explicit alias "production";
 *             deploy:production npm script goes through tools/deploy_guard.mjs, which needs the exact
 *             confirmation string. Every guard assertion FAILS if the guard file is missing (no vacuous PASS).
 * Run: node tools/test_firebaserc_safety.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = path.join(ROOT, 'tools', 'deploy_guard.mjs');
const PROD = 'sokonet-3b847';
const DEMO = 'demo-sokohai';
const CONFIRM = 'DEPLOY ' + PROD;
let pass = 0, fail = 0;
function test(n, f) { try { f(); pass++; console.log('  PASS ' + n); } catch (e) { fail++; console.log('  FAIL ' + n + ': ' + (e && e.message)); } }
const ok = (c, m) => { if (!c) throw new Error(m); };
function guard(args, confirm) {
  if (!fs.existsSync(GUARD)) throw new Error('tools/deploy_guard.mjs missing');
  const env = Object.assign({}, process.env, { SKH_PRODUCTION_CONFIRM: confirm === undefined ? '' : confirm });
  return spawnSync(process.execPath, [GUARD, ...args], { cwd: ROOT, encoding: 'utf8', env });
}
const rc = JSON.parse(fs.readFileSync(path.join(ROOT, '.firebaserc'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

console.log('\n[MA-13] .firebaserc / deploy safeguards');
test('default project is NOT production', () => ok(rc.projects && rc.projects.default !== PROD, 'default = ' + (rc.projects && rc.projects.default)));
test('default project is the demo project', () => ok(rc.projects && rc.projects.default === DEMO, 'default = ' + (rc.projects && rc.projects.default)));
test('production reachable only through explicit alias "production"', () => {
  ok(rc.projects && rc.projects.production === PROD, 'alias production missing or wrong');
  const others = Object.entries(rc.projects || {}).filter(([k, v]) => v === PROD && k !== 'production');
  ok(others.length === 0, 'production also aliased as: ' + others.map(x => x[0]).join(','));
});
test('no npm deploy script without an explicit --project flag', () => {
  const bad = Object.entries(pkg.scripts || {}).filter(([, v]) => /firebase\s+deploy/.test(v) && !/--project\s+\S+/.test(v));
  ok(bad.length === 0, 'deploy scripts without --project: ' + bad.map(x => x[0]).join(', '));
});
test('deploy:production goes through the guard', () => {
  const s = (pkg.scripts || {})['deploy:production'];
  ok(typeof s === 'string' && /tools\/deploy_guard\.mjs/.test(s), 'deploy:production missing or not guarded');
});
test('guard refuses production without confirmation', () => {
  const r = guard(['--project', 'production', '--dry-run'], '');
  ok(r.status !== 0, 'guard allowed production without confirmation (exit ' + r.status + ')');
});
test('guard refuses production with a wrong confirmation string', () => {
  const r = guard(['--project', 'production', '--dry-run'], 'yes');
  ok(r.status !== 0, 'guard accepted a wrong confirmation');
});
test('guard accepts production via alias \"production\" with the exact confirmation (dry run)', () => {
  const r = guard(['--project', 'production', '--dry-run'], CONFIRM);
  ok(r.status === 0, 'guard rejected alias + exact confirmation (exit ' + r.status + ') ' + (r.stderr || '').slice(0, 200));
});
test('guard refuses the RAW production project id even with the exact confirmation (alias only)', () => {
  const r = guard(['--project', PROD, '--dry-run'], CONFIRM);
  ok(r.status !== 0, 'guard accepted raw production id ' + PROD + ' (exit ' + r.status + ')');
});
test('no npm script names the raw production project id', () => {
  const bad = Object.entries(pkg.scripts || {}).filter(([, v]) => String(v).indexOf(PROD) !== -1);
  ok(bad.length === 0, 'scripts with raw production id: ' + bad.map(x => x[0]).join(', '));
});
test('guard accepts demo project without confirmation (dry run)', () => {
  const r = guard(['--project', DEMO, '--dry-run'], '');
  ok(r.status === 0, 'demo refused (exit ' + r.status + ')');
});
test('guard refuses when no project is given (never defaults to production)', () => {
  const r = guard(['--dry-run'], CONFIRM);
  ok(r.status !== 0, 'guard accepted missing project');
});

console.log('\nR17 FIX MA-13 DEPLOY SAFETY: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
