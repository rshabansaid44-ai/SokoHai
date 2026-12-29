# SokoHai — Admin Roles & Permissions (audit)

**Repo:** `rshabansaid44-ai/SokoHai` · `main` @ `c8763bb` · Audit date 2026-12-29
**Kanuni:** ruhusa zinathibitishwa na **server** (Cloud Functions + Firestore rules), si kuficha vifungo kwenye frontend pekee.

---

## 1. Chanzo cha mamlaka

| Suali | Jibu |
|---|---|
| Admin anatambulika na nini? | **Custom claims** kwenye Firebase Auth: `admin:true`, `superAdmin:true`, `role:'…'` |
| Je, barua pepe inaruhusu admin? | **Hapana** kwenye Firestore rules (`[D-05]`: email verified *si* mamlaka). Kwenye Cloud Functions, email verified ya `SUPER_ADMIN_EMAILS`/`ADMIN_EMAILS` (functions/.env) inatumika kama chanzo cha kwanza cha u-admin, lakini rules zinatumia claims tu. |
| Anayeweza kuipa cheo? | Super Admin pekee (`adminSetRole`, superAdmin + MFA). Hakuna kujipa cheo. |
| Mabadiliko yanaanza lini? | `revokeRefreshTokens` → mtumiaji anapotoka na kuingia tena. |
| Ikiwa mtumiaji amezimwa? | `adminActivateMyClaims` huweka claims zinazotokana na server policy, ikiwa email verified. |

**Code:** `functions/authz.js` (policy moja kwa kila module), `functions/admin-authority.js` (`requireAdmin`, `requirePermission`, `requireSuperAdmin`, `requireMfa`), `firestore.rules` (`isAdmin`, `isSuperAdmin`, `isScopedAdmin`).

---

## 2. Roles na ruhusa

### 2.1 Permission map (protokali halisi ya server)

| Role | Ruhusa |
|---|---|
| `superAdmin` | `*` — yote, pamoja na roles/roles.manage, pesa, sera, mfumo |
| `financeAdmin` | `finance.read`, `finance.manage`, `audit.read` |
| `marketplaceAdmin` | `marketplace.read`, `marketplace.manage` |
| `customerSupportAdmin` (support) | `support.read`, `support.manage`, `users.read`, `orders.read` |
| `moderationAdmin` | `moderation.read`, `moderation.manage`, `reports.read` |
| `securityAdmin` | `security.read`, `security.manage`, `users.read`, `audit.read` |
| `admin` (legacy) | `isAdmin()` → yote kama admin (mappings rasmi ya zamani) |

**Code:** `functions/authz.js` → `ADMIN_ROLE_PERMISSIONS`, `hasPermission()`, `permissionsFor()`.

### 2.2 Matrix ya ruhusa kwa sehemu ya portal

| Sehemu ya portal | Permission inayotakiwa |
|---|---|
| overview | `*` (superAdmin) / admin |
| accounts (users) | `users.read` |
| roles | `roles.manage` (kabisa; kabla ya 2026-12-24: `ROLE.admin`) |
| agents | `marketplace.read` |
| verify | `marketplace.read` |
| trust | `marketplace.read` |
| users | `users.read` |
| listings | `marketplace.read` |
| products/services/drivers | `marketplace.read` |
| prices | `marketplace.read` |
| auctions | `marketplace.read` |
| groupbuy | `marketplace.read` |
| live | `moderation.read` |
| orders | `orders.read` |
| finance | `finance.read` |
| sokopay | `finance.read` |
| disputes | `finance.read` |
| withdrawals | `finance.read` |
| policy | `finance.read` (superOnly) |
| reports | `reports.read` |
| chatreports | `moderation.read` |
| support | `support.read` |
| notifications | `support.read` |
| search/seo | `marketplace.read` |
| security | `security.read` |
| settings | `finance.read` (superOnly) |
| audit | `audit.read` |
| errors | `security.read` |

