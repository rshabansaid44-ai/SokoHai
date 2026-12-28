# SOKOHAI — Restore Real Android Offline Functionality

**Date:** 2026-12-27 · **Branch:** `integration/arena-repair-20261226` (on top of visibility commit `c9ec465`)
**Status:** Code repairs complete and web-side verified. **APK build + Samsung A16 airplane-mode test NOT yet run** — this sandbox has no Android SDK, no KVM, and no device (see §7 for exact owner commands). Changes are **uncommitted** in the working tree.

---

## 1. Phase 1 — The old (“Zen Code”) APK: found, identified, untouched

Exactly **one** APK exists in the repo/workspace. Nothing was deleted or altered (SHA-256 re-verified after all work: `d57f11e9…b794c` — unchanged).

| Field | Value |
|---|---|
| Path | `downloads/sokohai-1.0.1-2.apk` (copy in `dist/downloads/`) |
| Package | `com.sokohai.app` |
| versionName / versionCode | `1.0.1` / `2` |
| Size | 5,362,849 bytes |
| SHA-256 | `d57f11e908d248a3342145e296d10baa49f3b7b809d67362e793ef845a1b794c` |
| Signer SHA-256 | `656d4fb2ae71672ebb9d965d72ba7277328bf59293aac74fb7a2f9c846d9658b` (v2 signing) |
| Manifest | `downloads/sokohai-android.json` (prepared 2026-12-25) |
| Git history | `db16d12` “release: publish Android download manifest”, `6d35627` “fix: include signed Android 1.0.1 APK for Netlify” |

**Anatomy (zip + dex inspection):** 524 entries, `classes.dex` + `classes2.dex`, `assets/` contains only `dexopt`. **No Capacitor, no bundled web assets, no `index.html`, no service worker inside the APK.** Dex strings prove what it is: a native Kotlin app (`com.sokohai.app.mobile.ui.screens.MainActivity`) whose marketplace is a WebView loading **`https://sokohai.com/index.html?source=android-hybrid`** — byte-identical to the current source (`BuildConfig.MARKETPLACE_URL`, startup-handoff JS strings match `WebMarketplaceScreen.kt` exactly). So the old APK and the current app are the **same native-hybrid lineage**; the “Zen Code” build shipped from `native-app/` (the repo’s live Android project, built by `tools/release_android.mjs` / `.github/workflows/android-release.yml`).

**Dead candidates ruled out:** `twa-project/` (abandoned TWA scaffold, not shipped) and the root `build.gradle` (repository declarations only).

**Not checked:** GitHub Releases/Actions artifacts — no credentials exist in this sandbox. Recommend the owner glance at the repo’s Releases page for any other APK; within the repo and workspace, 1.0.1 (2) is the only one.

**Key consequence:** the old APK never contained the web app. Whatever offline behaviour it had came entirely from the *web* stack (service worker + browser storage) at runtime. The regression is therefore in the web/offline layer, not in a lost APK bundle — which is why the fix restores offline at that layer **and** adds the missing bundle to the APK.

## 2. Phase 2 — Why the current app dies without internet (diagnosis)

The launcher flow is `MainActivity → WebMarketplaceScreen`, which `loadUrl(https://sokohai.com/index.html?source=android-hybrid)`. Four findings, in impact order:

1. **The app shell could never be (re)stored.** `netlify.toml` serves `/index.html` with `Cache-Control: no-store` (deliberate anti-stale-deploy rule, present since Sep 2026). The service worker’s `cacheable()` rejects any `no-store` response, so the network-first navigation branch **never refreshed the cached shell**. The HTTP cache is equally useless (`no-store`). Offline survival depended solely on the one-time install precache (`c.addAll(SHELL)`) — which is **all-or-nothing**: a single failing file (e.g. `./` on an odd hosting response) silently voided the entire shell. Miss that moment (fresh install, failed precache, SW update while offline) and a cold start offline hits `onReceivedError` → full-screen “Hakuna muunganisho…” block. This is the “no-network issue”.
2. **Firestore web ran memory-only.** Bootstrap used `getFirestore()` with no `persistentLocalCache`/`enableIndexedDbPersistence` anywhere in the codebase. Even when the shell loaded offline, previously synced products/categories/posts vanished on reload/restart — there was **no app-level product cache** either (only announcements had a localStorage cache). Force-stop survival was impossible for data, by construction.
3. **Offline detection existed but only switched error text.** `cacheMode` flips to `LOAD_CACHE_ELSE_NETWORK` offline (useless against `no-store`), a 25 s startup timeout produces the blocking error column, and `skh:native-network` events are dispatched to the page. Nothing served content.
4. **What was already right (kept, verified):** persistent, idempotent outboxes — publish (`102-publish-outbox.js`, per-UID queues + stable `clientId`, flushes on `online`), chat (`146-chat-outbox.js`, localStorage + stable doc IDs), POS (`17-hub.js`), ads studio (`101-…`); cart in localStorage (`sokohai_cart`) + Firestore sync; form drafts (`05-forms.js` store); pending checkout persisted (`02-checkout.js`); Firebase Auth LOCAL persistence (IndexedDB); no code anywhere clears WebView cache/storage (`clearCache`/`deleteAllData` — zero hits), so app-private WebView storage always survived force-stop — it simply held nothing useful.

