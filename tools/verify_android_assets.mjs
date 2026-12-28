#!/usr/bin/env node
/* [FORENSIC DELIVERY 2026-12-28] tools/verify_android_assets.mjs
 *
 * Proves the committed Android WebView assets are a faithful, complete
 * copy of the web build for the modules that matter:
 *   1. Every relative ES-module import inside the bundled assets
 *      (js/**, shared/**) resolves to a file that exists in the bundle.
 *      (Before this fix the committed assets were missing
 *      shared/feed-query-core.mjs, assist-session-core.mjs and
 *      identity-core.mjs, so a direct APK build would fail to load
 *      00-bootstrap.js at all.)
 *   2. The forensic-fix modules are byte-identical between the web
 *      sources and the Android copies (no stale bundle).
 *
 * Run: node tools/verify_android_assets.mjs
 * (Regenerate assets with: node tools/build_dist.mjs &&
 *  node tools/sync_android_web_assets.mjs)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'native-app/src/main/assets/web');
let passed = 0, failed = 0;
const ok = (name, cond, extra) => {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  — ' + extra : '')); }
};

function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.isFile() && (p.endsWith('.js') || p.endsWith('.mjs'))) out.push(p);
  }
  return out;
}

const files = walk(ASSETS, []);
const missing = [];
/* Static imports only. Dynamic import() is excluded on purpose: the
   taxonomy bridge optionally probes two overlay modules that were never
   committed (documented degraded mode in shared/product-taxonomy-bridge.mjs,
   identical on web and Android). Query strings (?v=...) are cache-busters
   and are stripped before resolving. */
const importRe = /^\s*import\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"?#]+)(?:[?#][^'"]*)?['"]/gm;
const reExportRe = /export\s+[^'"]*?\sfrom\s+['"](\.[^'"?#]+)(?:[?#][^'"]*)?['"]/g;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = importRe.exec(src)) !== null) {
    const target = path.resolve(path.dirname(f), m[1]);
    if (!fs.existsSync(target)) missing.push(path.relative(ROOT, f) + ' -> ' + m[1]);
  }
  while ((m = reExportRe.exec(src)) !== null) {
    const target = path.resolve(path.dirname(f), m[1]);
    if (!fs.existsSync(target)) missing.push(path.relative(ROOT, f) + ' (re-export) -> ' + m[1]);
  }
}
ok(`assets: relative imports zote zimeridhishwa (${files.length} files zimechunguzwa)`, missing.length === 0, missing.slice(0, 8).join('; '));

const CRITICAL = [
  'js/app/00-bootstrap.js', 'js/app/29-seller-store.js', 'js/app/75-discover-engine.js',
  'js/app/106-chat-discovery-feed.js', 'js/app/123-home-layout.js', 'js/app/27-route-dispatch.js',
  'js/app/122-group-soko-ui.js', 'js/admin/portal.js',
  'shared/feed-query-core.mjs', 'shared/public-feed-cache.mjs', 'shared/listing-visibility-core.mjs'
];
for (const rel of CRITICAL) {
  const web = path.join(ROOT, rel);
  const bundle = path.join(ASSETS, rel);
  const exists = fs.existsSync(bundle);
  const same = exists && fs.existsSync(web) && fs.readFileSync(web).equals(fs.readFileSync(bundle));
  ok(`assets: ${rel} ipo na inafanana na web`, same, exists ? 'contents differ' : 'missing in bundle');
}

console.log('\nANDROID ASSETS VERIFY: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
