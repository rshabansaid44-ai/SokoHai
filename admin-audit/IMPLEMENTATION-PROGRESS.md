# SokoHai Admin Console — implementation progress (2026-12-29)

## Owner decisions
- MFA: emulator-only phone MFA for dev browser testing (chosen 2026-12-29). Production admin MFA stays TOTP-only and is NOT changed.
- No push, no deploy, no production changes, no rules loosening, no release-asset sync until web portal is verified.

## Done (backend, emulator-verified with real emulator ID tokens)
- functions/admin-console.js (new) — staff list/activity, roles matrix, user search/profile, seller profile/listings/violations,
  reports queue/resolve, categories count, finance overview, coupon create/list/set-active, coupon preview (quote only),
  subscription plans (read-only), delivery overview/list, feature flags get/set, system health, analytics overview.
- functions/index.js — exports the 23 callables above (7 added lines).
- tools/test_admin_console_emulator.mjs — 21/21 PASS (log: admin-audit/test-evidence/test_admin_console_emulator.log).

## Regression (this session)
- test_admin_role_permissions: 0 failures
- test_admin_control_center: 24 passed, 0 failed
- test_admin_agent_authority (emulator): 9 passed, 0 failed

## Not done
- Known fixes still open: adminDeliveryOverview/List permission keys vs ADMIN_ROLE_PERMISSIONS; couponPreview & coupon callables missing from permission matrix; adminStaffList role mapping for support/admin; analytics createdAt index check; firestore.rules and indexes for coupons, seller_violations, payment_reviews, platform_stats/current.
- Browser login proof: needs emulator phone-MFA dev config in portal (not yet implemented).
- Pricing/subscription writes, promotions, SokoPay write actions, portal UI sections for new modules, browser tests, screenshots.
- Git: no commit yet. Branch checkpoint/pre-admin-impl-2026-12-29 is local only.
- Android asset native-app/src/main/assets/web/js/admin/portal.js: not updated (waiting for web portal verification).

## Update — 2026-12-29 (session 2)

### Phase 1 — Security & backend: DONE (tests green)
- Delivery callables now require `marketplace.read` only (was `orders.read|marketplace.read`).
- Analytics overview is Super-Admin-only (platform-wide metrics); moderation/finance denied.
- Coupon list ordered by createdAt (index added). Seller violations queried by sellerUid + createdAt desc (index added).
- Firestore indexes added: seller_violations(sellerUid, createdAt desc), payment_reviews(status, createdAt desc), coupons(active, createdAt desc). indexes.json = 76 entries, valid JSON.
- Rules: coupons and seller_violations server-only (explicit deny, catch-all kept). payment_reviews tightened from isAdmin() read to server-only (no client code reads it).
- Rules NOT changed: platform_stats/current keeps its pre-existing read rule (superAdmin/legacy admin only; scoped admins denied). Legacy app path (STATS_VIA_DOC in _old/_originals) reads it. Owner decision needed before tightening further.
- Tests: tools/test_admin_console_emulator.mjs 21/21 (real emulator tokens, allowed + denied, MFA, reasons, audit). tools/test_admin_console_rules_emulator.mjs 57/57 (client read/write/create denied for all roles on server-only collections).
- Regression re-run: role_permissions 0 failures; authz_matrix 14/0; agent_authority 9/0; user_role 9/0; auction_admin 11/0; control_center 24/0 (earlier run); rules size guard 6/6.

### Phase 2 — Emulator-only phone MFA: PARTIAL
- DONE: js/admin/dev-phone-mfa-guard.js (pure, fail-closed). tools/test_dev_phone_mfa_guard.mjs 16/16 (production, staging, null env, preview host, production project id, unconnected emulator all refused).
- NOT DONE: phone enrolment/sign-in branch in js/admin/portal.js (PhoneAuthProvider / PhoneMultiFactorGenerator, phone input UI); browser login proof not yet run.

### Phases 3, 4, 5 (browser e2e), 6: NOT DONE
- Frontend pages for staff, users, sellers, marketplace moderation, coupons/promotions, subscriptions/pricing writes, SokoPay/finance, delivery, feature flags, system health, analytics are not yet in the Admin Portal UI.
- Lint not run. Browser e2e not run. Screenshots not captured for new pages.
- Git: no commit. Nothing pushed. Android asset untouched.

