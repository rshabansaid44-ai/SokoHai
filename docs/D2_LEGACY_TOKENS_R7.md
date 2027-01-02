# D2 — legacy stock-transfer tokens: expiry gate and secure migration (R7)

## Root cause (verified)
Transfers created before R-10 store plaintext `pickupToken` / `deliveryToken` and have NO `tokenExpiresAt`.
`stkExpired()` only checked `tokenExpiresAt`, so a legacy token never expired. The code comment recorded this as "documented".

## Change (functions/index.js, `stkExpired` and its two call sites)
- New owner-controlled gate `STK_LEGACY_MAX_AGE_HOURS`.
  - Unset or 0 (default): behaviour is UNCHANGED. Active legacy transfers are NOT invalidated.
  - Set to N hours: an UNUSED legacy token expires N hours after the transfer's `createdAt`.
  - A legacy record with no `createdAt` fails closed when the gate is ON.
- Hashed (R-10) transfers keep their own `tokenExpiresAt` rule. The gate does not touch them.

## Migration (tools/stock_transfer_legacy_tokens_migration.mjs)
- dry-run by default. `apply` is refused unless the Firestore emulator host is set (production apply needs a separate Owner-approved run).
- Migrates only UNUSED legacy plaintext whose status matches the token (pickup: awaiting_pickup; delivery: in_transit).
- Writes `sha256('stk|'+kind+'|'+TOKEN)` (identical to the server hash) and deletes the plaintext field. It does NOT add `tokenExpiresAt` and does NOT change status.
- Skips `USED` markers and already-hashed records.

## Tests (tools/test_stock_transfer_legacy_tokens_emulator.mjs)
FAIL-before (`evidence/d2/FAILBEFORE_legacy_tokens.log`): L2, L2b, L4 failed (gate missing); M1–M4 failed (stub). 3 pass (L1, L3, L5 = unchanged-behaviour guards).
PASS-after: 10 passed, 0 failed (`evidence/d2/PASSAFTER_legacy_tokens.log`).
Regression after the change: `test_r17_fix_stock_transfer_tokens` S1–S10 PASS; `test_r17_fix_stock_transfer_e2e` 16/0; `test_stock_transfer_finalize_credit` 7/0.

## Owner decisions (not taken here)
- D2a: choose the legacy maximum age (or a cutoff date) and whether to set `STK_LEGACY_MAX_AGE_HOURS`. Enabling it invalidates old unused legacy transfers.
- D2b: approve a production run of the migration (hashes remaining plaintext). Production data is not touched by this work.