**Code:** `js/admin/portal.js` → `SECTION_PERMISSIONS`, `ROUTE_PERMISSIONS`, `allowed()`, `canOpenRoute()`.

### 2.3 Matrix ya vitendo vya backend

| Kitendo | Guard ya server | Audit |
|---|---|---|
| `adminSetRole` | superAdmin + MFA | ✅ `ROLE_SET` + `security_events` |
| `adminSetAccountStatus` | `security.manage` + MFA (superAdmin kwa admin) | ✅ |
| `adminApproveAgent` / `Reject` / `SetAgentStatus` | `marketplace.manage` + MFA | ✅ |
| `adminSetVerification` | `marketplace.manage` + MFA | ✅ |
| `adminSetTrustBadge` | `moderation.manage` + MFA + evidenceRef | ✅ |
| `adminModerateListing` | `moderation.manage` + MFA | ✅ |
| `adminSetEscrowPolicy` | superAdmin + MFA | ✅ |
| `adminAuditQuery` | `audit.read` | — |
| `adminWhoAmI` | signed in | — |
| `adminActivateMyClaims` | signed in + verified email + server policy | ✅ |
| `adminUserRole` | superAdmin + MFA (read) | — |
| `adminResolveDispute` / `adminPaymentReviewResolve` / `adminApproveOrderPrice` / `refundOrder` | admin (MFA kwa baadhi) | ✅ |
| `walletAdjust` | admin + MFA (self-credit denied) | ✅ ledger |
| `withdrawalResolve` | admin + MFA (dual approval inapurushwa) | ✅ |
| `escrowRelease` (admin override) | admin + MFA + reason | ✅ |
| `adminAuctionsList/Detail/Action` | admin | ✅ |
| `adminGroupBuyList/SetGroupBuyPolicy` | admin / superAdmin (real money) | ✅ |
| `adminSearchBackfill` | admin + MFA | ✅ |
| `adminBackfillUserCards` | superAdmin | ✅ |
| `adminVerificationQueue/DocUrls/Decide` | admin | ✅ |
| `adminMoneyWatch` | admin | — |
| `adminSetupStatus` | admin | — |
| `adminMediaAudit` | server trigger | ✅ |
| `commentsModerate` | admin | ✅ |
| `creativeModerate` | admin | ✅ |
| `liveModerate` / `adminLiveRemove` | admin | ✅ |
| `storyRemove` | author au admin | ✅ |
| `systemConfigAudit` / `announcementsAudit` | Firestore trigger | ✅ |
| `auditWalletLedger` / `auditEscrowHolds` / `auditOrderState` | Firestore trigger | ✅ |

---

## 3. Mahitaji ya audit (kila kitendo nyeti)

1. **Sababu (reason)** — `requireReason()` (min 3–10 chars, role-dependent).
2. **Muhuri wa ACTOR** — `actorUid`, `actorEmail`, `actorRole`.
3. **Lengo (target)** — kind + id (orderId, productId, uid, agentDocId, requestId).
4. **Tarehe** — `createdAt` ISO (server time).
5. **Mabadiliko** — `before`/`after` (escrow policy, config changes).
6. **Matokeo** — `result: 'success' | 'denied'`; denials zina `permission` na `reason`.
7. **Audit log** — `admin_audit_log` (append-only), plus `audit_events` (every callable) and `security_events` (denials, role changes, policy changes).

**Rules:** `firestore.rules:940` — `allow read: if isAdmin(); allow create: if isAdmin() && (mod_*|promo_*); allow update, delete: if false;`

**Note:** Browser-write exception (`mod_*`, `promo_*`) ni kwa SokoHuru fallback pekee, yenye schemma imara, `actorUid == request.auth.uid`, `via:'browser'`, reason ≥5, na `admin_audit_log` stamping. Hii ni kiusalama lakini inapunguza uhakika wa server kwa vitendo viwili hivi. Inapendekezwa kuhamisha kwenye callable ya server (ona roadmap).

---

