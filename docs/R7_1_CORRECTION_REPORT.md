# SOKOHAI R17 — R7.1 correction report (session 3)

Repository: /home/user/work/sokohai-r17-fixes   Branch: fix/r17-security-2026-12-29   Base HEAD: 2cfb1d8bf26dd84f7efb136609cf4b914a270428
Uncommitted. No commit, push, merge, deploy, production write, deletion or Git removal.

## Status per item
| Item | Status | Evidence |
|---|---|---|
| D1 stock transfer verified credit | FIXED | docs/D1_STOCK_TRANSFER_CREDIT_R7.md; FAIL-before A–E; PASS-after 7/0; E2E 16/0; tokens S1–S10 |
| D2 legacy tokens gate + migration | FIXED in code (default OFF); migration NOT applied to production | docs/D2_LEGACY_TOKENS_R7.md; 10/0 emulator; FAIL-before 3+4 |
| D4 owned-docs legacy reads | FIXED (code/tests); production retirement flag NOT enabled (OPEN, D4) | tools/test_owned_docs_paged_emulator.mjs PHASE A/B/C OK; tools/test_owned_docs_retirement_gate_static.mjs 5/0 |
| D5 minSdk | ANALYSED; config kept at 24 (OPEN, D5) | evidence/android/MINSDK_ANALYSIS_R7.md (floor 23 from 41 resolved artifacts); tools/test_android_minsdk_consistency.mjs 5/0; FAIL-before check 4 |
| D8 google-services.json | PARTIALLY FIXED: ignore rule and gate comment corrected; tracked copy remains (OPEN, D8) | tools/test_google_services_tracking.mjs 4 PASS, 1 OPEN; FAIL-before 1 and 3 |
| D9/D13 stale assets and backups | INVENTORY + verification DONE; nothing removed (OPEN, D9/D13) | docs/D9_D13_ASSET_BACKUP_PLAN_R7.md; evidence/d9_d13/d9_inventory.tsv; tools/test_asset_backup_separation_guard.mjs 6 PASS, 2 OPEN |
| Android build alternatives | DOCUMENTED; NOT built; CI NOT triggered (BLOCKED on host; OPEN, D6) | docs/ANDROID_BUILD_ALTERNATIVES_R7.md; tools/test_android_ci_config.py 6/0 |
| PesaPal offline tests | PASS (offline/stub only) | stub 38/0 (0 defect); guards 10/0; status authz 6/0; idempotency 5/0; config validation 12/0 |
| App Check | offline/emulator PASS (14/0); Console action documented, NOT executed (OPEN, D-AC-1) | docs/APP_CHECK_R7.md |
| Full regression | npm test --keep-going 187/0/0; build_dist --minify --check exit 0 (673 files); R7 static chain 8 suites PASS | logs/ |

## Not proven
- Android APK build: not built (BLOCKED on this host).
- Transitive Android dependency minSdk: not resolved (needs Gradle on a capable machine).
- App Check enforcement behaviour: not verified (emulator does not enforce).
- PesaPal live behaviour: not tested (no credentials, no network calls).
- Production data: not examined or changed.

## Tests changed in this session (to be reviewed)
- tools/test_r17_fix_stock_transfer_tokens.mjs: S9 fixture corrected for the D1 rule (now asserts refusal first).
- tools/test_stock_transfer_finalize_credit.mjs: case E uses a direct forged-actor movement fixture (inventoryAdjust refuses the staff credit).
- tools/test_stock_transfer_legacy_tokens_emulator.mjs: fixtures now use random tokens (first run had a token collision).
