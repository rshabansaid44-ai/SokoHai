# platform_stats/current — assessment (2026-12-29)

Rule (unchanged): `platform_stats/{id}` is readable by `isAdmin()` (superAdmin/admin) and never writable by clients.
Writer: server only (`platformStatsRefresh` in `functions/index.js`, Admin SDK, bypasses rules).

## Evidence (grep of current HEAD + working tree, excluding admin-audit)
- `firestore.rules`: `match /platform_stats/{id} { allow read: if isAdmin(); allow write: if false; }` — the rule is unchanged in this work.
- `SOKOHAI-DEEP-AUDIT-PHASE-A.md` / `SOKOHAI-PHASE-B-REPORT.md`: the earlier client auto-seed of `platform_stats/current` was removed; the client now only reads and shows a read-only wait state when the doc is missing.
- `platform_stats` is written only by the server refresh path; the `assets/functions/index.js` copy is a stale packaged copy (not used by `functions/index.js`).

## Dependencies
- Admin console: no module reads `platform_stats` directly yet. The "real analytics" module reads live collections through `adminAnalyticsOverview` (superAdmin only). Scoped admins are denied by the rule (`isAdmin()` excludes scoped roles) and this is kept as tested in `test_admin_console_rules_emulator.mjs` (57+ checks).
- Rules test seeds `platform_stats/current` through the Admin SDK before reads (the rule was not weakened).

## Decision
- No change to the rule or to the writer. Admin analytics stays on the callable path.
- Open item: when `platformStatsRefresh` is scheduled in production, the owner must confirm the schedule; this is an owner dependency (no production access here).
