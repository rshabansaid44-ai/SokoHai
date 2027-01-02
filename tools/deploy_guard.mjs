#!/usr/bin/env node
/* [R17 MA-13 2026-12-29] Deploy guard: a Firebase deploy must name its project explicitly.
 *   node tools/deploy_guard.mjs --project <id> [--dry-run] [-- <extra firebase args>]
 * Rules:
 *   - --project is required (no default). Missing -> refuse (exit 2).
 *   - Known targets: demo-sokohai (demo) and the alias "production" (production). Anything else -> refuse (exit 4).
 *   - PRODUCTION is reachable ONLY through the alias "production" (defined in .firebaserc). The raw id
 *     sokonet-3b847 is refused (exit 5), even with the confirmation.
 *   - The alias needs SKH_PRODUCTION_CONFIRM="DEPLOY sokonet-3b847" exactly (exit 3 otherwise).
 *   - --dry-run only prints the decision (never runs firebase). Without it, runs `firebase deploy --project <id>`.
 * Nothing here reads or writes production data by itself. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROD = 'sokonet-3b847';          // resolved production project id (documentation only; never accepted raw)
const PROD_ALIAS = 'production';       // the only way to address production (.firebaserc)
const KNOWN = ['demo-sokohai', PROD_ALIAS];
const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const own = sep === -1 ? argv : argv.slice(0, sep);
const extra = sep === -1 ? [] : argv.slice(sep + 1);
const dryRun = own.includes('--dry-run');
const pi = own.indexOf('--project');
const project = pi !== -1 ? String(own[pi + 1] || '') : '';

function refuse(code, msg) { console.error('DEPLOY REFUSED: ' + msg); process.exit(code); }

if (!project) refuse(2, '--project <id> is required. There is no default project.');
if (project === PROD) refuse(5, 'production must be addressed by the alias "' + PROD_ALIAS + '", never by the raw project id.');
if (!KNOWN.includes(project)) refuse(4, 'unknown project "' + project + '". Known: ' + KNOWN.join(', '));
const isProd = project === PROD_ALIAS;
if (isProd) {
  const want = 'DEPLOY ' + PROD;
  if (String(process.env.SKH_PRODUCTION_CONFIRM || '') !== want) {
    refuse(3, 'production deploy needs SKH_PRODUCTION_CONFIRM="' + want + '" (exact string).');
  }
}
if (dryRun) {
  console.log('DEPLOY GUARD OK (dry run): project=' + project + (isProd ? ' [PRODUCTION alias, confirmed]' : ' [demo]'));
  process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = spawnSync(process.execPath, [path.join(root, 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js'), 'deploy', '--project', project, ...extra],
  { cwd: root, stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
