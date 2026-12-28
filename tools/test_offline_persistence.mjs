/* SOKOHAI — OFFLINE PERSISTENCE REGRESSION TEST  [OFFLINE 2026-12-27]
 * ============================================================================
 * Proves the three layers that make the Android app (and the PWA) open and
 * work offline:
 *   1) Service worker (sokohai-sw.js): the app shell is stored despite the
 *      hosting `Cache-Control: no-store` header on /index.html, precache is
 *      per-item resilient, offline navigations serve the last shell,
 *      immutable bundles are cache-first, private routes are never handled.
 *      (Behavioural: the real SW source runs in a vm with fake Cache/fetch.)
 *   2) Firestore web persistence (00-bootstrap.js): initializeFirestore with
 *      persistentLocalCache is wired for production, skipped for the
 *      emulator, and falls back to the in-memory client on any failure.
 *   3) Android bundled shell: sync allowlist excludes private surfaces and
 *      the WebView interception exists with traversal/private-path guards.
 *   4) Existing persistent outboxes/cart still present (no loss on restart).
 * Run: node tools/test_offline_persistence.mjs
 * ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { SHELL_DIRS, SHELL_FILES, DEST_DIR } from './sync_android_web_assets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed += 1; console.log('  ok  - ' + name); }
  else { failed += 1; console.log('  FAIL- ' + name + (extra ? '  [' + extra + ']' : '')); }
}

/* ------------------------------------------------------------------ *
 * 1) Service worker behaviour (real source, fake Cache Storage/fetch)
 * ------------------------------------------------------------------ */
const ORIGIN = 'https://sokohai.com';
let fetchSeq = 0;

function fakeResponse(body, cc) {
  return {
    ok: true,
    status: 200,
    type: 'basic',
    body,
    headers: { get: (n) => (String(n).toLowerCase() === 'cache-control' ? cc : null) },
    clone() { return fakeResponse(this.body, this.headers.get('cache-control')); },
  };
}

class FakeCache {
  constructor(fetchImpl) { this.fetchImpl = fetchImpl; this.map = new Map(); }
  _key(req) {
    const raw = typeof req === 'string' ? req : req.url;
    return new URL(raw, ORIGIN + '/').href;
  }
  async add(u) {
    const res = await this.fetchImpl(this._key(u));
    if (!res || !res.ok) throw new Error('add failed: ' + u);
    this.map.set(this._key(u), res);
  }
  async put(req, res) { this.map.set(this._key(req), res); }
  async match(req, opts) {
    const k = this._key(req);
    if (this.map.has(k)) return this.map.get(k);
    if (opts && opts.ignoreSearch) {
      const noq = k.split('?')[0];
      for (const [key, v] of this.map) if (key.split('?')[0] === noq) return v;
    }
    return undefined;
  }
}

class FakeCacheStorage {
  constructor(fetchImpl) { this.fetchImpl = fetchImpl; this.byName = new Map(); }
  async open(name) {
    if (!this.byName.has(name)) this.byName.set(name, new FakeCache(this.fetchImpl));
    return this.byName.get(name);
  }
  async keys() { return [...this.byName.keys()]; }
  async delete(name) { return this.byName.delete(name); }
  async match(req) {
    for (const c of this.byName.values()) {
      const hit = await c.match(req);
      if (hit) return hit;
    }
    return undefined;
  }
}

const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0)); };

function loadSw() {
  const state = { online: true, failUrls: new Set() };
  const fetchImpl = async (url) => {
    if (!state.online) throw new TypeError('network down');
    const u = new URL(url);
    if (state.failUrls.has(u.href)) throw new TypeError('forced failure');
    fetchSeq += 1;
    const immutable = /immutable|max-age=31536000/.test('immutable') && /\.(js|woff2)$/.test(u.pathname);
    const cc = /\.(js|css|woff2)$/.test(u.pathname) && !u.pathname.endsWith('index.html')
      ? 'public, max-age=31536000, immutable'
      : 'no-store, max-age=0'; // /index.html is no-store on Netlify — the regression seed
    return fakeResponse('BODY:' + u.pathname + '#' + fetchSeq, cc);
  };
  const caches = new FakeCacheStorage(fetchImpl);
  const handlers = {};
  const selfObj = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    location: { origin: ORIGIN },
    clients: { claim: async () => {}, matchAll: async () => [] },
    registration: { showNotification: async () => {} },
    skipWaiting: async () => {},
  };
  const sandbox = {
    self: selfObj,
    caches,
    fetch: (req) => fetchImpl(typeof req === 'string' ? req : req.url),
    Response: { error: () => ({ ok: false, errorResponse: true }) },
    URL,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(read('sokohai-sw.js'), sandbox, { filename: 'sokohai-sw.js' });
  return { state, caches, handlers };
}

