# Report: admin.sokohai.com "Environment not configured" (unknown-host)

Date: 2026-12-30. Scope: code/config in the repo only. No deploy, no push, no production database,
Firebase, DNS, claims, or secrets were touched.

## 1. Root cause

`js/00-config.js` → `FIREBASE_ENVIRONMENTS.production.hosts` listed only:
`sokohai.com`, `www.sokohai.com`, `sokohaicom.netlify.app`, `sokohaimarket.netlify.app`.

`skhResolveFirebaseEnv()` (fail-closed, called by `js/app/00-bootstrap.js` before `initializeApp`)
returns `reason: 'unknown-host'` for any host not on a list, so the page showed
"Environment not configured" and Firebase was never started. `admin.sokohai.com` was not on the list.

Production Firebase project (from the config, and matching `.firebaserc` default): **`sokonet-3b847`**.
The production SDK config in `00-bootstrap.js` has `projectId: 'sokonet-3b847'`, and the gate checks it matches.

## 2. Fix

| File | Change |
|---|---|
| `js/00-config.js` | Added `'admin.sokohai.com'` as an explicit entry in `FIREBASE_ENVIRONMENTS.production.hosts`, with a comment. No wildcard. Same project and config as `sokohai.com`. |
| `tools/test_firebase_env.mjs` | 9 new regression tests (see §4). |
| `tools/test_canonical_domain.mjs` | Parity test now accepts `admin.sokohai.com` as a production client host, and asserts it is **not** a PesaPal return origin. |

Not changed, by design:
- `functions/site-domain.js` `PRODUCTION_ORIGINS` is the **PesaPal return-URL allowlist** (anti open-redirect,
  used in `functions/index.js` ~2188). Adding the admin host there would let payment redirects land on the admin
  surface. It stays unchanged, and the test guards this.
- `netlify.toml` already has the rewrite `https://admin.sokohai.com/*` → `/admin/index.html` (status 200).
- The fail-closed gate, the unknown-host behaviour, and `initializeApp` (still exactly one) are unchanged.

Backup of the two changed files before editing, with SHA256: `/home/user/backups/admin-host-fix-20261230-150653/`.

## 3. Authentication and admin project

- `admin.sokohai.com` resolves to `{ projectId: 'sokonet-3b847', authDomain, apiKey, appId, storageBucket }`,
  identical to `sokohai.com` (test asserts this field by field).
- `js/admin/portal.js` reads `skh.firebaseEnv` set by the gate and creates no Firebase app of its own (test).
- App Check: `APP_CHECK_SITE_KEY` is empty in the repo, so the key is the same for both hosts (unchanged behaviour).
- CSP: `netlify.toml` uses `Content-Security-Policy-Report-Only`, so nothing is blocked. No CSP change was needed.

**Owner action still needed (outside the repo):** Firebase Console → Authentication → Settings →
Authorized domains → add `admin.sokohai.com`. Without it, Firebase sign-in is refused on that host even once DNS works.

## 4. Tests

| Test | Result |
|---|---|
| `tools/test_firebase_env.mjs` (before) | 34 / 0 |
| `tools/test_firebase_env.mjs` (after, 9 new) | **43 / 0** |
| Negative check: old `00-config.js` with new tests | 4 of the new tests FAIL, as expected (exit 1) |
| `tools/test_canonical_domain.mjs` | exit 0 (was exit 1 with the first edit; test updated as in §2) |
| `tools/test_admin_portal_separation_contract.mjs` | exit 0 |
| `tools/test_netlify_headers.mjs` | 7 / 0 |
| `tools/test_static_quality.mjs` | 38 / 0 |
| `tools/test_app_check.mjs` | 14 / 0 |
| `tools/test_legal_pages.mjs` | 105 / 0 (earlier run) |
| `tools/build_dist.mjs --check` | OK (dist rebuilt, public files only) |
| `tools/build_html.py check` | OK, byte-exact |
| `tools/verify_minify.mjs` | 0 tokenize errors |

New regression coverage: `sokohai.com` and `www.sokohai.com` still production; `admin.sokohai.com`
(and `ADMIN.SOKOHAI.COM`, trailing dot) → production `sokonet-3b847`; admin uses the same project config;
no `*` in the host list and the admin host appears once; look-alikes and sub-subdomains stay `unknown-host`
(`evil-admin.sokohai.com`, `admin.sokohai.com.evil.example`, `admin-sokohai.com`, `admin.sokohai.co`,
`x.admin.sokohai.com`, `anything.sokohai.com`, `api.sokohai.com`, and others); the admin host never gets staging
or emulator config; a broken production config is refused (no fallback); admin route rewrite exists.

**Pre-existing failures, not caused by this change** (verified by re-running them with the old `00-config.js`;
same results): `test_offline_persistence` (1 fail), `test_users_privacy_inventory` (1 fail),
`verify_android_release` (exit 2), `test_c1_exposure_local` (exit 2),
`test_functions_resilience` (`ReferenceError: normalizeEmail`).

Not run: the browser suites against `admin.sokohai.com`. Loading that host in a browser would initialise the
**production** Firebase project, which this task forbids. Browser checks should run after deploy, on a staging
environment, or against the emulator.

