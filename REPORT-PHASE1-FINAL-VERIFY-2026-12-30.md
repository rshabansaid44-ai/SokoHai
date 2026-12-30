# Phase 1 — Ripoti ya mwisho ya uthibitisho (DEV, 2026-12-30)

Hali: **imethibitishwa lokali; haijacommit, haijapushiwa, haijaunganishwa, haijadeploy.** Hakuna andiko lolote kwenye production, Firebase production, wala Android assets.

## 1. Mabadiliko ya msimbo (uncommitted)

| Faili | Mabadiliko |
|---|---|
| `functions/authz.js` | `audit.read` imeondolewa kwenye `LEGACY_ADMIN_PERMISSIONS` (plain admin hana audit kwa default). |
| `functions/pilot-ops.js` | `adminMoneyWatch` → `requirePermission(req, 'finance.read', 'ADMIN_MONEY_WATCH')` badala ya `isAdmin(req)`. |
| `functions/setup-status.js` | `adminSetupStatus` → `requirePermission(req, 'finance.read', 'ADMIN_SETUP_STATUS')` badala ya `isAdmin(req)`. |
| `functions/control-plane.js` | `applyControlGates` inakili `__skhLaunchFeature` kwenye wrapper (metadata tu; runtime haibadiliki). |
| `tools/test_sokohuru_launch_gates_emulator.mjs` | 168 → 208 callables; orodha ya 4 `cc*` recovery callables zisizo na label (zimeandikwa wazi). |
| `tools/test_phase1_permissions_emulator.mjs` | **Mpya.** Permission tests (12). |
| `tools/test_admin_agent_authority.mjs` | Test ya audit: plain admin anakataliwa; finance admin anaruhusiwa (tabia mpya). |
| `tools/test_security_hardening_phase1_emulator.mjs` | Assertion ya `audit.read` sasa inathibitisha plain admin hana, finance ana. |

Backup ya hali kabla ya mabadiliko: `/home/user/backups/phase1-final-verify-20261230-153923/pre-B/`.

## 2. Matokeo ya tests (dhidi ya emulators: Auth 9099, Firestore 8085, project `demo-sokohai`)

- Gates (`test_sokohuru_launch_gates_emulator.mjs`): **19 passed, 0 failed.** 58/58 money/delivery callables gated; 5/5 schedules gated; 208 callables zote zipo.
- Permissions (`test_phase1_permissions_emulator.mjs`): **12 passed, 0 failed.** Plain admin hana `audit.read` wala `finance.read`; `adminMoneyWatch` na `adminSetupStatus` zinamkataa plain admin na kila kukataliwa kunaandikwa kwenye `admin_audit_log`; finance admin anasoma zote mbili; finance admin si Super Admin; super admin bado ana ruhusa zote.
- Admin & agent authority: **9 passed, 0 failed** (baada ya kusasisha test ya audit).
- Hardening Phase 1: **106 passed, 0 failed** (baada ya kusasisha assertion ya `audit.read`).
- Suite nzima ya `test:emulator` (faili 15 za msingi + 2 mpya): kila moja imepita isipokuwa zile mbili zilizorekebishwa hapo juu, ambazo sasa zinapita.
- Admin subdomain: `test_firebase_env.mjs` **43/0**; `test_canonical_domain.mjs` **pass**; `build_html.py check` **CHECK OK** (byte-exact).
- `node --check` kwenye `functions/*.js` yote: **OK.**

## 3. Server ya local (5055)

- Port 5055 tayari ilikuwa inatumiwa na `node functions/local-server.js` kutoka kwenye repo hili (pid 12632). Jaribio langu la kuanzisha server nyingine lilishindwa (address in use) bila athari yoyote. Sikuisimamisha.
- `/` → 200; `/admin/` → 200 (title "SokoHai Admin"); `/js/00-config.js` → 200.
- Server inaingiza `SKH_EMULATOR` = `demo-sokohai`, Firestore 127.0.0.1:8085, Auth http://127.0.0.1:9099. Ni emulator tu.

## 4. Backup

- `working-tree.tgz` (81 MB) inasomeka (10,839 entries). `tar` ilitoa exit 1 wakati wa kuunda. Archive ina toleo la **kabla** ya mabadiliko ya `authz.js` na `control-plane.js`. Nakala za `pre-B/` zinalingana nazo. Mabadiliko ya `pilot-ops.js`, `setup-status.js` na test ya gates yako kwenye archive.

## 5. Maamuzi yanayohitaji owner (sijayafanya)

1. **Finance admin bado ana `finance.manage` na `audit.read`** kwenye `ADMIN_ROLE_PERMISSIONS`. Sharti lilisema finance admin apate ruhusa za kusoma tu zinazohitajika. `finance.manage` inatumiwa na refund, withdrawal na pricing, kwa hiyo kuiondoa kungevunja uendeshaji. Uamuzi: je, finance admin aendelee na `finance.manage`?
2. **Callables 4 za Control Center recovery** (`ccOverview`, `ccModuleSet`, `ccOverlaySet`, `ccRecoveryPlan`) hazina gate wala label. Nimedhani ni makusudi (zinabaki kufikika wakati wa lockdown). Hakuna maoni kwenye msimbo yanayothibitisha. Thibitisha.
3. `test:emulator` kwenye `package.json` haijumuishi `test_phase1_permissions_emulator.mjs`. Naweza kuiongeza ukitaka.

## 6. Hatua ambazo hazijafanyika (zinahitaji idhini)

- Commit, push, merge, deploy: **hazijafanyika.** Hakuna andiko kwenye production.
- Android sync: **haijafanyika.**

## 7. Tests za zamani zinazofeli bila mabadiliko haya (si regressions)

`test_offline_persistence.mjs`, `test_users_privacy_inventory.mjs`, `verify_android_release.mjs`, `test_c1_exposure_local.mjs`, `test_functions_resilience.mjs`.
