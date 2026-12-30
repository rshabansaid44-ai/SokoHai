# Remediation round 3 — evidence index (2026-12-29)

Commit e20af54 (branch admin-portal-r2-2026-12-29) is NOT changed by this round. All changes below are uncommitted.

## 1. P5 dispute payouts (T21–T23) — fixture vs backend
- Cause: fixture ADMIN token had no `firebase.sign_in_second_factor`. `walletAdjust` calls `adminAuth.requireMfa` (index.js:876). The backend was correct; the P5 fixture pre-dated that gate (2026-12-24) and was never updated.
- Fix (tools/test_phase2_security.mjs): P5 uses ADMIN_MFA (totp claim, same as real TOTP sign-in). Backend unchanged. New test T23b proves an admin WITHOUT MFA is refused with no money moved.
- Before: `phase2-p5/before_fix.log` — 38 passed, 3 failed (T21, T22, T23; MFA-required).
- After: `phase2-p5/after_fix.log` — 42 passed, 0 failed.

## 2. Self-promotion (item 7)
- tools/test_control_center_emulator.mjs: +2 tests (finance admin cannot grant superAdmin to self or to another user; no claim written).
- Log: `phase2-p5/control_center_selfpromo.log` (33/0 after label fix; see phase5/batch_r3).

## 3. Regression
- `phase5/full_test_emulator_r3.log`: `npm run test:emulator` EXIT 0 — Phase 1 57/0, Phase 2 42/0, Phase 3 34/0, all further suites pass.
- `phase5/batch_r3/SUMMARY.txt`: all admin/control-center/authz/pricing/delivery/MFA suites pass (see file).
- `phase5/browser_r3.log`: admin portal browser + emulator 44/0.

## Not done in this round (see report)
- Coupon redemption (item 5): needs owner policy decisions. No client-controlled discount exists today; orderWalletPay only debits a server-verified amount (>= expectedOrderAmount).
- SokoPay reconcile, pricing UI edit, delivery dispatch UI (item 6): not started.