## 5. Incident: accidental Android asset sync (reverted)

While running tests, `tools/test_android_release_verify.mjs` executed `tools/release_android.mjs`, which calls
`tools/sync_android_web_assets.mjs`. That **copied web assets into `native-app/src/main/assets/web/`**
(6 tracked files changed, 2 untracked files created: `js/admin/console-modules.js`,
`js/admin/dev-phone-mfa-guard.js`). This violated the instruction not to sync Android yet.

Fix applied:
- Current state saved to `/home/user/backups/admin-host-fix-20261230-150653/native-after-accidental-sync/`.
- `git checkout HEAD -- native-app/src/main/assets/web`; the two untracked files were moved (not deleted) to
  `…/moved-untracked/`.
- `git status --short native-app` is now empty (identical to HEAD).

Also: `dist/` was rebuilt by `build_dist.mjs --check` (gitignored build output, expected).

**Do not run `tools/test_android_release_verify.mjs` or `release_android.mjs` again before Android is approved.**

## 6. Remaining steps (owner)

1. **Confirm the production Netlify site and host list.** The task names `sokohaico.netlify.app`, but the repo's
   production list has `sokohaicom.netlify.app` and `sokohaimarket.netlify.app`. `sokohaico.netlify.app` is not
   in the config and was **not** added (not verified). Confirm which Netlify sites serve production.
2. **Netlify:** add `admin.sokohai.com` as a domain alias on the production site, then add the DNS record it gives
   (CNAME `admin` → the Netlify target). Check with `nslookup admin.sokohai.com`.
3. **Firebase Auth:** add `admin.sokohai.com` to Authorized domains for project `sokonet-3b847`.
4. **Deploy** the production site with this change (requires your explicit approval).
5. **Post-deploy smoke test** on `https://admin.sokohai.com/`: page loads, no "Environment not configured", sign-in
   reaches `sokonet-3b847`, and an ordinary account is refused by the admin gate.
6. **Git:** repo `origin` is `rshabansaid44-ai/SokoHai`, while the task names `ramadhancripto/SokoHai`. Confirm the
   target repo before any push. Nothing has been committed or pushed.

## 7. Git state

- Branch `admin-portal-r2-2026-12-29`, HEAD `e20af54`, unpushed.
- Changed in this task: `js/00-config.js`, `tools/test_firebase_env.mjs`, `tools/test_canonical_domain.mjs`,
  this report. `native-app/`: clean (reverted, §5).
- Other uncommitted work from earlier sessions was left in place (Phase 1 and earlier admin work).

## 8. Second verification pass (current state)

Checked on the working tree; nothing committed, pushed, deployed or synced.

**Corrections to §5 and §7**
- `js/admin/console-modules.js` and `js/admin/dev-phone-mfa-guard.js` are **tracked** in HEAD. They are not untracked
  files from the sync. Both current files are byte-identical to the copies in `moved-untracked/`
  (md5 `91ef4e69…` and `054fbebe…`). `dev-phone-mfa-guard.js` matches HEAD. `console-modules.js` differs from HEAD
  (uncommitted work from earlier sessions). It was not produced by this task. How it came back into `js/admin/`
  is not recorded; this needs checking.
- `js/admin/portal.js` also has uncommitted earlier-session changes (REPAIR 2026-12-29: `tokenSuper` / activation).
  Those are not part of this admin-host fix.
- `native-app/`: 0 changed entries (clean).

**Changed by the admin-host fix:** `js/00-config.js` (adds `admin.sokohai.com` to the production host list),
`tools/test_firebase_env.mjs` (+41 lines, admin cases), `tools/test_canonical_domain.mjs` (admin excluded from the PesaPal parity check).

**Results (today):** `test_firebase_env.mjs` 43 passed, 0 failed. `test_canonical_domain.mjs` exit 0.
`build_html.py check` CHECK OK. Syntax check OK for `js/00-config.js`, `js/app/00-bootstrap.js`, `js/admin/portal.js`.

**Routing and CSP:** `netlify.toml` rewrites `admin.sokohai.com/*` to `/admin/index.html`. The CSP in `netlify.toml`
is `Content-Security-Policy-Report-Only`, so it does not block the admin host. `functions/site-domain.js`
`PRODUCTION_ORIGINS` deliberately still excludes the admin host (PesaPal return URLs).

**Open security finding (not changed, owner decision):** `js/00-config.js` `skhResolveFirebaseEnv` (present in HEAD) routes
any host ending in `.arena.site` or `.e2b.app` to the **production** Firebase project `sokonet-3b847`. That is a
suffix rule, not an explicit host list, and it conflicts with "no wildcards / unknown hosts blocked".
Tightening it would change the preview workflow, so it was left as is pending approval.

**Owner steps still open:** Netlify domain alias and DNS for `admin.sokohai.com`; Firebase Auth Authorized domains for
`sokonet-3b847`; confirm the production Netlify site name (`sokohaico.netlify.app` is not in the config); deploy and
post-deploy smoke test, all with explicit approval.