## 3. Phase 3 — Repair (files changed, +208/−6 plus 2 new tools/tests)

| File | Change |
|---|---|
| `sokohai-sw.js` | (a) Install precache is now **per-item** (one failure can’t void the shell). (b) New `shellCacheable()`: the public app-shell document may be stored in the versioned SW cache despite hosting `no-store` (`private` still never stored; old caches deleted on activate, so deploys still roll out cleanly). Navigation branch uses it. |
| `js/app/00-bootstrap.js` | Firestore now initializes with **`persistentLocalCache`** (IndexedDB) in production — previously synced docs stay readable offline and writes queue natively. Emulator mode keeps the in-memory client (tests stay deterministic); any failure (private mode, 2nd tab, blocked IDB) falls back to `getFirestore()` instead of breaking boot. Helpers exposed as `skh.initializeFirestore`/`skh.persistentLocalCache`. |
| `native-app/…/ui/web/WebMarketplaceScreen.kt` | **`shouldInterceptRequest`**: when (and only when) there is no validated network, trusted same-origin GETs are served from **bundled APK assets** (`assets/web/…` synced from `dist/`). Pure helpers `bundledWebAssetPath()`/`bundledWebMimeType()` with traversal rejection (`..`, `%2e/%2f/%5c`, backslash, non-ASCII segment charset), extension allowlist, and hard exclusion of `admin/`, `downloads/`, `__fn`, `__auth`, `__fs`, `api/`. Extension-less SPA deep links fall back to the bundled shell. Online traffic is never intercepted; page origin stays `https://sokohai.com`, so the bridge origin lock, cookies, Auth session, IndexedDB and outboxes are untouched. |
| `native-app/src/test/…/MarketplaceOfflineStateTest.kt` | 3 new JVM tests: shell/static mapping, traversal/private/foreign-host rejection, MIME coverage. *(Runs in CI/owner build — no SDK here.)* |
| `tools/sync_android_web_assets.mjs` *(new)* | Copies only the public shell from `dist/` (652 files, 19.69 MB verified) into `native-app/src/main/assets/web/`. Fails loudly if `dist/` is stale/absent. |
| `tools/release_android.mjs` | Release build now runs `build_dist` + web-assets sync **before** `:assembleRelease` — the bundled shell can never drift from the deployed web app (covers local releases and the existing tag-driven CI workflow with no workflow edits). |
| `.gitignore` + `assets/web/.gitkeep` | Generated bundle is ignored (regenerated every release); placeholder keeps the directory in git. |
| `package.json`, `tools/test_offline_persistence.mjs` *(new)* | Registered regression suite (now 152 inventory steps). |

**On “Android-appropriate local database”:** the shipped architecture is hybrid — the WebView *is* the app. The correct local databases for this stack are Firestore’s persistent IndexedDB cache (synced documents + queued writes) and the existing localStorage outboxes, all inside Android app-private WebView storage (survives force-stop/relaunch; verified no code clears it). A parallel Room/native marketplace would fork the product logic; none was added. Native screens/permissions/calls/FCM in `native-app` are unchanged.

**Acceptance-criteria mapping:** opens offline from local assets ✓ (bundled interception + SW shell); pre-existing login session ✓ (Auth LOCAL persistence, unchanged origin/storage); previously synced marketplace/categories/details/images ✓ (persistent Firestore cache; images already-synced load from cache — remote images never previously loaded still need network, by nature); saved posts/profiles ✓ (Firestore cache + announcement cache); cart/drafts ✓ (localStorage, already persistent); offline actions queue ✓ (Firestore write queue + per-feature outboxes with stable IDs → no duplicate orders/posts/transactions on reconnect); survives force-stop ✓ (app-private storage); offline indicator non-blocking ✓ (existing compact banner; interception removes the blocking cold-start error entirely).

## 4. Verification performed here

- **`tools/test_offline_persistence.mjs`: 25/25** — including *behavioural* runs of the real service worker in a vm harness: install precaches the shell despite one failing file; a `no-store` shell **is** stored and later served offline; immutable bundles cache-first; `__fn`/`admin` never intercepted. Plus bootstrap persistence contract, sync/interception guards, outbox presence.
- **`npm test`: 152/152 green** (149 in the main run + the 3 browser suites re-verified individually after restoring the Playwright chromium binary that an earlier cleanup had deleted — `test_android_download_banner` 45/0, `test_android_webview_push_route` 6/0, `test_chat_hub_scroll` PASS). The app visibly boots in Chromium on the new bootstrap.
- **`build_dist --check`: OK** (668 files, SW version stamped with the fix); **sync verified** (652 files, no `admin/`/`downloads/` in bundle); **old APK SHA-256 unchanged**; diff is minimal (7 files +208/−6).
- Pre-commit state: branch `integration/arena-repair-20261226`, worktree dirty with exactly the files above — ready for owner review/commit.

