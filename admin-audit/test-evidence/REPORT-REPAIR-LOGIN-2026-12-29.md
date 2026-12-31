# Repair: Super Admin login and authorization (admin@sokohai.com) — 2026-12-29

Scope: emulator / dev only. No commit, push, merge, deploy, production write, production config, production claims, or production MFA change.
Git: branch `admin-portal-r2-2026-12-29`, HEAD `e20af54` (unchanged). Changes are uncommitted in the working tree.

## 1. Root cause (reproduced, not assumed)

Two paths were checked: the server decision (`functions/authz.js` roleOf) and the portal (`js/admin/portal.js`).

- The server is correct. With `SUPER_ADMIN_EMAILS` set, `admin@sokohai.com` (verified e-mail) is `superAdmin` even with no claims (`repair/repro_before.log`, scenario B).
- The mismatch is in the portal gate, `onUser()` in `js/admin/portal.js`:
  `if ((role === 'admin' || role === 'superAdmin') && !ROLE.tokenAdmin) return offerActivation(user);`
  `tokenAdmin` is true for ANY admin-looking claim, including a stale legacy `role:'admin'` claim. So the owner with that claim skips activation and opens the Dashboard as Super Admin.
- `firestore.rules` gate Super Admin writes (for example `system/config`, Settings) on the **`superAdmin` claim only** (`isSuperAdmin()`). The token has no such claim, so the write fails.
- Result, reproduced in a real browser (`repair/owner_login_browser_BEFORE.log`):
  - T1a: no activation offered.
  - T1b: Dashboard shows "Super Admin" (server says so).
  - T1c: the `superAdmin` claim is missing.
  - T1d: Settings save fails: **"Kuhifadhi kumeshindikana. (permission-denied)"**. This is the "Permission denied" the owner sees after reaching the Dashboard.

The "Unauthorized" wording is not in the repository code. The denial the owner sees is the Firestore `permission-denied` from the claim gate above.

Limit: I cannot read production. The stale-claim mechanism is the only mismatch I could reproduce. Whether production has this exact claim state, and whether production has `SUPER_ADMIN_EMAILS` set, must be checked by the owner (section 6).

## 2. Fix

| File | Change |
|---|---|
| `js/admin/portal.js` | `claims()` adds `tokenSuper` (= `superAdmin` claim, as the rules read it). Activation is now offered when the token lacks the claim the server policy grants: admin claim for admins, `superAdmin` claim for Super Admin. |
| `functions/setup-status.js` | The "Super admin e-mail(s)" check was OK when only `ADMIN_EMAILS` was set. It now requires `SUPER_ADMIN_EMAILS`, matching `roleOf`. |
| `functions/authz.js`, `functions/admin-authority.js` | Header comments said `ADMIN_EMAILS` falls back to Super Admin. The code has no fallback; comments corrected. No logic change. |
| `package.json` | `test:emulator` chain adds `tools/test_owner_activation_emulator.mjs`. New script `test:browser:owner-login`. |

Not changed on purpose: MFA (production stays TOTP; dev phone MFA guard unchanged), `firestore.rules` (not loosened), authorization checks, audit logging, `adminActivateMyClaims` (already refuses non-admins and ignores e-mail-only access for rules).

Server-side guarantees (already in place, now tested):
- Super Admin comes only from a verified e-mail in `SUPER_ADMIN_EMAILS` or from a `superAdmin` claim. Look-alike and unverified addresses get nothing.
- An ordinary admin cannot activate to Super Admin and cannot self-promote with `adminSetRole` (permission-denied).
- The owner account cannot be suspended or downgraded (existing guards, existing tests).

## 3. Evidence: login and Dashboard in the emulator

Real browser, real login, real MFA (dev phone factor, emulator only), real activation. Final results:

| Test | Before fix | After fix |
|---|---|---|
| T1a owner w/ stale claim: activation offered | FAIL | PASS |
| T1b Dashboard as Super Admin | PASS | PASS |
| T1c `superAdmin` claim written | FAIL | PASS |
| T1d Settings save (`system/config`) | FAIL (permission-denied) | PASS |
| T1e Control Center opens (no denial) | PASS | PASS |
| T2 owner, no claims: activation then Dashboard | PASS | PASS |
| T3 `admin@sokohai.co` refused | PASS | PASS |
| T4 ordinary admin: Dashboard, no Settings or Control Center | PASS | PASS |
| **Total** | **5/3** | **8/0** |

