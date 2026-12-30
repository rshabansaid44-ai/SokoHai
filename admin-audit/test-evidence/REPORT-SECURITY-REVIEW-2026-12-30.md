# Final security review before production approval — 2026-12-30

Scope: read-only review and emulator probes. No code change to the product in this step, no commit, push, merge, deploy, production write, environment variable, production claim, or MFA change. The Android asset was not touched.

Git: branch `admin-portal-r2-2026-12-29`, HEAD `e20af54` (unchanged). 19 tracked files modified, several untracked, all uncommitted.

Summary: **6 findings confirmed by emulator probes (2 critical, 2 high, 2 medium) and 4 lower or residual risks.** The Super Admin login fix works. The wider authority model still lets an ordinary admin do things that only Super Admin should do. Do not approve production until findings F1–F6 are fixed or explicitly accepted.

---

## A. Super Admin authority

### A1. `hasPermission` and the legacy role `admin` (`functions/authz.js`)

```
roleOf(x):
  superAdmin  <- claim superAdmin:true | role:'superAdmin' | VERIFIED email in SUPER_ADMIN_EMAILS
  scoped role <- role in {financeAdmin, marketplaceAdmin, customerSupportAdmin, moderationAdmin, securityAdmin}
  support     <- role 'support'
  admin       <- admin:true | role:'admin' | VERIFIED email in ADMIN_EMAILS

hasPermission(x, p):
  if role is 'admin' or 'superAdmin'  -> return true      // every permission
  else -> ADMIN_ROLE_PERMISSIONS[role].includes(p)
permissionsFor(x): role admin or superAdmin -> ['*']
```

- **Yes, the legacy role `admin` has every scoped permission.** `hasPermission` returns true for any string. Only checks that call `isSuperAdmin` / `requireSuperAdmin` / `needSuper` are Super-only.
- Who gets `admin`: a claim `admin:true` or `role:'admin'` (only set by `adminSetRole` by a Super Admin, or by self-activation of a server-granted role), or a verified email in `ADMIN_EMAILS` (configuration).
- The **permission matrix below** shows what that means in practice. Confirmed in emulator (`security_review_run5_final.log`):
  - Ordinary admin **can** change subscription plan prices (`adminPlanUpsert`, `finance.manage`).
  - Ordinary admin **can** create and enable/disable coupons (`adminCouponCreate`, `adminCouponSetActive`).
  - Ordinary admin **can** suspend any plain user account (`adminSetAccountStatus`, `security.manage`), approve agents, change verification and trust badges, and hold deliveries.
  - Ordinary admin **cannot** grant roles, set Super-only settings, feature flags, escrow policy, the coupon split, or the Control Center (all `DENIED:permission-denied`).
- Owner requirement "other roles keep their own limits" is **not met** for the legacy `admin` role. See F4.

**Permission matrix (backend).** Rows marked (P) were observed in the emulator probe matrix. Other cells are read from the code gate and are NOT yet probed; they need probe coverage before production.


| Callable | Gate | Legacy admin | Scoped roles | Super Admin |
|---|---|---|---|---|
| adminSetRole (P), adminUserRole, adminStaffList, adminRolesMatrix | SUPER (+MFA) | DENIED (P) | DENIED | ALLOWED |
| ccModuleSet (P), ccOverlaySet, ccRecoveryPlan, ccOverview | SUPER | DENIED (P) | DENIED | ALLOWED |
| adminFeatureFlagSet (P), adminFeatureFlagGet, adminSetEscrowPolicy (P) | SUPER (+MFA) | DENIED (P) | DENIED | ALLOWED |
| adminCouponSetSplit (P) | SUPER (+MFA) | DENIED (P) | DENIED | ALLOWED |
| adminSystemHealth, adminAnalyticsOverview | SUPER | DENIED | DENIED | ALLOWED (code only) |
| adminPlanUpsert (P), adminBoostConfigSet | finance.manage (+MFA) | **ALLOWED (P) (F4)** | financeAdmin: code only | ALLOWED |
| adminCouponCreate, adminCouponSetActive | finance.manage (+MFA) | **ALLOWED by code (F4), not probed** | financeAdmin: code only | ALLOWED |
| adminSetAccountStatus (P) | security.manage (+MFA) | **ALLOWED (P) (F4)** | securityAdmin: code only | ALLOWED |
| adminDeliveryHold, adminDeliveryPreferDriver | marketplace.manage | ALLOWED by code, not probed | marketplaceAdmin: code only | ALLOWED |

