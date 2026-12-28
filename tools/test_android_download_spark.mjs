#!/usr/bin/env node
/* [FIREBASE SPARK 2026-12-25] tools/test_android_download_spark.mjs
 *
 * Regression tests for the SokoHai Android download card on Firebase Hosting
 * (Spark plan). The APK is a GitHub Release asset; the release manifest is read
 * straight from GitHub raw; NOTHING executable is ever copied into dist/.
 *
 * A. the manifest source is GitHub, never this host
 * B. the card links the CTA to the exact GitHub release asset, and an invalid
 *    manifest is rejected (fail-closed)
 * C. a real `node tools/build_dist.mjs` build puts no APK / binary / archive in
 *    dist/, and `build_dist.mjs --check` still passes
 * D. firebase.json serves dist/ only (Hosting), with no APK path anywhere
 *
 *   node tools/test_android_download_spark.mjs
 */
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

/* The published release this site advertises (read-only facts, not fixtures of
 * the product: the card must point at exactly these). */
const MANIFEST_URL = 'https://raw.githubusercontent.com/ramadhancripto/SokoHai/main/downloads/sokohai-android.json';
const APK_URL = 'https://github.com/ramadhancripto/SokoHai/releases/download/v1.0.1/sokohai-1.0.1-2.apk';
const SHA256 = 'd57f11e908d248a3342145e296d10baa49f3b7b809d67362e793ef845a1b794c';
const PACKAGE_ID = 'com.sokohai.app';

let pass = 0, fail = 0, skip = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  — ' + detail : '')); }
};
const skipped = (name, why) => { skip++; console.log('SKIP  ' + name + (why ? '  — ' + why : '')); };

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ================================================================== *
 * A. the manifest source is GitHub, never this host
 * ================================================================== */

