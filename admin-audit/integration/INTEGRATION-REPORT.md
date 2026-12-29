# SokoHai Admin Console — integration report (2026-12-29, dev/emulator only)

## Status
Implemented and tested on the emulator/dev environment. NOT deployed, NOT pushed, NO production change, Android asset NOT synced.
Git: branch `main` at `c8763bb` (unchanged HEAD). Changes are uncommitted in the working tree.
Local checkpoint branch `checkpoint/pre-admin-impl-2026-12-29` @ `c8763bb` (from earlier session).
Backup: `/home/user/backups/admin-console-phase-2026-12-29.tgz` (SHA256 5e210854f1ddf426b298321f87881e909ff1d41710fdff7a489b7984c4c97629), listed in `/home/user/backups/checksums.txt`.

## Modules (backend + UI + authorization + error handling)
| Module | Portal section | Callables | Access | Status |
|---|---|---|---|---|
| Staff management | cstaff | adminStaffList, adminStaffActivity, adminSetRole (existing) | Super Admin + MFA | Done (role change with confirmation) |
| User management | cusers | adminUserSearch, adminUserProfile, adminSetAccountStatus (existing) | users.read; status: security.manage + MFA | Done |
| Seller management | csellers | adminSellerProfile, adminSellerListings, adminSellerViolationAdd | marketplace.read; violation: moderation.manage | Done |
| Marketplace moderation | cmod | adminReportsQueue, adminReportResolve, adminCategoriesCount | moderation.read / moderation.manage | Done |
| Coupons & promotions | ccoupons | adminCouponList, adminCouponCreate, adminCouponSetActive, couponPreview | finance.read / finance.manage + MFA | Done (promotions = coupons; checkout does NOT redeem coupons yet) |
| Subscription plans | cplans | adminSubscriptionPlans | finance.read | Read-only (prices live in functions/pricing-core.js; no portal price editing) |
| SokoPay / financial admin | cfin | adminFinanceOverview | finance.read | Live counts only; money actions remain in existing finance console |
| Delivery management | cdelivery | adminDeliveryOverview, adminDeliveryList | marketplace.read | Read-only (no dispatch actions) |
| Feature flags | cflags | adminFeatureFlagsGet, adminFeatureFlagSet | Super Admin + MFA | Done (enforced by launch-gates) |
| System health | chealth | adminSystemHealth | Super Admin | Done |
| Analytics (live) | canalytics | adminAnalyticsOverview | Super Admin | Done (Firestore count aggregation) |

Support staff do not see super-only modules in navigation (browser-tested).

## Files changed / added
- Changed: `functions/index.js` (+7 exports), `firestore.rules` (server-only blocks; payment_reviews tightened), `firestore.indexes.json` (+3 indexes, 76 total), `js/admin/portal.js` (phone MFA dev branch, console nav group, dispatch, context), `css/admin-portal.css` (console styles + 360px header fix), `tools/test_admin_portal_browser.mjs`.
- Added: `functions/admin-console.js` (23 callables), `js/admin/console-modules.js` (UI modules), `js/admin/dev-phone-mfa-guard.js` (fail-closed guard), tests `tools/test_admin_console_emulator.mjs`, `tools/test_admin_console_rules_emulator.mjs`, `tools/test_dev_phone_mfa_guard.mjs`, `tools/test_admin_mfa_real_tokens_emulator.mjs`, progress notes `admin-audit/IMPLEMENTATION-PROGRESS.md`.

## Security notes
- Coupons and seller_violations: client read/write denied (server-only).
- platform_stats/current: pre-existing rule kept (superAdmin/legacy admin read; writes denied). Needs owner decision.
- Phone MFA: only when env=emulator, Auth emulator connected, localhost, demo-* project. Production stays TOTP-only. Guard tests refuse production, staging, null env, preview hosts, production project ids.
- Rules were not loosened to make tests pass.

## Test results (this session, emulator/dev)
| Suite | Result | Log |
|---|---|---|
| Admin console callables (real emulator tokens) | 21/21 | test-evidence/test_admin_console_emulator.log |
| Admin console Firestore rules | 57/57 | phase5/console_rules.log |
| Admin portal browser (phone MFA login, all console modules, support gating, 360px) | 36/36 | phase5/browser_portal_final.log |
| Dev phone MFA guard (production refusal) | 16/16 | phase5/dev_phone_guard.log |
| MFA real-token gate | 7/7 | phase5/mfa_real_tokens.log |
| Role permissions (static) | 0 failures | phase5/role_permissions.log |
| Admin control center UI | 24/24 | phase5/control_center.log |
| Authz matrix (emulator) | 14/14 | phase5/authz_matrix.log |
| Agent authority (emulator) | 9/9 | phase5/agent_authority.log |
| Admin user role + MFA gates | 9/9 | phase5/user_role.log |
| Activate claims | 7/7 | phase5/activate_claims.log |
| Auction admin | 11/11 | phase5/auction_admin.log |
| Support role rules | 13/13 | phase5/support_rules.log |
| Super admin provisioning logic | 12/12 | phase5/provisioning_logic.log |
| Firestore rules size guard | 6/6 (173.7 KB / 256 KB) | phase5/rules_size.log |
| Build: html check | OK | phase5/build_html_check.log |
| Build: dist check | OK (dist ignored by git) | phase5/build_dist_check.log |
| Syntax (node --check, all changed JS/MJS) | OK | phase5/syntax_check.log |

Earlier-session emulator suites (auth/chat/module suites) were not re-run in this session; `test:emulator` and `test:ci:emulator` full bundles were not executed.
Lint: the repo has no lint script; only syntax checks were run.

## Screenshots (admin-audit/screenshots/)
admin-console-coupons.png, console-staff.png, console-flags.png, console-health.png, console-analytics.png, console-moderation.png, console-sellers.png, admin-portal-360.png.

## Owner dependencies / unverified
1. platform_stats/current read rule (decision).
2. Production phone MFA: not enabled; production stays TOTP-only (owner MFA console setup needed for production).
3. Subscription pricing edits, SokoPay money actions, delivery dispatch: not in the portal (read-only or existing consoles).
4. Coupon redemption at checkout: not implemented.
5. Staff list covers custom-claim admins only; ADMIN_EMAILS-based admins are not listed.
6. Android asset sync: `native-app/src/main/assets/web/js/admin/portal.js` and `css/admin-portal.css` (and new js/admin modules) differ from HEAD-copy; update only after owner review. Not touched.
7. Deploy, GitHub push, production claims/rules/MFA: not done; need explicit approval.
8. Legacy (non-MFA-dev) browser login path is not browser-tested against emulator TOTP (emulator cannot run TOTP).
