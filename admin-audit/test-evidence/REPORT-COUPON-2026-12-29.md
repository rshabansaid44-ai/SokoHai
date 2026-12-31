# Coupon redemption, payment fixes, pricing/delivery UI — report (2026-12-29)

Status: local working tree only. **Nothing committed, pushed, merged, deployed, or changed in production.**
Branch `admin-portal-r2-2026-12-29` is still at `e20af54`. Backups are in `/home/user/backups/`.

## 1. Before / after (money paths)

| Area | Before | After |
|---|---|---|
| Wallet pay (`orderWalletPay`) | Debited the client-stored `o.amount`. Accepted any amount >= server price (overpayment silently settled). | Debits the **server payable** only. Stored amount must equal it exactly, otherwise `PRICE_CHANGED` before any debit. |
| PesaPal settlement (`settlePesaPalPayment`) | Accepted any paid amount >= server price. Overpayments were settled. | For a payment covering one order, the **paid** amount must equal the server price. Over/under payment goes to `price_review` (`overpaid` / `underpriced`); nothing is credited, released or consumed. |
| Coupons | None (`couponPreview` quote only; checkout did not redeem). | `couponApply` / `couponRelease` (server-only). Atomic, idempotent, single-use per buyer, `maxUses`, 30-minute reservation with expiry. |
| Cost split | None. | Per campaign, set by Super Admin only (`adminCouponSetSplit`, MFA + reason + typed confirm + audit). Integers, sum = 100. Unset campaign is unredeemable. |
| Seller payout on coupon order | n/a | `payable - platformFee + platformTSh` (platform share credited to seller; buyer gets full discount). |
| Firestore rules | Order money keys client-blocked (existing). | Coupon keys added to server-only lists; `coupon_redemptions/*` read/write denied to clients. |
| Feed subscription cards (`09-feed-announcements.js`) | Hard-coded prices shown and sent (10,000 / 35,000 / 4,000 / 43,000). Server priced from `system/pricing`, so a stale client could be refused. | Prices and visibility from `pricingPublicConfig` (= `system/pricing`). Inactive plans hidden. Hard-coded values are fallback only. |
| Admin Portal: coupons | Read/create/activate only. | Split column, Super Admin split form (typed confirm). |
| Admin Portal: pricing (`cplans`) | Read-only note. | Live plan list, create/update plan, activate/deactivate, boost minimums. All via audited, MFA callables with reason. |
| Admin Portal: delivery (`cdelivery`) | Read-only lists. | Ride detail, admin hold on/off, prefer-driver form. Audited, reason required. |
| Control Center partial state | Logic correct; untested. | Tested: mixed flags -> PARTIAL, missing flag -> UNKNOWN, all on -> ON. Added labels for `active` and `available` (were raw English). |

## 2. Backend functions added / changed

- **Added** (`functions/index.js`): `couponApply`, `couponRelease`. Helpers: `couponSplitOf`, `campaignSplitValid`, `expectedPayableOrderAmount`, `couponMarkPaidFor`. Settlement hook after commit marks redemption `paid` (idempotent).
- **Added** (`functions/admin-console.js`): `adminCouponSetSplit` (Super Admin, MFA, reason, typed confirm, audit). Helper `splitOf`.
- **Changed**: `adminCouponCreate` (optional split, unset by default), `couponPreview` (returns split estimate), `orderWalletPay` (server payable), `settlePesaPalPayment` (exact paid amount for single-order payments), `escrowRelease` (adds `couponPlatformTSh` to seller credit only for paid coupon orders).
- **Wiring**: `launch-gates.js` (`couponApply`, `couponRelease` under the `coupons` switch), `control-plane.js` (coupon callables listed under the Coupons module).
- **Rules/indexes**: `firestore.rules` (coupon keys server-only; `coupon_redemptions` denied); `firestore.indexes.json` (+1 composite: `coupon_redemptions` code ASC, status ASC; diff is 3 lines).

## 3. Bugs found by the tests (and fixed)