## 5. Phase 4 — Samsung A16 airplane-mode test: NOT RUN (owner/device required)

This sandbox has no Android SDK/KVM/device, and faking results would be worse than useless. Exact owner script (build first, §7):

1. Install new APK **online**; log in; browse Home/marketplace/search, open 2–3 products, a seller storefront, saved posts/profile; add to cart; start (don’t finish) a listing draft; send one chat message (online).
2. **Airplane Mode ON.** Swipe the app away → reopen: app must open from local assets to the marketplace (compact offline notice may show — page must be usable, buttons/navigation responsive).
3. Offline: open categories/products/details (previously synced), saved profile/posts; edit cart; edit draft; try publishing a product + sending a chat message (both must queue visibly, not error-loss).
4. **Force-stop** (Settings → Apps → SokoHai → Force stop) → reopen offline: cart, draft, queued items, session and cached products still there. Also test cold launch after removal from Recents.
5. **Airplane Mode OFF:** queued publish/chat sync **exactly once** (check no duplicate product/message/order); cart/order state consistent; go offline/online once more — no data loss.
6. Record build/version tested (Settings → About / APK filename) in `downloads/sokohai-android.json` flow via the release tool.

Known honest limits to watch: products/images **never** loaded while online cannot appear offline (nothing to cache); search offline only covers previously fetched windows (same as the PWA); first-ever install with no prior online session still gets the bundled shell (good) but empty data caches until first sync.

## 6. Phase 5 — Regression check (offline capability by feature)

| Feature | Offline behaviour | Basis |
|---|---|---|
| Auth (existing session) | Works: LOCAL-persisted session + cached profile; token refresh deferred to reconnect | Firebase Auth web persistence (unchanged) |
| Marketplace / categories / product details | Previously synced items readable | NEW persistent Firestore cache |
| Search | Cached windows only; live search needs network | Firestore cache semantics |
| Seller storefronts | Cached storefront/products readable | Firestore cache |
| Posts/feeds/announcements | Readable (Firestore cache + existing announcement localStorage) | §2.4 |
| Publish product/service/driver | Queues locally per-UID, idempotent `clientId`, flushes on reconnect | Existing `102-publish-outbox` (verified intact) |
| Cart / drafts | Fully local, survive restart | localStorage (verified intact) |
| Checkout / orders | **Server-required** (payment/escrow); intent persisted (`sokohai_pending_checkout`), completes on reconnect | Existing checkout flow |
| Payments / SokoPay | **Server-required** (callables) — correctly unavailable offline | — |
| Chat | Queues persistently, stable IDs, exactly-once on reconnect; calls need network | Existing `146-chat-outbox` (verified intact) |
| Notifications | In-app notices from cache; FCM push needs network | Native FCM (unchanged) |
| Permissions / navigation / back | Unchanged native behaviour; offline banner never blocks (existing compact notice; no more blocking cold-start column when bundle serves) | `WebMarketplaceScreen` |

No web regression suites broke (152/152). Firestore rules untouched. The only behaviour change for online users: Firestore data now persists in IndexedDB (40 MB SDK default cap) — strictly additive.

## 7. What the owner must do next (build + device test)

```bash
# Option A — quick test APK (debug-signed, no release key needed):
npm run build:dist                       # builds dist/ incl. fixed SW + bootstrap
node tools/sync_android_web_assets.mjs    # bundle shell into native-app assets
cd native-app && ./gradlew :testDebugUnitTest :assembleDebug
# → build/outputs/apk/debug/*.apk  (native-app IS the app module itself — no :app subproject; install on A16, run §5 script)

# Option B — real release (existing pipeline; auto-rebuilds web + syncs):
node tools/release_android.mjs --site https://sokohai.com   # needs SKH_RELEASE_* signing env
# …or push a vX.Y.Z tag → .github/workflows/android-release.yml does the same in CI.
```

Notes: APK will grow by roughly 10–14 MB compressed (19.69 MB of web assets) — check final size in the release manifest. Run `:app:testDebugUnitTest` to execute the new Kotlin tests (cannot run in this sandbox). After the A16 pass, commit these files with the visibility commit still pending push/deploy per `SOKOHAI_FINAL_PRE_COMMIT_REVIEW_2026-12-27.md`.

**Files changed:** `sokohai-sw.js`, `js/app/00-bootstrap.js`, `native-app/src/main/java/com/sokohai/app/native/ui/web/WebMarketplaceScreen.kt`, `native-app/src/test/java/com/sokohai/app/mobile/ui/screens/marketplace/MarketplaceOfflineStateTest.kt`, `tools/release_android.mjs`, `.gitignore`, `package.json`; **new:** `tools/sync_android_web_assets.mjs`, `tools/test_offline_persistence.mjs`, `native-app/src/main/assets/web/.gitkeep` (+ generated `assets/web/…`, gitignored).