function fetchEvent(url, mode = 'navigate') {
  return {
    request: { url, method: 'GET', mode },
    _responded: null,
    _waited: [],
    respondWith(p) { this._responded = Promise.resolve(p); },
    waitUntil(p) { this._waited.push(Promise.resolve(p)); },
  };
}

async function fireInstall(svc) {
  const ev = fetchEvent(ORIGIN + '/', 'navigate');
  svc.handlers.install(ev);
  await Promise.all(ev._waited);
  await settle();
}

async function fireFetch(svc, url, mode) {
  const ev = fetchEvent(url, mode);
  svc.handlers.fetch(ev);
  const res = ev._responded ? await ev._responded : null;
  await settle();
  return { ev, res };
}

console.log('[sw] behaviour');
{
  // Install resilience: one shell file failing must not void the precache.
  const svcA = loadSw();
  svcA.state.failUrls.add(ORIGIN + '/favicon.ico');
  await fireInstall(svcA);
  const cachedA = await svcA.caches.match('./index.html');
  check('install precaches shell even when one file fails', !!cachedA && String(cachedA.body).startsWith('BODY:/index.html'));

  // Online navigation stores the no-store shell; offline then serves it.
  const svc = loadSw();
  await fireInstall(svc);
  const navOnline = await fireFetch(svc, ORIGIN + '/index.html?source=android-hybrid');
  check('online navigation returns network shell', !!navOnline.res && String(navOnline.res.body).startsWith('BODY:/index.html'));
  const stored = await svc.caches.match('./index.html');
  check('no-store shell IS stored in Cache Storage (shellCacheable)', !!stored && stored.body === navOnline.res.body);

  svc.state.online = false;
  const navOffline = await fireFetch(svc, ORIGIN + '/index.html?source=android-hybrid');
  check('offline navigation serves last stored shell (not offline.html/error)',
    !!navOffline.res && String(navOffline.res.body).startsWith('BODY:/index.html'));

  // Immutable hashed bundle: cache-first, then served offline.
  svc.state.online = true;
  const bundleUrl = ORIGIN + '/js/app/sokohai-mod-7.abcdef1234.js';
  const b1 = await fireFetch(svc, bundleUrl, 'cors');
  svc.state.online = false;
  const b2 = await fireFetch(svc, bundleUrl, 'cors');
  check('immutable bundle served from cache offline', !!b1.res && !!b2.res && b1.res.body === b2.res.body);

  // Private/backend routes are never intercepted by the SW.
  const fn = await fireFetch(svc, ORIGIN + '/__fn/getCart', 'cors');
  check('private route (__fn) is never SW-handled', fn.ev._responded === null);
  const admin = await fireFetch(svc, ORIGIN + '/admin/login');
  check('admin surface is never SW-handled', admin.ev._responded === null);
}

/* ------------------------------------------------------------------ *
 * 2) Firestore persistence wiring (bootstrap contract)
 * ------------------------------------------------------------------ */
console.log('[firestore] persistence contract');
{
  const boot = read('js/app/00-bootstrap.js');
  check('bootstrap imports initializeFirestore + persistentLocalCache from the Firestore CDN module',
    /initializeFirestore,\s*persistentLocalCache\s*\}\s*from\s*"https:\/\/www\.gstatic\.com\/firebasejs\/[^"]*\/firebase-firestore\.js"/.test(boot));
  const emulatorIdx = boot.indexOf('if (skh.emulator) {');
  const initIdx = boot.indexOf('initializeFirestore(skh.fApp');
  check('persistence is skipped under the emulator (deterministic tests)',
    emulatorIdx > -1 && initIdx > emulatorIdx);
  check('persistence init is guarded + falls back to getFirestore',
    /try\s*\{\s*skh\.db = initializeFirestore\(skh\.fApp, \{ localCache: persistentLocalCache\(\{\}\) \}\)/.test(boot) &&
    boot.split('skh.db = skh.getFirestore(skh.fApp);').length - 1 >= 2);
  check('skh exposes the persistence helpers for other modules',
    boot.includes('skh.initializeFirestore = initializeFirestore;') &&
    boot.includes('skh.persistentLocalCache = persistentLocalCache;'));
  check('persistence init is guarded to run at most once (no repeated initializeFirestore)',
    boot.includes('if (!skh.db) {'));
  check('cache mode is exposed and failures log SDK error code + full error (never silent)',
    boot.includes("skh.firestoreCacheMode = 'persistent';") &&
    boot.includes("skh.firestoreCacheMode = 'memory-fallback';") &&
    boot.includes('persistErr.code') &&
    boot.includes('Persistence error:\', persistErr);'));
}

/* ------------------------------------------------------------------ *
 * 3) Android bundled shell (sync allowlist + interception guards)
 * ------------------------------------------------------------------ */