Super-only callables in code: 9 in `admin-console.js`, 1 in `control-plane.js` plus 3 `cc*`, 4 in `admin-authority.js`. Pricing and delivery callables have no Super-only gate (by design of the owner scope, to be confirmed; see F4).

### A2. Can an ordinary admin promote themselves to Super Admin?

**No, for the callables and claims.** Confirmed:
- `adminSetRole` requires Super Admin + MFA + reason + typed confirm + verified target. Self-promotion returns `permission-denied`. Granting `admin` to another user by a legacy admin returns `permission-denied`.
- `adminActivateMyClaims` cannot escalate: it only writes the claims that the server policy already derives for the caller. An ordinary admin receives `admin` only (test: `test_owner_activation_emulator` case "ordinary admin ... never superAdmin").
- Firestore rules: `superAdmin` is read only from the token claim. `users/{uid}.role` and `isApprovedAgent` are **not** client-writable (probes: DENIED for self-set `isApprovedAgent=true`, self-set `role='superAdmin'`, and a legacy admin setting another user's `role`).
- Look-alike `admin@sokohai.co` and unverified `admin@sokohai.com` do not get Super Admin (DENIED).

**But** an ordinary admin can reach Super-only *data* through the rules gap in F1, and can change money-related records through F2. Those are not role promotions, but they bypass Super-only controls, so they are part of "no path to Super Admin power".

### A3. Recommended separation (not implemented yet — awaiting approval)

1. Remove `*` from the legacy `admin` role. Give `admin` an explicit, small permission list (for example: `moderation.manage`, `support.manage`, `users.read`, `marketplace.read`). Keep `finance.manage` and `security.manage` on `financeAdmin` and `securityAdmin` only. This needs the Owner's decision on what "admin" should do.
2. Make the Control Center, Settings, pricing, coupon split, and role changes Super-only in **both** the callable and the rules (see F1).
3. Keep one identity rule: Super Admin = verified `SUPER_ADMIN_EMAILS` (configuration) or a `superAdmin` claim written by `adminSetRole`/activation. ADMIN_EMAILS never grant Super Admin (already true).
4. Add a rule-level test for every collection an admin can write (see F1–F3).

---

## B. Claims lifecycle

### B1. How Super Admin claims are granted and removed

| Step | Who | Checks | Writes | Audit |
|---|---|---|---|---|
| Grant (non-owner) | Super Admin via `adminSetRole` | Super + MFA + reason ≥5 + typed UID + verified target email | `admin`, `superAdmin`, `role` claims (`mergeClaims`) → `revokeRefreshTokens` | `ROLE_SET` + `securityEvent ROLE_CHANGED` (**after** the claim write, see F6) |
| Self-activation (owner or other Super) | the account itself via `adminActivateMyClaims` | verified email; role derived from config or existing claim; no input | claims merged | `ROLE_SELF_ACTIVATED` + securityEvent (after write, see F6) |
| Owner (config Super) | derived per call from `SUPER_ADMIN_EMAILS` (verified email) | none needed for callables | claim written only at activation | as above |
| Remove | Super Admin via `adminSetRole(role:'none')` | cannot self-remove; cannot demote config owner; cannot remove the last Super (counts claims across all users) | removes keys → `revokeRefreshTokens` | `ROLE_SET` |
| Suspend | Super/admin via `adminSetAccountStatus` | owner cannot be suspended (`OWNER_SUSPEND_DENIED`); admin accounts need Super | `revokeRefreshTokens` on suspend | audited |

### B2. Does removing Super Admin revoke its authority?

**Partially. This is finding F5.**
- After `adminSetRole(none)` the claim is gone and refresh tokens are revoked. **New** sign-ins and token refreshes lose authority immediately (probe: "demoted Super Admin FRESH token" → DENIED on rules and callables).
- **Existing ID tokens keep authority until they expire (about 1 hour).** Probes with the OLD token of a demoted Super Admin: `system/controls` write **ALLOWED**; Super-only callable `adminCouponSetSplit` **ALLOWED**. Rules read token claims and no callable calls `verifyIdToken(..., checkRevoked=true)` (grep: no `checkRevoked` anywhere in `functions/`).
- For the **config owner**, removing the claim does not remove callable authority while `SUPER_ADMIN_EMAILS` still lists the owner (by design). Removing the address from `SUPER_ADMIN_EMAILS` removes callable authority immediately (re-derived per call), but **rules still trust the claim** until the claim is deleted. Both must be done to fully revoke the owner. Document this for the runbook.

### B3. Role downgrade and old tokens

- `admin` → `none`: same as B2. Old ID token keeps `admin` for up to 1h, so an ordinary admin keeps access to scoped callables and rules for that window.
- Email change: `email_verified` is reset by Firebase on a changed address, so `verifiedEmail()` returns '' and config-based Super is lost at the next token. The `superAdmin` claim still works until removed. Residual risk F8.

### B4. Audit logs for activation and role changes

- Activation writes `admin_audit_log` `ROLE_SELF_ACTIVATED` with role and source; denied attempts write `securityEvent`. Role changes write `ROLE_SET` with before/after, reason, actor.
- Suites in the chain reference these actions (and passed on the final chain) (`test_admin_activate_claims_emulator`, `test_admin_authz_matrix_emulator`, `test_owner_super_admin_emulator`, `test_control_center_emulator`). I did not re-read their assertions line by line in this step. The new owner-activation test does not assert the audit row itself.
- Gaps: (a) audit is written **after** the claim change (F6); (b) `admin_audit_log` can be forged by an ordinary admin through the browser rule for `mod_`/`promo_` ids (F3).

---

## C. Frontend and Android

### C1. Is the portal fix syncable to the Android asset?

**Not as a single file. Do not sync `portal.js` alone.**

Comparison (read-only, `dist/` vs `native-app/src/main/assets/web/`):

| File | Status |
|---|---|
| `js/admin/portal.js` | differs (asset is an older version without console modules, MFA enrolment guard, or `tokenSuper` fix) |
| `js/admin/console-modules.js` | **missing in asset** (new file, imported by portal) |
| `js/admin/dev-phone-mfa-guard.js` | **missing in asset** (new file, imported by portal) |
| `js/app/09-feed-announcements.js` | differs (subscription prices from `system/pricing`) |
| `css/admin-portal.css` | differs |
| all other `js/` and `css/` files | identical |

- `native-app/src/main/assets/web/js/admin/portal.js` is identical to `HEAD` (`e20af54`).
- The asset in this repo has **no** `console-modules.js` or `dev-phone-mfa-guard.js`. Copying only `portal.js` would break the admin page in the APK (module import failure).
- The sync script `tools/sync_android_web_assets.mjs` copies from **`dist/`** (the build output), not from `js/`. `dist/js/admin/portal.js` was built at 15:06, before the login fix (source changed 20:50). **`dist/` must be rebuilt** before any sync, or the APK gets the old portal.
- The dry-run above is the diff the sync would make: 3 changed files and 2 new files in `js/` and `css/`. The full sync also contains every other web change since `HEAD` only if `dist/` was rebuilt from the current source; this was not run.

### C2. Risk of shipping the dev MFA code to the APK

`dev-phone-mfa-guard.js` and the emulator phone path in `portal.js` are fail-closed (require emulator env, localhost, `demo-*`). In an APK they should not activate, but **shipping emulator-only MFA code into a production release asset is not desirable**. Recommendation: strip the dev phone path from the release build, or confirm with a dedicated APK test that the guard is false in WebView origins. Owner decision.

### C3. Asset sync recommendation (not executed)

1. Rebuild `dist/` from the current source (`npm run build:dist`) after the Owner approves the rules fixes.
2. Run `tools/sync_android_web_assets.mjs` only after approval, then `verify_android_assets.mjs` and the Android release verification scripts.
3. Remove or fence the dev phone MFA path for the release build (C2).
4. Record the APK diff and the asset list in the release notes.

---

## D. Production readiness checklist (no production action taken)

| Item | Required | Current state |
|---|---|---|
| Firebase project | the production project id (not `demo-*`). **Not named in this environment; owner must confirm.** | not configured here |
| `SUPER_ADMIN_EMAILS` | `functions/.env.<production project>` = `admin@sokohai.com` (verified mailbox). Not set here. Do not put in source. | **owner action** |
| `ADMIN_EMAILS` | leave unset unless owner wants config-admins; these now grant only `admin` (full scoped permissions unless F4 is fixed) | owner decision |
| Email verification | `admin@sokohai.com` must have `email_verified=true` in production Auth | **owner action** |
| TOTP MFA | owner enrols TOTP in production; production admin MFA stays TOTP-only | **owner action** |
| Functions deployment | `functions/` with the new callables (`adminSetCouponSplit`, pricing, delivery, control-plane, activation) and the fixed `setup-status.js`/`authz.js` | **needs approval** |
| Firestore rules deployment | after F1–F3 fixes and rules tests | **needs approval, not yet fixed** |
| Firestore indexes | `coupon_redemptions` (code+status) | **needs approval** |
| Hosting deployment | `dist/` rebuilt from current source (includes portal fix and `console-modules.js`, `dev-phone-mfa-guard.js`) | **needs approval, dist not rebuilt** |
| Claims activation (production write) | owner signs in and activates `superAdmin` claims via `adminActivateMyClaims` — writes production custom claims | **explicit approval required** |
| Stale claims | any existing `role:'admin'` claim on the owner account must be replaced; the portal fix handles this on next login | verify before approval |
| Android APK | after web portal approval, sync and rebuild the APK | **not started** |

Production activation sequence (to be executed only after approval, in order):
1. Confirm production project id and approval for each step.
2. Set `SUPER_ADMIN_EMAILS` in the production functions environment (owner-controlled).
3. Confirm owner Auth account: verified e-mail, TOTP enrolled.
4. Deploy rules, indexes, functions, hosting (after fixes and emulator proof).
5. Owner signs in to `/admin/`, completes TOTP, activates access (audited `ROLE_SELF_ACTIVATED`).
6. Verify in production: owner Dashboard, Settings save, Control Center read, a non-owner admin sees limited tools.
7. Keep `SUPER_ADMIN_EMAILS` and claims under owner control; rotate if a device is lost.

---

## E. Findings

| ID | Severity | Finding | Evidence | Proposed fix | Blocks production? |
|---|---|---|---|---|---|
| **F1** | **Critical** | Ordinary admin writes `system/controls` (Control Center state, Super-only) directly. The rule `match /system/{doc}` excludes `config`, `launch`, `promotion_packages`, `pricing` but **not `controls`**. | probe `legacy admin writes system/controls` = ALLOWED | add `controls` to the excluded list and deny admin writes; make `system/controls` Super-only in rules; keep `ccModuleSet` (Admin SDK) as the writer. Add rules tests. | **Yes** |
| **F2** | **Critical** | Ordinary admin can update **any** `sokopay_core_transactions` document (status and amount) from the browser. Rule `allow update: if signedIn() && (isAdmin() || (txParty && unchanged(...)))` lets `isAdmin()` bypass the field guard. Admin UI only reads this collection; buyer/seller flows use the second branch. | probe = ALLOWED (`status` and `amount` changed) | remove `isAdmin()` from the update branch (keep `txParty` + `unchanged(coreServerKeys())`); admin changes go through callables. Verify `js/app/23-smart-cart.js` and `00-bootstrap.js` still pass with the tightened branch (they use the user branch). | **Yes** |
| **F3** | High | Ordinary admin forges `admin_audit_log` rows: rule allows create for `mod_*`/`promo_*` ids with `via:'browser'`, actor set to self. Browser writers still exist in `js/app/129-launch-scope.js` (listing moderation and promotion decisions). | probe = ALLOWED | move listing moderation and promotion decisions to server callables (`adminModerateListing` already exists); remove the browser audit exception; confirm `129-launch-scope.js` is no longer used for these actions. | **Yes** (audit integrity) |
| **F4** | High (policy) | Legacy role `admin` has `*`: pricing, coupons, account suspension, delivery holds, verifications, badges, moderation. Contradicts "each role keeps its own limits". | `security_review_run5_final.log`: adminPlanUpsert ALLOWED, adminSetAccountStatus ALLOWED | Owner decides the admin scope. Recommended: `admin` = explicit list (moderation, support, read); finance/pricing/security stay on scoped roles or Super. | **Yes** (owner decision) |
| F5 | Medium | Revocation window: old ID tokens keep Super/admin authority for up to ~1h after demotion or suspension, for rules and callables (no `checkRevoked`). | `stale-token` probes: OLD token ALLOWED on `system/controls` and `adminCouponSetSplit` | callables: `verifyIdToken(token, true)` or a `revokedAfter` check against the user's `authTime`; for rules, rely on F1–F2 fixes so critical writes are callable-only; document the window for the owner. | Recommended (accept with runbook if not fixed) |
| F6 | Medium | Audit ordering: `adminSetRole` and `adminActivateMyClaims` change claims **before** writing the audit row. If the audit write fails, the change is unaudited. | code order in `admin-authority.js` (`mergeClaims` then `writeAudit`) | write the audit row first (or in the same transaction) and fail closed if audit fails | Recommended |
| F7 | Residual (not testable here) | Pre-hijack risk on the owner's e-mail: an attacker can create an unverified password account for `admin@sokohai.com`; if the owner later links Google to the same address, the attacker's credentials may end up on the same account. Not confirmed; needs Firebase account-linking review and a runbook check. | reasoning only | disable password sign-in for owner e-mail or require owner-only linking; enrol owner TOTP before any claim; monitor new sign-ups for the owner address | Owner decision |
| F8 | Low | Owner removal is two steps (env var and claim). Email change leaves the `superAdmin` claim active until removed. | probes C4 and B2 | runbook step; optional `adminSetRole` guard on owner-claim removal | No |
| F9 | Low | `ADMIN_EMAILS` grants the legacy full-permission `admin` role (configuration risk). | `authz.js` | after F4, `admin` is bounded; keep `ADMIN_EMAILS` empty in production unless the Owner approves | No |
| F10 | Low (process) | `dist/` is stale; sync scripts copy from `dist/`. | timestamps and dry-run | rebuild before any sync (C3) | Yes, for APK |

Things checked and found correct:
- Super-only callables deny ordinary admins, scoped roles, plain users, look-alike and unverified accounts (probe matrix).
- Self-promotion and grants by ordinary admins are denied.
- Owner cannot be suspended, demoted through `adminSetRole`, or removed as the last Super.
- Rules: `system/config`, `system/launch`, `escrow_holds`, `platform_stats`, `security_events`, `coupon_redemptions`, `seller_violations`, `wallet_ledger`, `withdrawal_requests` are not writable by admin or users from the browser.
- `users.role` and `isApprovedAgent` are not client-writable.
- Settings save from the portal works for the Super Admin after the login fix (browser test T1d).

---

## F. Test evidence and Git status

Probe matrix (emulator, real Auth tokens, real rules via Firestore REST, real callables):
- Final run: `admin-audit/test-evidence/security-review/security_review_run5_final.log` — **FINDING 6, OK 24, INCONCLUSIVE 0**.
- Machine-readable: `admin-audit/test-evidence/security-review/security_review_matrix.json` (copied to backup).
- Earlier runs (`run1`–`run4`) show how the classifier was corrected: input errors were first counted as denials (fixed), and the stale-token test was rebuilt to use a demoted Super Admin (not the config owner).
- The probe script `tools/security_review_emulator.mjs` is **not** in `test:emulator`. It reports findings; it does not gate. Recommend it becomes a gate after F1–F3 are fixed, with the expected values set to DENIED.

Previously passing suites on the current code (from the repair step): full chain EXIT 0; owner login browser 8/0; admin portal browser 51/0; owner activation 9/0. No product code changed in this review step.

Backups:
- `/home/user/backups/security-review-20261230-075458/` — targeted copies of the authority files, `portal.js`, `firestore.rules`, `package.json`, the worktree patch against `e20af54`, status, and `SHA256SUMS`.

Git status (at review time):
- HEAD `e20af54` on `admin-portal-r2-2026-12-29`. Nothing committed, pushed, merged, or deployed.
- Tracked modifications (19): `firestore.indexes.json`, `firestore.rules`, `functions/{admin-authority,admin-console,authz,control-plane,launch-gates,setup-status}.js`, `functions/env.template.txt`, `functions/index.js`, `js/admin/{console-modules,portal}.js`, `js/app/09-feed-announcements.js`, `package.json`, `tools/{test_admin_console_emulator,test_admin_portal_browser,test_control_center_emulator,test_order_wallet_pay,test_phase2_security}.mjs`.
- Untracked review and repair work: `tools/{security_review_emulator,test_owner_activation_emulator,test_owner_login_browser,repro_owner_login_emulator,test_owner_super_admin_emulator}.mjs`, `admin-audit/test-evidence/{repair,security-review,owner}/`, `REPORT-REPAIR-LOGIN-2026-12-29.md`, `REPORT-SECURITY-REVIEW-2026-12-30.md`.
- Android asset `native-app/src/main/assets/web/js/admin/portal.js`: identical to `HEAD`, not changed.
- No `functions/.env*` file exists in the repository.

---

## G. Decisions needed from the Owner

1. Approve fixing F1, F2, F3 in the dev repository now (rules + moving browser moderation to callables), with emulator rules tests and a full chain re-run. This does not touch production.
2. Decide the scope of the `admin` role (F4). Recommended: explicit, limited list.
3. Accept or fix the revocation window (F5). Recommended: callables check revocation.
4. Confirm the production Firebase project id and the production `SUPER_ADMIN_EMAILS` value (owner-controlled).
5. Decide on F7 (account-linking policy for the owner e-mail).
6. Decide whether the APK may ship the emulator-only MFA path (C2). Recommended: no.
7. Approve production steps in D only after 1–6.