1. `couponApply` / `couponRelease` were overwritten by the admin-console re-export list (`undefined`). Fixed by removing them from that list.
2. Settlement accepted an overpayment (it compared the target's stored amount, not the paid amount). Fixed: exact paid-amount match, overpayment -> review.
3. Wallet path debited the client-stored amount. Fixed (server payable + exact stored amount).

Fixture problems (separated from backend problems, as requested):
- `tools/test_order_wallet_pay.mjs` used 40,300 for a 2 x 20,000 order; the server price is 40,000. The old backend accepted the overpayment, which was a backend bug. The fixture is corrected to 40,000.
- Coupon test: order 4 was not created; one single-use coupon was shared between two scenarios. Test fixture corrected (no backend change).
- `test_commerce_modes` regression caused by my first rename of the reason `underpriced` -> `underpaid`. Reverted to the existing vocabulary.
- `test_admin_console_emulator` new split test: the standard MFA refusal code is `failed-precondition` (used by the existing suite). Test expectation aligned.

## 4. Tests

| Suite | Result | Log |
|---|---|---|
| Full chain `npm run test:emulator` (final, incl. new suites) | **EXIT 0** — Phase1 57/0, Phase2 42/0, Phase3 34/0, repair 140/0, commerce 13/0, admin&agent 9/0, user cards 19/0, upload 11/0, wallet 9/0, coupon 29/0, admin console 24/0, owner super admin 17/0, control center 34/0 | `phase5/full_test_emulator_r6_final.log` |
| `test_coupon_redemption_emulator` (new) | 29/0 | `coupon/run6.log` |
| `test_order_wallet_pay` | 9/0 | `coupon/wallet_run2.log` |
| `test_admin_console_emulator` (incl. 3 new split tests) | 24/0 | `coupon/admin_console_split.log` |
| `test_control_center_emulator` (incl. partial-state test) | 34/0 | `phase5/control_center_r5.log` |
| `test_owner_super_admin_emulator` | 17/0 | `owner/owner_super_admin_r5.log` |
| `test_triggers_schedules_emulator` (SokoPay sweep, groupbuy) | 22/0 | `phase5/test_triggers_schedules_emulator.r5.log` |
| Browser `test_admin_portal_browser` (incl. split, pricing, delivery hold) | **51/0** | `phase5/browser_r6_final.log` |
| `npm run check:html` | OK (byte-exact) | `phase5/build_html_check_r6.log` |
| `npm run build:dist` (check) | OK | `phase5/build_dist_check_r6.log` |
| `npm run verify:minify` | OK | `phase5/verify_minify_r6.log` |
| `node --check` on all changed JS | OK | — |

Coupon test covers: stranger refused; services and negotiated orders refused; unknown code; invalid split; discount larger than order; server split 4,000 = 2,400 platform + 1,600 seller, payable 36,000; idempotent apply; one coupon per buyer; one coupon per order; client pre-coupon total refused; forged stored amount refused; Wallet debit = payable; replay no double debit/count; apply/release after payment refused; seller credit = payable − fee + platform share; single-use per buyer; maxUses cap; PesaPal gross amount not settled; PENDING/FAILED settles nothing and keeps reservation; overpayment -> review; COMPLETED at payable settles and counts once; replayed IPN idempotent; expired reservation frees slot and blocks late payment; release restores gross and frees slot; release only by buyer; browser cannot write money fields, redemptions, or `usedCount`.

Pre-existing failures (not caused by this work; evidence captured):
- `test_pilot_ops_emulator`: 9 passed / 4 failed. Identical result on the original commit `c8763bb` (checked with a clean `git archive` export, since removed). Cause: withdrawal approval now requires MFA; the suite is not updated for it. Not in the chain. Log: `phase5/test_pilot_ops_emulator.r5.log`, `phase5/test_pilot_ops_pristine_c8763bb.log`.
- `test_finance_reconcile_emulator` and `test_functions_resilience` fail on pristine HEAD (recorded earlier).

## 5. Admin Portal screenshots (saved)

`phase5/screens/`: `admin-console-coupons.png`, `console-analytics.png`, `console-health.png`, `console-moderation.png`, `console-sellers.png`, `console-staff.png`, `console-flags.png`, `control-center-after.png`, `admin-portal-1366.png`, `admin-portal-360.png`. The pricing and delivery panels have no screenshot yet (the harness does not capture them); a screenshot pass is a follow-up.

## 6. Unverified or open (must be stated)

1. **Checkout UI does not call `couponApply` / `couponRelease` yet.** The backend is ready and tested, but a buyer cannot apply a coupon in the app. This is the largest remaining product gap.
2. **`pesapalCheckout` takes the buyer amount from the client** and sends it to PesaPal. Settlement now refuses any mismatch (`price_review`), so the platform is not credited and goods are not released. The buyer may still be charged a client-chosen amount that needs manual refund. Fix: compute the amount from the orders on the server inside `pesapalCheckout`.
3. **Multi-order PesaPal baskets:** the exact paid-amount rule applies only when one target is paid. For baskets, the existing `amount_exceeds_payment` check applies; a per-target exact split is not implemented.
4. **Services are not eligible** for coupons (refused by design). Needs split-aware service settlement.
5. **Refund after a coupon was paid:** the redemption stays `paid` and the coupon is consumed. Decision needed from the owner (restore the slot or not).
6. **Commission base:** the platform fee is computed on the buyer-paid (payable) amount. Owner to confirm.
7. **Real PesaPal not tested:** no sandbox keys in this environment. `GetTransactionStatus` reconciliation (`runPesapalReconcile`) is exercised by existing emulator tests with stubs; it is not verified against PesaPal.
8. **Feed subscription cards:** not covered by browser tests (syntax and logic checked). If the pricing lookup fails, the hard-coded fallback is shown; the server still re-checks the price.
9. **Delivery prefer-driver** is in the UI and backend but was not exercised in the browser (only hold on/off).
10. **Pricing UI** writes `system/pricing` through audited MFA callables; `pricing-core.js` defaults still need a code change to change defaults.

## 7. Owner dependencies

- Set `SUPER_ADMIN_EMAILS` in `functions/.env.<project>` (owner `admin@sokohai.com`). Not set in this environment (placeholder documented in `functions/env.template.txt`).
- Approval for: commit, push, merge, deploy, production provisioning, production DB writes, APK build.
- Commit `2cfb1d8` (mentioned earlier) was not found in the repo or remote; owner to supply it if relevant.
- Open owner decisions: items 4, 5, 6 above; campaign split values per campaign (Super Admin sets these in the portal).
- B4 / B4a in `OWNER-REQUIREMENTS-AND-DECISIONS.md` remain open.

## 8. Android asset (not changed)

`native-app/src/main/assets/web/...` is unchanged. After approval, sync these web files into the asset via the existing sync script: `js/admin/console-modules.js`, `js/admin/portal.js` (unchanged here), `js/app/09-feed-announcements.js`. Backend (`functions/`) and rules are not part of the Android asset.

## 9. Git status and commit details

- Branch `admin-portal-r2-2026-12-29`, HEAD `e20af54` (local commit, not pushed). Parent `c8763bb`. Report: `admin-audit/test-evidence/GIT-ANCESTRY-e20af54.md`.
- The earlier local commit `e20af54` was made before the owner's later instruction "no commit until approved". It was not reverted (history must be kept). The owner should be told.
- Working tree: 16 tracked files changed since `e20af54` (+567/−69 lines, excluding screenshots) and new untracked files (`tools/test_coupon_redemption_emulator.mjs`, `tools/test_owner_super_admin_emulator.mjs`, evidence folders). The 13 pre-existing uncommitted changes are preserved. `tools/test_admin_portal_browser.mjs` (one of the 13) received additive coupon steps; its pre-change copy is saved. Phase-3 screenshots were overwritten by a test run and restored byte-for-byte from the pre-coupon archive (verified: 11/11 identical).
- Checkpoint: `/home/user/backups/r5-coupon-final/` (`changes-since-e20af54.patch`, `.stat`, `new-untracked-tests-and-evidence.tgz`, `SHA256SUMS`, and `.before` copies of edited files). Earlier backups: `/home/user/backups/r4-pre-coupon/`.
