# Owner / Super Admin = admin@sokohai.com — local proof (2026-12-29)

## Configuration
- Address is NOT in source. Server config: `SUPER_ADMIN_EMAILS` (functions/.env.<project>). Template documented in `functions/env.template.txt`.
- Production `functions/.env.<project>` was NOT changed. Owner must add `SUPER_ADMIN_EMAILS=admin@sokohai.com` there (owner approval required).
- Test sets SUPER_ADMIN_EMAILS inside its own process only.

## Firebase Auth account
- Production: not checked, not created (no production access; no approval). Owner must confirm the account exists, email is verified, and TOTP MFA is enrolled.
- Dependency B4a (owner records): sokohai.com mailboxes are not yet confirmed active/monitored. Open.

## Gaps found and fixed in this round
1. Another Super Admin could lower the owner's role (guard only checked claims; owner has none). Fixed in adminSetRole: the config owner's role can only remain superAdmin.
2. Any securityAdmin could suspend the owner account. Fixed in adminSetAccountStatus: owner cannot be suspended by anyone.

## Tests
- tools/test_owner_super_admin_emulator.mjs: before fixes 15/1 (log owner_super_admin_before_fix.log); after 17/0 (owner_super_admin_after_fix.log).
- Covered: verified owner = superAdmin; unverified / look-alike emails not; owner without MFA refused; owner sees 14 modules and runs switches/maintenance; admins refused; no self-promotion; no grant to others; owner role and account protected; no literal address in production source.
