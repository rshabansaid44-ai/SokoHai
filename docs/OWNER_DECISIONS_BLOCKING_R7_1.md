# Owner decisions still blocking deployment — R7.1

Each item is a decision or an action only the Owner can take. Nothing here was done by this work.

| ID | Decision / action | Why it blocks | Ref |
|---|---|---|---|
| D1 | Accept the stock credit check as implemented (product, quantity, movement type, actor) or require a destination store/branch match too | Transfers record the destination branch as a name only | docs/D1_STOCK_TRANSFER_CREDIT_R7.md |
| D2a | Set the legacy token maximum age (hours) or cutoff date (`STK_LEGACY_MAX_AGE_HOURS`) | Enabling it invalidates old unused legacy transfers | docs/D2_LEGACY_TOKENS_R7.md |
| D2b | Approve a production run of the legacy token migration (hash plaintext) | Production data change; needs explicit approval | tools/stock_transfer_legacy_tokens_migration.mjs |
| D3 | Approve any production migration or deployment | Standing rule | docs/OWNER_DECISIONS_BLOCKING_R7.md |
| D4 | Enable legacy `orders` read retirement in production (only after the sellerId backfill is approved, applied, and the REVIEW list is empty) | Default OFF; legacy-only rows stay hidden until then | js/app/00-bootstrap.js; tools/test_owned_docs_paged_emulator.mjs |
| D5 | Keep minSdk 24 (current, matches the tracked APK) or lower to 23 (direct-dependency floor) | Release policy; transitive dependencies not resolved here | evidence/android/MINSDK_ANALYSIS_R7.md |
| D6 | Choose the Android build environment (GitHub Actions, local machine, or cloud VM) and approve the first run | This host cannot complete the Gradle build; CI was not triggered | docs/ANDROID_BUILD_ALTERNATIVES_R7.md |
| D6b | Provide the five release secrets for CI (keystore, passwords, alias, google-services.json) | Without them the release job refuses to publish | .github/workflows/android-release.yml |
| D8 | Untrack `native-app/app/google-services.json` (git rm --cached, approval needed) and restrict or rotate the Firebase Android API key | The copy is tracked; the ignore rule pointed at the wrong path (fixed) | tools/test_google_services_tracking.mjs |
| D9 | Approve removing from the index the 9 stale top-level directories (or moving them to an archive outside the repo) | Stale, unreferenced by build; not deleted | docs/D9_D13_ASSET_BACKUP_PLAN_R7.md |
| D13 | Approve untracking the 10 tracked backup files; decide whether Git history must be rewritten (recommended: no) | Backups are tracked; history rewrite is destructive | docs/D9_D13_ASSET_BACKUP_PLAN_R7.md |
| D-PP-1 | Keep the code default `PESAPAL_BASE_URL` = live host (guarded by project id) or change to a fail-closed default | Live is the default when the variable is unset; guard refuses it outside sokonet-3b847 | tools/test_pesapal_config_validation.mjs |
| D-PP-2 | Provide PesaPal sandbox credentials for a live-sandbox check (not done; no credentials used) | Offline tests only so far | tools/pesapal_sandbox_check.mjs |
| D-AC-1 | Perform the App Check Console steps (site key, Play Integrity, monitoring, then enforcement) and decide enforcement timing | Enforcement is OFF; enabling can break unverified clients | docs/APP_CHECK_R7.md |
| D7 | Approve or revise the MA-13 deploy guard | Deploy guard behaviour | tools/deploy_guard.mjs |
| D10 | Confirm preview hosts map to production Firebase (or configure a separate demo project) | Preview environment has no demo Firebase project configured | js/00-config.js |
| D11 | PesaPal sandbox credentials (same as D-PP-2) | — | — |
| D12 | Android signing key ownership and storage | Release signing | .github/workflows/android-release.yml |
