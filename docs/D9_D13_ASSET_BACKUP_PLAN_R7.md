# D9 / D13 — stale assets and backups: inventory and separation plan (R7)

Status: inventory complete; verification in place (`tools/test_asset_backup_separation_guard.mjs`: 6 PASS, 2 OPEN).
**Nothing was moved, untracked or deleted.** Every removal below needs Owner approval (Git removal is not done without it).

## Verified facts
- `dist/` (hosting public dir) has no stale top-level directories and no backup-like files (673 files).
- `native-app/src/main/assets/web/` (659 files) is byte-identical to the web source for every file (sha256).
- `native-app/build/sync-web-assets-backups/` holds 9,226 files from the earlier accidental asset sync (master audit). It is git-ignored (`.gitignore` `native-app/build/`) and is kept as evidence. Not deleted.

## Top-level directories (inventory: `evidence/d9_d13/d9_inventory.tsv`)
| Directory | Files | Tracked | Referenced by build/config/tools | Classification | Action (Owner approval) |
|---|---|---|---|---|---|
| Claude outputs | 1 | 1 | no | stale, unreferenced | untrack or move out of repo (D9) |
| _MABADILIKO | 5 | 5 | no | stale, unreferenced | untrack or move out (D9) |
| _audit-preview | 3 | 3 | no | stale, unreferenced | untrack or move out (D9) |
| _sokohai-local | 17 | 17 | no | stale, unreferenced | untrack or move out (D9) |
| verification-auction-live | 54 | 54 | no | stale, unreferenced | untrack or move out (D9) |
| regression-tests | 2 | 2 | no | stale, unreferenced | untrack or move out (D9) |
| patches | 1 (5.2 MB) | 1 | no (word "patches" only in comments) | stale candidate | untrack or move out (D9) |
| _originals | 5 | 5 | firebase.json hosting ignore; build_dist forbids it | excluded from production | keep or untrack (D9) |
| _old_fonts_project | 160 (5.0 MB) | 160 | build_dist forbids it | excluded from production | keep or untrack (D9) |
| _source_backups, audit-shots | 0 | 0 | — | empty directories | remove empty dirs (no Git content) |
| Live, KEEP | vendor, downloads, twa-project (TWA packager), test-artifacts and taxonomy-draft (used by tests), html, tools, functions, docs | | | | — |

## Tracked backup files (D13, 10 files; `tools/test_asset_backup_separation_guard.mjs` check 7)
- `_originals/functions/local-server.js.backup`, `_originals/functions/negotiation.js.backup-before-undefined-fix`
- `assets/js/app/00-bootstrap.js.backup-auth-emulator`, `assets/js/app/00-bootstrap.js.backup-local-firestore`, `assets/js/app/54-error-core.js.backup-before-local-fix`
- `js/app/54-error-core.js.backup-before-local-fix`
- `firestore.rules.backup-before-chatblocks-null-fix`, `firestore.rules.backup-before-product-rule-fix`, `firestore.rules.backup-chat-fix`, `firestore.rules.backup-user-state`

Not shipped: none of these is in `dist/` or the Android assets. They are in the repo and in Git history. Removing them from Git history (rewrite) is a separate Owner decision (D13) and is NOT recommended without a full backup of the repository.

## Proposed separation (for Owner approval, not executed)
1. Owner approves list A (stale top-level directories) for removal from the index, with a copy kept in a dated archive outside the repository.
2. Owner approves list B (10 backup files) for removal from the index.
3. Owner decides whether history rewrite is needed (D13). Default: no rewrite.
4. After approval: re-run `tools/test_asset_backup_separation_guard.mjs` (expect 8 PASS, 0 OPEN) and `build_dist.mjs --minify --check`.

## Not changed by this work
- No file deleted, moved, or untracked. No `git rm`. No history rewrite.
- The accidental-sync backup in `native-app/build/` is preserved as evidence.
