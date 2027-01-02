#!/usr/bin/env node
/* [R7 D9/D13 2026-12-26] Guard for stale assets and backups. READ-ONLY: deletes and moves nothing.
 * PASS/FAIL: production output and Android assets contain no stale/backup material; Android assets
 * are byte-identical to the web source; the Android backup directory is git-ignored; hosting serves dist/.
 * OPEN (Owner D9/D13): tracked backup-like files and stale top-level directories still exist in Git.
 * Removing them from Git or moving them needs Owner approval (see docs/D9_D13_ASSET_BACKUP_PLAN_R7.md).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const abs = (p) => path.join(ROOT, p);
const STALE_TOP = ['Claude outputs', '_MABADILIKO', '_audit-preview', '_sokohai-local', 'verification-auction-live', 'regression-tests', 'patches', '_originals', '_old_fonts_project'];
const BACKUP_RE = /(\.backup|\.bak$|\.orig$|\.pre_)/i; // real backup suffixes only (not 'backup-plan.sh' or 'BACKUP-MONITORING' docs)
let pass = 0, fail = 0, open = 0, blocked = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' :: ' + d : '')); } };
const walk = (dir) => { const out = []; if (!fs.existsSync(dir)) return out; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) out.push(...walk(p)); else out.push(p); } return out; };
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

if (fs.existsSync(abs('dist'))) {
  const top = fs.readdirSync(abs('dist'));
  const bad = top.filter((t) => STALE_TOP.includes(t));
  ok('1 dist/ (hosting public dir) has no stale top-level directories', bad.length === 0, bad.join(','));
  const backups = walk(abs('dist')).filter((p) => BACKUP_RE.test(path.basename(p)));
  ok('2 dist/ has no backup-like files', backups.length === 0, backups.slice(0, 5).join(','));
} else { blocked++; console.log('  BLOCKED 1-2 dist/ not built: run build_dist.mjs'); }

const assetsRoot = abs('native-app/src/main/assets/web');
const assetFiles = walk(assetsRoot);
const assetBackups = assetFiles.filter((p) => BACKUP_RE.test(path.basename(p)));
ok('3 Android assets have no backup-like files', assetBackups.length === 0, assetBackups.slice(0, 5).map((p) => path.relative(ROOT, p)).join(','));
const diff = [], missing = [];
for (const f of assetFiles) {
  const rel = path.relative(assetsRoot, f); const src = abs(rel);
  if (!fs.existsSync(src)) { missing.push(rel); continue; }
  if (sha(f) !== sha(src)) diff.push(rel);
}
ok('4 every Android asset is byte-identical to its web source (' + assetFiles.length + ' files)', diff.length === 0 && missing.length === 0, 'differ=' + diff.length + ' nosource=' + missing.length + ' ' + diff.slice(0, 3).join(','));
let ignored = false;
try { execFileSync('git', ['check-ignore', '-q', 'native-app/build/sync-web-assets-backups/x'], { cwd: ROOT }); ignored = true; } catch (e) { ignored = false; }
ok('5 Android sync backup directory native-app/build/ is git-ignored (not shipped, not tracked)', ignored);
const fj = JSON.parse(fs.readFileSync(abs('firebase.json'), 'utf8'));
ok('6 hosting serves dist/ only', (fj.hosting && fj.hosting.public) === 'dist');
let tracked = null;
try { tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean); } catch (e) { tracked = null; }
if (tracked === null) { blocked++; console.log('  BLOCKED 7-8 git ls-files unavailable'); }
else {
  const tb = tracked.filter((p) => BACKUP_RE.test(path.basename(p)));
  if (tb.length) { open++; console.log('  OPEN 7 ' + tb.length + ' tracked backup-like files remain (Owner D13 approval needed to untrack/move): see docs/D9_D13_ASSET_BACKUP_PLAN_R7.md'); }
  else { pass++; console.log('  PASS 7 no tracked backup-like files'); }
  const tt = STALE_TOP.filter((d) => tracked.some((p) => p === d || p.startsWith(d + '/')));
  if (tt.length) { open++; console.log('  OPEN 8 tracked stale top-level directories remain (Owner D9 approval needed): ' + tt.join(', ')); }
  else { pass++; console.log('  PASS 8 no tracked stale top-level directories'); }
}
console.log(`\nASSET/BACKUP SEPARATION GUARD: ${pass} passed, ${fail} failed, ${open} open, ${blocked} blocked`);
process.exit(fail ? 1 : 0);