Screenshots: `admin-audit/test-evidence/repair/T1a-activation-offered.png`, `T1d-settings-saved.png`, `T3-lookalike-refused.png`.

## 4. Tests

| Suite | Result | Log |
|---|---|---|
| Owner login browser (new) | 8/0 (before fix: 5/3) | `repair/owner_login_browser_FINAL.log`, `_BEFORE.log`, `_AFTER.log` |
| Owner activation regression (new) | 9/0 | `repair/owner_activation_emulator.log` |
| Admin portal browser harness (existing, 51 checks) | 51/0 | `repair/admin_portal_browser_FINAL.log` |
| Full emulator chain `npm run test:emulator` | EXIT 0 (every suite 0 failed) | `repair/chain/full_test_emulator_repair_final2.log` |
| Scenario reproduction (server + rules matrix) | A deny, B activation offered, C dashboard (bug), D ok | `repair/repro_before.log` |

Suite counts in the final chain: Phase 1 57/0, Phase 2 42/0, Phase 3 34/0, Repair rules 140/0, Commerce 13/0, Admin & agent 9/0, User cards 19/0, Upload 11/0, Wallet 9/0, Coupon 29/0, Admin console 24/0, Owner super admin 17/0, Control center 34/0, Owner activation 9/0.

Pre-existing, not counted as regressions (earlier notes): `test_pilot_ops_emulator` 9/4 (same on pristine `c8763bb`), `test_finance_reconcile_emulator`, `test_functions_resilience` (fail on pristine HEAD).

Owner-scope check: the Super Admin's authority over all 14 modules is server-side (`*` permission, `isSuperAdmin` gates, MFA, reason, audit). It is covered by the existing suites (owner super admin 17, control center 34, admin console 24). Not every module has its own browser test; that is a known gap.

## 5. Files changed in this repair

Modified: `js/admin/portal.js`, `functions/setup-status.js`, `functions/authz.js`, `functions/admin-authority.js`, `package.json`.
New: `tools/test_owner_login_browser.mjs`, `tools/test_owner_activation_emulator.mjs`, `tools/repro_owner_login_emulator.mjs`, `admin-audit/test-evidence/repair/` (logs, screenshots), this report.
Earlier uncommitted work (coupons, pricing, payments, delivery, the 13 files) is untouched.

## 6. Needs production configuration or owner approval

1. Set `SUPER_ADMIN_EMAILS=admin@sokohai.com` in the production functions environment (`functions/.env.<production project>`). Not set here. Without it, the owner gets "no access" from the server.
2. Confirm `admin@sokohai.com` has a **verified** e-mail in production (unverified addresses get nothing).
3. Production MFA stays TOTP. The owner must enrol a TOTP factor in production (dev phone MFA is emulator-only).
4. Stale claims in production: the owner's first login after deploy calls `adminActivateMyClaims`, which writes `superAdmin` / `role: superAdmin` claims. This is a production claim write, so it needs your explicit approval.
5. Deploy of Functions and hosting (`portal.js`, `setup-status.js`), and approval for any production write.
6. Android asset: `native-app/src/main/assets/web/js/admin/portal.js` is unchanged (identical to HEAD). The fix must be synced there after the web portal is approved.
7. Open design gap: removing `SUPER_ADMIN_EMAILS` does not remove an existing `superAdmin` claim. Revocation needs `adminSetRole('none')`. Not changed here.
8. Open review item: the legacy `admin` role has `hasPermission` = true for every permission (pre-existing design, `authz.js`). Confirm this is intended for ordinary admins.

## 7. Backups and Git

- Backup before changes: `/home/user/backups/repair-login-20261229-203750/` (`worktree-vs-e20af54.patch`, `status.txt`, `SHA256SUMS`, and copies of the auth files and `portal.js` before the fix). Full-tree tar timed out; the targeted backup is complete for the files changed here.
- Final state: `portal.js.final` and `repair-session-changes.patch` in the same folder (`SHA256SUMS.final`).
- Git: HEAD `e20af54` on `admin-portal-r2-2026-12-29`. Nothing committed, pushed, merged, or deployed. No history rewritten.