const SRC = read('js/10-pwa-install.js');
{
  const m = SRC.match(/var\s+MANIFEST_PATH\s*=\s*'([^']+)'/);
  check('js: MANIFEST_PATH is the GitHub raw release manifest',
    !!m && m[1] === MANIFEST_URL, m ? m[1] : 'MANIFEST_PATH not found');
  check('js: the manifest is fetched over https from raw.githubusercontent.com',
    /^https:\/\/raw\.githubusercontent\.com\/ramadhancripto\/SokoHai\/main\/downloads\/sokohai-android\.json$/.test(m ? m[1] : ''));
  check('js: no same-origin downloads/ path is used as the manifest source',
    !/var\s+MANIFEST_PATH\s*=\s*'(?:\.{0,2}\/)?downloads\//.test(SRC));
  check('js: an override meta is still honoured (and defaults to GitHub)',
    /skh-android-release-manifest/.test(SRC) && /safeUrl\(override\)\s*\|\|\s*safeUrl\(MANIFEST_PATH\)/.test(SRC));

  // The validation gates the card must keep applying to whatever it fetches.
  const gates = [
    ['package id', /raw\.packageName !== PACKAGE/],
    ['buildType release', /raw\.buildType !== 'release'/],
    ['debuggable build', /raw\.debuggable === true/],
    ['versionName shape', /versionName \|\| ''/],
    ['versionCode', /versionCode/],
    ['size', /sizeBytes/],
    ['SHA-256', /sha256 \|\| ''/],
    ['APK URL', /function apkHref/]
  ];
  for (const [label, re] of gates) check('js: validation still gates the ' + label, re.test(SRC));
  check('js: the APK URL host allow-list still accepts github.com',
    /hostname === 'github\.com'/.test(SRC));
  check('js: the APK URL must still end in .apk', /\.apk\$\/i\.test\(u\.pathname\)/.test(SRC));
  check('js: no APK URL is hard-coded in the card source',
    !/https?:\/\/[^"'\s]+\.apk/.test(SRC));
}

{
  const metaRe = /<meta\s+name="skh-android-release-manifest"\s+content="([^"]+)"/;
  const index = read('index.html');
  const head = read('html/00-head.html');
  const a = index.match(metaRe);
  const b = head.match(metaRe);
  check('index.html: declares the GitHub manifest meta', !!a && a[1] === MANIFEST_URL, a ? a[1] : 'meta missing');
  check('html/00-head.html: declares the same meta (fragments stay in sync)',
    !!b && b[1] === MANIFEST_URL, b ? b[1] : 'meta missing from the head fragment');
  check('index.html: the download card markup is present', /id="skhApkCard"/.test(index));
  check('index.html: no APK URL is baked into the page',
    !/https?:\/\/[^"'\s<>]+\.apk/.test(index));
  check('index.html: the owner-configured offer meta is still empty (no second button)',
    /<meta name="skh-android-apk-url" content="">/.test(index));
}

{
  const r = spawnSync('python3', [path.join(ROOT, 'tools', 'build_html.py'), 'check'],
    { cwd: ROOT, encoding: 'utf8' });
  if (r.error) skipped('html/: rebuilds index.html byte-exact', 'python3 unavailable');
  else check('html/: rebuilds index.html byte-exact (the meta is in the fragment too)',
    r.status === 0, String(r.stdout || '').trim().split('\n').pop());
}

/* ================================================================== *
 * B. the card: GitHub manifest in, exact release asset out
 * ================================================================== */

const CARD_HTML = (() => {
  const src = read('html/17-sliders.html');
  const m = src.match(/<section class="skh-apk-card"[\s\S]*?<\/section>/);
  if (!m) throw new Error('the skh-apk-card markup was not found in html/17-sliders.html');
  return m[0];
})();

/** The manifest exactly as the release pipeline publishes it on GitHub. */
const RELEASE = {
  packageName: PACKAGE_ID, versionName: '1.0.1', versionCode: 2, buildType: 'release',
  debuggable: false, file: 'downloads/sokohai-1.0.1-2.apk', url: APK_URL,
  sizeBytes: 5362849, sha256: SHA256, signerSha256: 'c'.repeat(64), signerDn: 'CN=SokoHai Release Key',
  signingSchemes: ['v2'], preparedAt: '2026-12-25T00:00:00.000Z', releaseDate: '2026-12-25'
};

async function page({ manifest = RELEASE, status = null, throwFetch = false,
  url = 'https://sokohai.com/', ua = null, search = '' } = {}) {
  const requests = [];
  const dom = new JSDOM(
    `<!doctype html><html><head>` +
    `<meta name="skh-android-release-manifest" content="${MANIFEST_URL}">` +
    `</head><body>` +
    `<div class="sticky-top-section"><div id="hdr"></div></div>` +
    `<main id="content">${CARD_HTML}</main></body></html>`,
    { url: url + search, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  if (ua) Object.defineProperty(w.navigator, 'userAgent', { value: ua, configurable: true });
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.fetch = async (u, o) => {
    requests.push({ url: String(u), method: (o && o.method) || 'GET' });
    if (throwFetch) throw new Error('offline');
    if (o && o.method === 'HEAD') return { ok: true, status: 200, json: async () => ({}) };
    const code = status !== null ? status : (manifest ? 200 : 404);
    return {
      ok: code >= 200 && code < 300, status: code,
      json: async () => { if (!manifest) throw new Error('no body'); return manifest; }
    };
  };
  w.eval(SRC);
  await new Promise((r) => setTimeout(r, 60));
  return { w, requests };
}

const cardOf = (w) => w.document.getElementById('skhApkCard');
const ctaOf = (w) => w.document.getElementById('skhApkCardCta');
const textOf = (w, id) => (w.document.getElementById(id) || {}).textContent || '';

{
  const { w, requests } = await page();
  const card = cardOf(w);
  const cta = ctaOf(w);
  check('card: fetches the release manifest from GitHub raw',
    requests.some((r) => r.url === MANIFEST_URL && r.method === 'GET'),
    requests.map((r) => r.url).join(' | '));
  check('card: never asks this origin for the manifest',
    !requests.some((r) => /sokohai\.com\/downloads\//.test(r.url)),
    requests.map((r) => r.url).join(' | '));
  check('card: the CTA is a real link to the exact GitHub release asset',
    cta && cta.tagName === 'A' && cta.getAttribute('href') === APK_URL,
    cta ? cta.getAttribute('href') : 'no CTA');
  check('card: the link is plain https navigation with rel=noopener',
    cta && /^https:\/\/github\.com\//.test(cta.getAttribute('href') || '') && cta.getAttribute('rel') === 'noopener');
  check('card: the link does not auto-download', cta && !cta.hasAttribute('download'));
  check('card: the state is "available"', card.getAttribute('data-skh-apk-state') === 'available');
  const meta = textOf(w, 'skhApkCardMeta');
  check('card: shows the published version', meta.includes('Toleo 1.0.1'), meta);
  check('card: shows the published size', meta.includes('5.1 MB'), meta);
  check('card: shows the published checksum', meta.includes('SHA-256 ' + SHA256.slice(0, 12)), meta);
  check('card: shows the release date', meta.includes('25/12/2026'), meta);
}

{
  const { w } = await page({ manifest: null });
  const card = cardOf(w);
  const cta = ctaOf(w);
  check('card: a 404 manifest leaves the card unpublished',
    card.getAttribute('data-skh-apk-state') === 'unavailable');
  check('card: a 404 manifest never produces a link',
    cta && cta.tagName === 'BUTTON' && cta.disabled && !card.querySelector('a[href]'));
}

{
  const { w } = await page({ manifest: RELEASE, status: 500 });
  check('card: a server error is treated as unpublished',
    cardOf(w).getAttribute('data-skh-apk-state') === 'unavailable' && ctaOf(w).disabled);
}

{
  const { w } = await page({ throwFetch: true });
  check('card: a network failure is treated as unpublished',
    cardOf(w).getAttribute('data-skh-apk-state') === 'unavailable' && ctaOf(w).disabled);
}

/* An invalid manifest must never be partially trusted. */
const invalid = [
  ['wrong package id', { ...RELEASE, packageName: 'com.evil.app' }],
  ['debug buildType', { ...RELEASE, buildType: 'debug' }],
  ['debuggable true', { ...RELEASE, debuggable: true }],
  ['bad versionName', { ...RELEASE, versionName: '<img src=x onerror=1>' }],
  ['versionCode 0', { ...RELEASE, versionCode: 0 }],
  ['missing size', { ...RELEASE, sizeBytes: 0 }],
  ['short SHA-256', { ...RELEASE, sha256: 'abc' }],
  ['non-hex SHA-256', { ...RELEASE, sha256: 'z'.repeat(64) }],
  ['foreign APK host', { ...RELEASE, url: 'https://evil.example/x.apk' }],
  ['plain-http APK url', { ...RELEASE, url: 'http://github.com/ramadhancripto/SokoHai/releases/download/v1.0.1/x.apk' }],
  ['not an APK path', { ...RELEASE, url: 'https://github.com/ramadhancripto/SokoHai/releases/download/v1.0.1/x.exe' }],
  ['APK url with credentials', { ...RELEASE, url: 'https://user:pw@github.com/x.apk' }],
  ['javascript: APK url', { ...RELEASE, url: 'javascript:alert(1)' }],
  ['manifest is an array', [RELEASE]],
  ['manifest is a string', 'not an object']
];
for (const [label, bad] of invalid) {
  const { w } = await page({ manifest: bad });
  const card = cardOf(w);
  check(`invalid manifest: ${label} -> unpublished, disabled control`,
    card.getAttribute('data-skh-apk-state') === 'unavailable' && ctaOf(w) && ctaOf(w).disabled &&
    !card.querySelector('a[href]'));
}

{
  const { w } = await page({ search: '?source=android-hybrid' });
  check('card: hidden inside the Android app WebView (no self-download)',
    cardOf(w).hidden === true && !ctaOf(w).getAttribute('href'));
}

/* ================================================================== *
 * C. a real build puts no APK / executable / archive in dist/
 * ================================================================== */

const FORBIDDEN_EXT = new Set(['.apk', '.aab', '.exe', '.dll', '.so', '.dylib', '.bin', '.jar',
  '.keystore', '.jks', '.p12', '.pem', '.key', '.env', '.sh', '.bat', '.ps1', '.zip', '.gz',
  '.tar', '.tgz', '.7z', '.rar', '.wasm', '.ipa']);
const MAGIC = [
  ['ELF', Buffer.from([0x7f, 0x45, 0x4c, 0x46])],
  ['PE/MZ', Buffer.from([0x4d, 0x5a])],
  ['ZIP/APK', Buffer.from([0x50, 0x4b, 0x03, 0x04])],
  ['Mach-O', Buffer.from([0xfe, 0xed, 0xfa, 0xce])],
  ['Mach-O64', Buffer.from([0xfe, 0xed, 0xfa, 0xcf])],
  ['Java class', Buffer.from([0xca, 0xfe, 0xba, 0xbe])]
];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.isFile()) out.push(p);
  }
  return out;
}

{
  const build = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'build_dist.mjs')],
    { cwd: ROOT, encoding: 'utf8' });
  check('build: node tools/build_dist.mjs exits 0', build.status === 0,
    String(build.stderr || '').slice(0, 300));
  check('build: dist/index.html exists', fs.existsSync(path.join(DIST, 'index.html')));

  const files = walk(DIST);
  check('build: dist/ is not empty', files.length > 0, String(files.length));

  const bad = [];
  let total = 0;
  for (const f of files) {
    const rel = path.relative(DIST, f);
    const ext = path.extname(f).toLowerCase();
    total += fs.statSync(f).size;
    if (FORBIDDEN_EXT.has(ext)) bad.push(rel + ' (extension ' + ext + ')');
    if (/\.apk$/i.test(rel)) bad.push(rel + ' (APK)');
    const head = fs.readFileSync(f).subarray(0, 8);
    for (const [label, sig] of MAGIC) {
      if (head.subarray(0, sig.length).equals(sig)) bad.push(rel + ' (' + label + ' magic)');
    }
    if (fs.statSync(f).mode & 0o111) bad.push(rel + ' (executable bit set)');
  }
  check('dist: contains no APK, no executable binary and no archive',
    bad.length === 0, bad.slice(0, 6).join(', '));
  check('dist: contains no downloads/ directory (the manifest is not a Hosting file)',
    !fs.existsSync(path.join(DIST, 'downloads')));
  check('dist: total size is far below one APK (no 5 MB binary slipped in)',
    total < 20 * 1024 * 1024, (total / 1048576).toFixed(1) + ' MB across ' + files.length + ' files');

  const checked = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'build_dist.mjs'), '--check'],
    { cwd: ROOT, encoding: 'utf8' });
  check('build: --check exits 0 on the clean build', checked.status === 0,
    String(checked.stderr || checked.stdout || '').slice(0, 300));
  check('build: --check reports the OK line',
    /\[dist\] check OK/.test(String(checked.stdout || '')), String(checked.stdout || '').trim().split('\n').pop());
}

