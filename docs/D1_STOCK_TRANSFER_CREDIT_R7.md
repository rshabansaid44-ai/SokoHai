# D1 — Stock transfer: server-verified destination credit (R7)

Branch `fix/r17-security-2026-12-29`, base HEAD `2cfb1d8` (uncommitted). No production data touched.

## Gap
`stockTransferFinalize` changed `completing` -> `completed` without checking the destination stock credit.

## Change
- `functions/index.js` `stockTransferFinalize`: inside the transaction, reads
  `inventory_movements/adjust_onboarding-receive-<transferId>` and requires: same `productId`,
  `quantity` = transfer quantity (> 0), `movementType` TRANSFER, `actorUid` = finalizing user.
  Otherwise `failed-precondition` (`CREDIT_NOT_VERIFIED`), status stays `completing`.
- `tools/test_stock_transfer_finalize_credit.mjs` (new, emulator): cases A–G.
- `tools/test_r17_fix_stock_transfer_tokens.mjs`: S9 fixture corrected (it completed a transfer with no credit;
  now asserts refusal first, then writes the credit movement in the shape inventoryAdjust writes).
- `package.json`: script `test:stock-transfer-finalize:emulator`.

## Evidence (emulator, demo-sokohai)
- FAIL-before: A–E FAIL, F–G PASS (`evidence/d1/FAILBEFORE_stock_transfer_finalize_credit.log`). Case E's first fixture was invalid (inventoryAdjust refused the staff credit); corrected to a direct write of the forged-actor movement before the FAIL-before run.
- PASS-after: 7/0 (`evidence/d1/PASSAFTER_stock_transfer_finalize_credit.log`).
- `test_r17_fix_stock_transfer_e2e`: 16/0.
- `test_r17_fix_stock_transfer_tokens`: S1–S10 PASS.
- `test_r17_fix_stock_transfer_rules`: exit 0. `test_inventory_rules`: 45/0.

## Limits
- The credit check matches product, quantity, movement type and actor. It does not verify the destination branch/store, because the transfer records the branch as a name only. Owner decision if a stricter store match is required.
- Case E's fixture is a direct Admin-SDK write (inventoryAdjust refuses the staff credit in this fixture setup). It tests the finalize check only.
- Browser flow (`js/app/14-map-onboarding.js`) was not changed.