## Update — session 3 (phases 2–6)
- Phase 2 DONE on emulator: phone MFA dev branch in portal; browser login tested (admin, support, super admin).
- Phase 3/4 DONE: 11 console modules in portal with real data, search/filter, detail, confirmed actions, loading/empty/error states. See admin-audit/integration/INTEGRATION-REPORT.md for read-only gaps.
- Phase 5: see INTEGRATION-REPORT.md table (all suites listed with logs under admin-audit/test-evidence/phase5/).
- Phase 6: integration report written; backup tgz + checksum; changes uncommitted; no push; Android asset untouched.

## Session 2026-12-29 (round 3) — pricing, delivery admin, coupons/SokoPay status

### Done (backend + emulator tests)
- **Pricing (`functions/admin-pricing.js`)**: `system/pricing` stores plans and boost floors; code defaults are used when unset. Invalid stored plans fail closed (`invalid_config`, not purchasable). Callables: `pricingPublicConfig`, `adminPricingGet` (finance.read), `adminPlanUpsert`, `adminPlanSetActive`, `adminBoostConfigSet` (finance.manage + MFA + reason + audit).
- `entitlementGrant(subscription)` now reads the plan from config (period from config; inactive refused). `entitlementGrant(boost)` uses the configured floor (`boostPrice(..., floor)`; defaults unchanged).
- `adminSubscriptionPlans` now reads config and reports `editable: true` (backend only; the UI editor is NOT built yet).
- `firestore.rules`: `system/pricing` is server-only (superAdmin, admin, delete all excluded). Tested in `test_admin_console_rules_emulator.mjs` (63/0).
- **Delivery admin (`functions/admin-delivery.js`)**: `adminDeliveryDetail` (marketplace.read), `adminDeliveryHold` (marketplace.manage + reason + audit; blocks `deliveryAccept` and `deliveryOfferAccept` on open rides via `adminHold`), `adminDeliveryPreferDriver` (sets `preferredDriverId`; driver must be an approved, non-suspended agent; the driver still accepts through the custody flow).
- Test: `tools/test_admin_pricing_delivery_emulator.mjs` → **34/0** (`admin-audit/test-evidence/phase3/test_admin_pricing_delivery_emulator.log`).

### Not done (with reason)
- **Delivery status update and fee set**: intentionally not provided. Status moves after acceptance are custody-token gated; `agreedFare` is frozen at acceptance, so a fee edit needs the quote flow. Owner decision needed.
- **Coupon redemption at checkout** (`pesapalCheckout`, `orderWalletPay`, settlement): NOT wired. The wallet path debits the client-stored `o.amount`, so a discount needs a server-side redemption record plus changes to the debit and settlement. This is a financial path and needs its own test suite. `couponPreview` remains an estimate only.
- **SokoPay admin reconcile**: NOT implemented. It needs PesaPal sandbox credentials (`PESAPAL_CONSUMER_KEY/SECRET`), which are not available. Only refusal-path tests are possible without them.
- **Pricing and delivery UI** in the Admin Portal: not built (Phase 4).

### Regression evidence (phase3/)
- `test_admin_console_emulator.mjs` 21/0 (after test expectation update: plans now editable through audited callables; defaults asserted present, not an exact count).
- `test_admin_console_rules_emulator.mjs` 63/0; `test_firestore_rules_size.mjs` 6/0 (173.9 KB / 256 KB).
- Existing: `test_repair_pricing` 19/0; `test_callables_g1_emulator` 28/0; `test_commission_gate_emulator` 4/0; `test_auction_winner_payment_emulator` 9/0.
- **Pre-existing failures (also fail on pristine HEAD c8763bb, verified in a temporary worktree, removed afterwards)**: `test_functions_resilience` (`normalizeEmail is not defined`); `test_finance_reconcile_emulator` (F1 `assert: refund`). Not caused by this work; not fixed here.

### platform_stats
- Assessment written: `admin-audit/integration/platform-stats-assessment.md`. Rule unchanged.