console.log('[android] bundled shell contract');
{
  check('sync allowlist bundles css/js/fonts/assets', ['css', 'js', 'fonts', 'assets'].every((d) => SHELL_DIRS.includes(d)));
  check('sync never bundles admin/ or downloads/',
    !SHELL_DIRS.includes('admin') && !SHELL_DIRS.includes('downloads') &&
    !SHELL_FILES.some((f) => f.startsWith('admin/') || f.startsWith('downloads/')));
  check('sync target is native-app/src/main/assets/web', DEST_DIR.replace(/\\/g, '/').endsWith('native-app/src/main/assets/web'));

  const rel = read('tools/release_android.mjs');
  check('release tool rebuilds dist + syncs web assets before assembleRelease',
    rel.includes('tools/build_dist.mjs') && rel.includes('tools/sync_android_web_assets.mjs') &&
    rel.indexOf('sync_android_web_assets.mjs') < rel.indexOf('const apkPath = gradleBuild(name, code);'));

  const kt = read('native-app/src/main/java/com/sokohai/app/native/ui/web/WebMarketplaceScreen.kt');
  check('WebViewClient intercepts offline requests (shouldInterceptRequest)', kt.includes('override fun shouldInterceptRequest('));
  check('interception is GET + trusted-origin + offline only',
    kt.includes('request.method != "GET"') && kt.includes('isTrustedSokoHaiUrl(target)') && kt.includes('webView !== view || isOnline'));
  check('interception serves assets/web files', kt.includes('viewContext.assets.open(bundledPath)'));
  check('path mapping rejects traversal (%2e) and dot segments',
    kt.includes('contains("%2e")') && kt.includes('it == ".."'));
  check('path mapping rejects private surfaces (admin/downloads/__fn/api)',
    kt.includes('"admin", "downloads", "__fn", "__auth", "__fs", "api"'));
  check('extension-less SPA navigations fall back to bundled index.html offline',
    kt.includes('assetPath = "web/index.html"') && kt.includes('request.isForMainFrame'));

  const ktTest = read('native-app/src/test/java/com/sokohai/app/mobile/ui/screens/marketplace/MarketplaceOfflineStateTest.kt');
  check('Kotlin unit tests cover bundled mapping + mime',
    ktTest.includes('bundledAssetPathMapsShellAndStaticFiles') && ktTest.includes('bundledMimeTypesCoverShellAssets'));
}

/* ------------------------------------------------------------------ *
 * 4) Existing persistent queues (unchanged, still the sync backbone)
 * ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ *
 * 5) Verifier script contract (verify-android-offline.ps1, if present
 *    beside the repo checkout). Conditional: the ps1 lives outside the
 *    repo, so a fresh clone without it must not fail this suite.
 * ------------------------------------------------------------------ */
console.log('[verifier] verify-android-offline.ps1 contract');
{
  const ps1Path = path.join(ROOT, '..', 'verify-android-offline.ps1');
  if (!fs.existsSync(ps1Path)) {
    check('verifier script present beside repo (absent in this checkout - skipped)', true);
  } else {
    const ps1 = fs.readFileSync(ps1Path, 'utf8');
    check('verifier runs TARGETED and FULL Gradle unit suites as separate gated steps',
      ps1.includes(':testDebugUnitTest --tests') && /gradlew\.bat :testDebugUnitTest\s*\r?\n/.test(ps1));
    check('verifier runs npm test (--keep-going) as its own gated step',
      ps1.includes('npm test -- --keep-going'));
    check('verifier asset comparison is case-sensitive (Ordinal) with duplicates + private guards',
      ps1.includes('[System.StringComparer]::Ordinal') && ps1.includes('OrdinalIgnoreCase') && ps1.includes('duplicate ZIP entries'));
    check('verifier protects the Gradle location stack with try/finally',
      ps1.includes('Push-Location') && ps1.includes('finally') && ps1.includes('Pop-Location'));
    check('verifier verdicts: FULL PASS precedence, PARTIAL (exit 2) on skips',
      ps1.includes('FULL PASS') && ps1.includes('PARTIAL (exit 2)'));
  }
}

console.log('[outbox] existing queues intact');
{
  const pub = read('js/app/102-publish-outbox.js');
  check('publish outbox flushes on reconnect with stable clientId', pub.includes("addEventListener('online'") && pub.includes('clientId'));
  const chat = read('js/app/146-chat-outbox.js');
  check('chat outbox persists to localStorage with stable ids', chat.includes("'skh_chat_outbox_v1'") && chat.includes('localStorage'));
  const boot = read('js/app/00-bootstrap.js');
  check('cart persists locally (sokohai_cart)', boot.includes("setItem('sokohai_cart'"));
}

console.log('\n[offline-persistence] ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