## 4. Mapengo / za kufanywa

| # | Mapengo | Ushahidi |
|---|---|---|
| P1 | `roles` inawezeshwa kwa `ROLE.admin` (`allowed()` line 151) — hii ni legacy; kazi yote ya kupeana cheo ni superAdmin server-side, lakini UI inaweza kuonyeshwa kwa admin wa zamani. | `portal.js` `allowed()` |
| P2 | `SECTION_PERMS` inatumia `finance.read` kwa `settings` na `policy` — sawa, lakini haizuilii `financeAdmin` kufanya mambo ya superAdmin. | `portal.js` |
| P3 | `adminSetVerification` inatumia `marketplace.manage` — admin wa moderation anaweza kuthibitisha muuzaji. | `admin-authority.js` |
| P4 | Hakuna permission kama `settings.manage` — mipangilio ya mfumo inaangaliwa kwa `finance.read` na superOnly. | `portal.js`, `admin-authority.js` |
| P5 | `adminSetEscrowPolicy` inatumia `requireSuperAdmin` (si `security.manage`), sawa. | `admin-authority.js` |
| P6 | `walletAdjust` inakataa kujiongezea mwenyewe (self-credit denied). | `index.js` |
| P7 | `adminActivateMyClaims` haiwezi kuipa `superAdmin` kwa mtu mwingine — inachukua role kutoka `authz.roleOf(req)`. | `admin-authority.js` |
| P8 | Session expiry ni client-side; refresh token ya server inabaki ya kunadasisha. | `portal.js` |
| P9 | Scoped roles (`financeAdmin`, etc.) hazionekani kwenye `firestore.rules` `isAdmin()` kwa kuangalia `role` — `isScopedAdmin()` inatumika kwenye baadhi ya rules. Hii inamaanisha baadhi ya rules zinatumia `isAdmin()` (ambayo haina scoped roles) — kwa mfano, `system/{doc}` write inatumia `isSuperAdmin()` na `isAdmin()`. Scoped role haiwezi kuandika `system/{doc}` zisizokuwa config/launch/promotion_packages. | `firestore.rules` |

> **Uzoefu:** scoped roles zinafanya kazi kupitia `authz.hasPermission()` kwenye callables. Kwa Firestore rules, `isAdmin()` hajumuui scoped roles (isipokuwa `isScopedAdmin()` mahususi). Hii ni muundo salama (scoped role has fewer direct Firestore rights), lakini inahitaji kuratibuwa katika roadmap.

---

## 5. Uthibitishaji wa tests

| Test | Matokeo |
|---|---|
| `tools/test_admin_role_permissions.mjs` | 0 failures (matrix kamili ya roles/permissions) |
| `tools/test_admin_authz_matrix_emulator.mjs` | 14 passed, 0 failed (7 identities × admin gate; audit ya denials) |
| `tools/test_admin_agent_authority.mjs` | 9 passed, 0 failed |
| `tools/test_admin_user_role_emulator.mjs` | 9 passed, 0 failed (MFA gates) |
| `tools/test_admin_activate_claims_emulator.mjs` | 7 passed, 0 failed |
| `tools/test_auction_admin_emulator.mjs` | 11 passed, 0 failed |
| `tools/test_admin_control_center.mjs` | 24 passed, 0 failed |
| `tools/test_admin_portal_separation_contract.mjs` | 0 failures |
| `tools/test_super_admin_provisioning_logic.mjs` | 12 passed, 0 failed |
| `tools/test_super_admin_provisioning_emulator.mjs` | 6 passed, 0 failed |
| `tools/test_admin_portal_browser.mjs` | 5 PASS; BLOCKED at TOTP enrolment (emulator implements SMS MFA only) |
| `tools/test_admin_mfa_real_tokens_emulator.mjs` | 7 passed, 0 failed (real emulator-issued tokens; phone second factor; server refuses without it, accepts with it, audited) |

Zaidi: `admin-audit/test-evidence/*.log`.