/* The guard itself: build_dist.mjs must reject an APK in dist/ and must refuse to
 * advertise a same-origin APK path (which would require the binary in dist/). */
{
  const b = read('tools/build_dist.mjs');
  check('build_dist: the --check walker rejects any *.apk in dist/',
    /else if \(\/\\\.apk\$\/i\.test\(rel\)\) \{\s*\/\* \[FIREBASE SPARK\] No APK may live in dist\//.test(b) ||
    /\\\.apk\$\/i\.test\(rel\)\) \{\s*bad\.push\(rel\)/.test(b));
  check('build_dist: no longer copies the APK or the manifest into dist/',
    !/for \(const rel of \[APK_RELEASE\.file, APK_MANIFEST\]\)/.test(b) &&
    !/Android APK published:/.test(b) &&
    !/copyFileSync\(path\.join\(ROOT, rel\), path\.join\(OUT, rel\)\)/.test(b));
  check('build_dist: still validates a local manifest when one is present',
    /function apkReleaseFromManifest/.test(b) && /APK manifest packageName must be com\.sokohai\.app/.test(b));
  check('build_dist: the advertised skh-android-apk-url must be a GitHub release asset',
    /hostname === 'github\.com'/.test(b) && /releases\\\/download/.test(b));
}

/* ================================================================== *
 * D. firebase.json: Hosting only, dist/, no APK anywhere
 * ================================================================== */

{
  const fb = JSON.parse(read('firebase.json'));
  const hosting = fb.hosting || {};
  check('firebase.json: hosting.public is dist/', hosting.public === 'dist', hosting.public);
  check('firebase.json: the SPA fallback rewrite is present',
    (hosting.rewrites || []).some((r) => r.source === '**' && r.destination === '/index.html'));
  check('firebase.json: private trees are ignored by Hosting',
    ['functions', 'tools', 'html', 'docs'].every((d) => (hosting.ignore || []).includes(d)));
  check('firebase.json: no hosting rule mentions downloads/ or an APK',
    !/downloads\/|\.apk/i.test(JSON.stringify(hosting)));
  const csp = (hosting.headers || [])
    .flatMap((h) => h.headers || [])
    .find((h) => h.key === 'Content-Security-Policy-Report-Only');
  check('firebase.json: the CSP is report-only, so the cross-origin manifest fetch is not blocked',
    !!csp, 'CSP header missing');
  check('firebase.json: no report-only CSP directive could break the card',
    !csp || !/connect-src[^;]*'none'/.test(csp.value), csp ? csp.value.slice(0, 120) : '');
  // The manifest now lives on GitHub raw (see MANIFEST_PATH in 10-pwa-install.js),
  // so the browser must be allowed to connect there.
  check('firebase.json: connect-src allows the GitHub raw manifest host',
    !!csp && /connect-src[^;]*raw\.githubusercontent\.com/.test(csp.value),
    csp ? (csp.value.match(/connect-src[^;]*/) || [''])[0].slice(0, 200) : '');
  const netlify = fs.existsSync('netlify.toml') ? read('netlify.toml') : '';
  const netCsp = (netlify.match(/Content-Security-Policy-Report-Only\s*=\s*"([^"]+)"/) || [])[1] || '';
  check('netlify.toml: the same CSP is published there, and allows the raw host',
    !netCsp || /connect-src[^;]*raw\.githubusercontent\.com/.test(netCsp),
    netCsp ? (netCsp.match(/connect-src[^;]*/) || [''])[0].slice(0, 200) : '');
  check('firebase.json: no Functions deploy target is configured (Hosting only)',
    !Array.isArray(fb.hosting) && !fb.hosting.functions, JSON.stringify(Object.keys(fb)));
  const rc = JSON.parse(read('.firebaserc'));
  check('.firebaserc: no hosting deploy targets (deploy is `--only hosting`)',
    !rc.targets, JSON.stringify(rc));
}

console.log(`\nANDROID DOWNLOAD / FIREBASE SPARK: ${pass} passed, ${fail} failed` +
  (skip ? `, ${skip} skipped` : ''));
process.exit(fail ? 1 : 0);
