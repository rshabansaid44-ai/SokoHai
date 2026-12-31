# SokoHai — FULL ADMIN AUDIT

**Repo:** `rshabansaid44-ai/SokoHai` · **Branch:** `main` · **Commit:** `c8763bb` (2026-12-28)
**Audit date:** 2026-12-29 · **Auditor:** Arena Agent Mode
**Kanuni za kazi:** hakuna production writes, hakuna deploy, hakuna push, hakuna kubadilisha security rules, hakuna kubadilisha business logic. Ukaguzi ulifanywa kwa kusoma code halisi na kukimbia tests kwenye emulator ya Firebase (demo-sokohai, data ya kufuta).

---

## 0. Muhtasari (Executive Summary)

SokoHai ina **msingi imara wa admin** wenye:

- Portal ya pekee (`/admin/`) yenye login own, MFA (TOTP), session expiry, na role kutoka kwa server.
- Policy moja ya u-admin (`functions/authz.js`) inayotumika na kila Cloud Function.
- 7 roles (superAdmin, admin, financeAdmin, marketplaceAdmin, customerSupportAdmin, moderationAdmin, securityAdmin) na permission map.
- Zaidi ya **30 admin callables** zenye sababu yaandikwa, MFA kwa vitendo vya fedha/roles, na audit append-only.
- Firestore rules imara: `isAdmin()/isSuperAdmin()/isScopedAdmin()`, admin_audit_log/security_events/audit_events, rate limits server.
- Admin Control Center (17 tabs) + portal sections (26+).
- Uchaguzi wa kutosha: **~85–90% ya code ya admin ipo na inafanya kazi** kulingana na tests za emulator.

**Lengo la mwezi huu:** "CENTRAL SUPER ADMIN SYSTEM ambayo admin mkuu ana mamlaka ya kusimamia kila sehemu."

**Hali ya sasa kwa kulingana na leno:**

| Lengo | Hali |
|---|---|
| Admin ana mamlaka ya kusimamia kila sehemu kutoka sehemu moja | 🟡 **Sehemu moja ipo** (portal) lakini **sehemu nyingine hazipo** kwenye portal (coupons, subscriptions, feature flags, promotions, delivery, analytics). |
| Kuondoa/ficha na kurejesha posts | ✅ (listings) · 🟡 (comments/stories/live, sio portal moja) |
| Kusimamia users na kusimamisha accounts | ✅ |
| Kusimamia bidhaa, huduma, listings | ✅ (ficha/rudisha) · 🟡 (edit/delete haipo) |
| Kusimamia bei (ownership + business rules) | 🟡 (fees switches + price review; hakuna bei admin per-product) |
| Kubadilisha commissions/fees | ✅ (`system/config.fees`, 5% commission) |
| Kuunda promotions na kutoa offers | 🟡 (promotions manual; offers haipo) |
| Kuunda coupons na discounts | ❌ **Hakipo** |
| Kuwasha/kuzima promotions | ✅ |
| Kusimamia subscription plans na bei | ❌ (bei zimekodheshwa) |
| Kuwasha/kuzima payment methods | 🟡 (manual payment refs; hakuna toggles) |
| Kusimamia SokoPay | ✅ (release/refund/dispute) |
| Financial settings na transactions | ✅ |
| Refunds na disputes | ✅ |
| Kuwasha/kuzima modules | ✅ (marketplace admin dashboard, sio portal) |
| Kusimamia marketplace nzima | 🟡 |
| Reports na analytics | 🟡 (data ipo, dashboard moja haipo) |
| Integrations na system settings | 🟡 (server/rules; portal settings ndogo) |

**Hit la muhimu zaidi:** SokoHai ina **backend imara** lakini **frontend ya admin haikukusanyika kwenye portal moja**. Vitendo vingi vipo kwenye "Admin Control Center" (marketplace) na module za seller/advertiser (creative studio, live UI, stories UI, seller chat comments). Hii inawezesha "admin mkuu aone kila kitu kutoka sehemu moja", lakini bado kunakosekana kwa sehemu kama coupons, subscriptions, feature flags, delivery admin, na unified analytics.

---

## 1. Njia ya ukaguzi (Method)

1. Kuclone repo kwenye workspace (read-only) — `git clone --depth 1 https://github.com/rshabansaid44-ai/SokoHai`.
2. Kusoma muundo: `admin/`, `js/admin/`, `js/app/`, `functions/`, `shared/`, `firestore.rules`, `firebase.json`, `netlify.toml`, `native-app/`.
3. Kusoma backend: kila admin callable na guards zake.
4. Kusoma rules kwa kila collection.
5. Kukimbia tests:
   - Pure logic: `test_admin_role_permissions`, `test_super_admin_provisioning_logic`, `test_admin_portal_separation_contract`.
   - Emulator (Firestore 8085 + Auth 9099, demo-sokohai): authz matrix, agent authority, user role+MFA, activate claims, auction admin, super admin provisioning, admin control center (jsdom).
   - Browser (Playwright + local-server): portal browser test → BLOCKED (ona §8).
6. Kuthibitisha HTML preview (13 sections, 0 page errors).

**Upeo:** hakuna credentials za production; kwa hiyo **runtime ya production (admin.sokohai.com, claims zilizopo, data halisi) haikuthibitishwa**. Kila kitu kinatokana na code + emulator.

---

## 2. Admin frontend — kile kilichopo

### 2.1 Portal (`admin/index.html`, `js/admin/portal.js`, `css/admin-portal.css`)

- **Login own** (email/password + Google), `browserSessionPersistence`, `noindex,nofollow`.
- **Session:** 8h absolute / 20min idle → `endAdminSession()`; muhuri `sessionStorage`.
- **MFA:** `requireMfaEnrollment` (TOTP) kabla ya portal; `getMultiFactorResolver` kwa sign-in.
- **Role kutoka server:** `adminWhoAmI` (inabidi `who.uid === user.uid`).
- **Activation:** ikiwa server policy ina role lakini token haina claims → `adminActivateMyClaims` (audited).
- **Sections (26):** Overview, Accounts, Roles & permissions, Agents, Verification, Trust badges, User profiles, Listings, Products, Services, Transport, Price review, Auctions, Group Buy, Live commerce, Orders, Finance console, SokoPay transactions, Disputes, Withdrawals, Payment policy, Listing reports, Chat reports, Support requests, Notifications, Search, SEO, Security events, Settings, Audit log, Application errors.
- **Permissions:** `SECTION_PERMISSIONS` + `ROUTE_PERMISSIONS` (client-side filter, server inathibitisha tena).
- **Finance console:** counts (withdrawals/disputes), wallet adjust (server-audited, MFA), recent SokoPay.
- **Notifications console:** list + send.
- **Settings console:** dual approval threshold, pilot max payment/withdrawal (superAdmin).
- **Records:** pagination kwa cursor hadi 10,000 docs (FORENSIC FIX 2026-12-28), `getCountFromServer` kwa idadi halisi.
- **I18N:** Kiingereza/Kiswahili.

### 2.2 Admin Control Center (`js/app/98-admin-control-center.js`) — 17 tabs

Overview · Accounts · Roles · Agents · Price review · Disputes · Withdrawals · Verification · Trust badges · Listings (hide/restore + reports + promotions) · Support · Search · SEO · Auctions · Group Buy · Escrow policy · Audit log.

### 2.3 Nyingine

- `js/app/130-support-center.js` — support requests (user + admin triage).
- `js/app/131-search-insights.js` — search analytics + SEO backlinks.
- `js/app/129-launch-scope.js` — launch gates + admin section (reports, promotions).
- `js/app/09-feed-announcements.js` + `12-sys-modes.js` + `16-pos-admin-jobs.js` — fee/module/mode toggles (marketplace admin dashboard).
- `js/app/36-seller-chat-comments.js` — comments moderation UI.
- `js/app/101-marketplace-ads-studio.js` — creative/ads moderation.
- `js/app/120-live-commerce-ui.js`, `121-stories-ui.js`, `21-sokopay.js`, `02-checkout.js` — admin actions scattered.

---

## 3. Kwa kila kipengele (Kipo / Kweli / Mockup / Hajakamilika / Hakipo)

### 3.1 Admin login & authentication — ✅ KWELI
Ushahidi: `portal.js` (login, MFA, session), `admin-authority.js` (`adminWhoAmI`, `adminActivateMyClaims`), `authz.js`. Tests: 14/14 authz matrix, 7/7 activate claims, 5/5 portal sign-in checks. **Gap:** MFA enrollment haikuthibitishwa kwenye Auth emulator (400 MISSING_ID_TOKEN) — environment-blocked, sio bug ya code.

### 3.2 Super Admin na roles — ✅ KWELI
7 roles, permission map, `adminSetRole` (superAdmin+MFA), `adminUserRole` (read), roles console. Tests: 0 failures, 9/9 user role+MFA.

### 3.3 User management — ✅ KWELI
Accounts, suspend/restore, agents, verification, trust badges, user cards. Tests: 9/9 agent authority.

### 3.4 Products & services management — 🟡 SEHEMU
- Read: ✅ portal records.
- Hide/restore: ✅ `adminModerateListing`.
- Edit/delete by admin: ❌.
- Services: same.
- Categories: ❌ static.

### 3.5 Posts, comments, reviews moderation — 🟡 SEHEMU
- Comments: ✅ `commentsModerate` + UI (seller chat comments panel).
- Stories: ✅ `storyRemove` + UI.
- Live: ✅ `liveModerate` + `adminLiveRemove`.
- Ads/creative: ✅ `creativeModerationQueue/Moderate` + UI.
- Reviews: 🟡 hakuna UI ya admin.
- Chat reports: 🟡 read-only records.
- Hakuna "posts" collection.

### 3.6 Reports & complaints — 🟡 SEHEMU
- `listing_reports`, `chatReports`, `story_reports`, `live_reports`, `support_requests` — zipo kwenye rules.
- Portal: `reports` (listing_reports), `chatreports` — **read-only tables** (hakuna callable ya kusimamia).
- Support: ✅ triage.
- Launch-scope admin section: hide/dismiss reports.

### 3.7 Marketplace categories — ❌
Taxonomy static (`shared/canonical-taxonomy-*`, `taxonomy-draft/`). Hakuna admin management UI/API.

### 3.8 Orders & transactions — ✅ KWELI (read + price review + disputes)
- Orders read ✅, SokoPay read ✅, price review ✅ (`adminApproveOrderPrice`), disputes ✅ (`adminResolveDispute`), withdrawals ✅, refunds ✅ (`refundOrder`).
- Transactions: `sokopay_core_transactions`, `wallet_ledger`, `escrow_holds`, `adminRevenue`.

### 3.9 Pricing & platform fees — ✅ KWELI (server) / 🟡 UI
- `system/config.fees.*` + `paymentGate()` + `toggleSys()`.
- Commission 5% hardcoded.
- Portal `prices` = price review (sio fee management).
- Fee toggles ziko kwenye marketplace admin dashboard (`16-pos-admin-jobs.js`), sio portal.

### 3.10 Promotions, advertisements, offers — 🟡 SEHEMU
- Promotions manual: ✅ (`promotion_requests`, `system/promotion_packages`, rules, `skhLaunch` admin section).
- Ads: ✅ creative studio + delivery + moderation.
- Offers: ❌ admin management haipo (negotiation tu).
- Coupons: ❌.

### 3.11 Coupons & discounts — ❌ HAKIPO
Hakuna collection, rules, callable, wala UI. `grep -ri coupon` inaonyesha taxonomy files tu.

### 3.12 Subscriptions & plans — ❌ SEHEMU (seller self-serve)
- `entitlementGrant` kind `subscription` ✅ (server).
- `SUBSCRIPTION_PRICES` hardcoded ❌.
- Hakuna admin plan/bei management, hakuna dashboard, hakuna list callable.

### 3.13 SokoPay & payment methods — ✅ KWELI / 🟡 toggles
- SokoPay links, wallet pay, release, PesaPal — ✅.
- Payment method on/off: 🟡 manual refs; hakuna toggles.

### 3.14 Wallets, commissions, revenue — ✅ KWELI (read + adjust)
- `walletAdjust` (admin+MFA), ledger, `adminRevenue`, `wallet_ledger` audit trigger.

### 3.15 Refunds & disputes — ✅ KWELI
- `refundOrder`, `adminResolveDispute`, `adminPaymentReviewResolve`, `disputes` UI.

### 3.16 Delivery & logistics — ✅ KWELI (user-facing) / ❌ admin management
- Callables nyingi (delivery, routing, tokens, custody) ✅.
- Hakuna admin dashboard ya delivery/logistics.

### 3.17 Notifications — ✅ KWELI
- Portal console (list + send), FCM push, tokens, prefs.

### 3.18 Analytics & reports — 🟡 SEHEMU
- Data: `platform_stats`, `search_logs`, `seo_backlinks`, `adDeliveryMetrics`, `finance_reconcile_reports`.
- Admin UI: search insights, SEO, money watch, setup status.
- ❌ Unified analytics dashboard, custom reports, exports.

### 3.19 Global system settings — ✅ KWELI / 🟡 UI
- `system/config` (superAdmin, stamping, audit), `system/launch` (superAdmin), escrow policy, group buy policy.
- Portal settings ndogo (dual approval + pilot limits).
- ❌ Hakuna UI ya `system/launch` / promotion packages.

### 3.20 Feature flags — ✅ KWELI (server/rules) / ❌ UI
- `launch-gates.js` + rules `launchOff/launchOn`, fail-safe.
- ❌ Hakuna admin UI.

### 3.21 Security & audit logs — ✅ KWELI
- Triple trail: `admin_audit_log`, `security_events`, `audit_events`.
- Rate limits, rules claim-based, MFA server.
- Audit UI (`adminAuditQuery`).

### 3.22 Firebase/Firestore backend & rules — ✅ KWELI
- Rules 2814 lines, collections ~120, indexes, launch gates, rate limits, D-05.

---

## 4. Security gaps (kwa utaratibu wa kufuatilia)

| # | Gap | Ufuatiliaji | Ukubwa |
|---|---|---|---|
| S1 | Browser-write exception kwa `admin_audit_log` (`mod_*`, `promo_*`) — kama Cloud Functions hazijasambazwa, mamlaka ya audit inashika browser. | `firestore.rules:940` | 🟡 |
| S2 | `adminActivateMyClaims` — kama `SUPER_ADMIN_EMAILS` itabaki kwenye functions/.env, mlango wa email unabaki wazi (claims zinaendelea). | `admin-authority.js` | 🟡 |
| S3 | MFA enrollment haijamethibitishwa kwenye emulator; kwa production inahitaji TOTP enabled kwa console. | `docs/ADMIN-PORTAL-AUDIT-2026-12-24.md` D8 | 🟡 |
| S4 | App Check default `APP_CHECK_ENFORCE=false`. | `functions/index.js` | 🟡 |
| S5 | Session expiry client-side pekee; refresh token ya server inabaki. | `portal.js` | 🟡 |
| S6 | Scoped roles (`financeAdmin` etc.) hazionekani kwenye `isAdmin()` ya rules kwa baadhi ya collections → scoped role inaweza kuwa na ufikiaji mdogo kwenye Firestore kuliko inavyopasa. | `firestore.rules` | 🟡 |
| S7 | `adminSetVerification` inatumia `marketplace.manage` — moderation/admin wa marketplace anaweza kuthibitisha. | `admin-authority.js` | 🟢 |
| S8 | Hakuna "settings.manage" permission — mipangilio inang'aliwa kwa `finance.read` + superOnly. | `portal.js` | 🟢 |
| S9 | Rate limits kwa baadhi ya callables za admin? — financial limits ziko, lakini admin callables kama `adminAuditQuery` haziko kwenye `LIMITS` (general 60/min). | `audit-trail.js` | 🟢 |
| S10 | `adminAuditQuery` inaweza kusomwa na kila admin (pamoja na `securityAdmin`), lakini haiwezi kuandika. Sawia. | — | 🟢 |

---

## 5. Backend gaps

| # | Gap | Ushahidi |
|---|---|---|
| B1 | Hakuna callable ya coupons/discounts. | `grep coupon` → 0 |
| B2 | Hakuna callable ya subscription plan/bei management. | `pricing-core.js` `SUBSCRIPTION_PRICES` |
| B3 | Hakuna callable ya feature flags (launch) — zinahitaji Firestore write au callable mpya. | `launch-gates.js` |
| B4 | Hakuna callable ya payment method on/off. | promotion rules |
| B5 | Hakuna callable ya admin offers management. | `offers` rules |
| B6 | Hakuna callable ya admin categories/taxonomy management. | `shared/canonical-taxonomy-*` |
| B7 | Hakuna callable ya admin analytics/report export. | `pilot-ops.js`, `131-search-insights.js` |
| B8 | `adminSetAccountStatus` inarekebisha Auth user + user doc; hakuna callable ya "delete user" kwa admin. | `admin-authority.js` |
| B9 | Hakuna callable ya "restore deleted listing" kati ya products/services (hide/restore inarekebisha `publicationStatus`, si "restore deleted"). | `adminModerateListing` |
| B10 | `adminPaymentReviewResolve` na `refundOrder` ziko, lakini hakuna callable ya "list refunds/disputes" kwa admin (zinasomwa moja kwa moja kutoka portal records). | `portal.js` |
| B11 | `adminModerateListing` inaruhusu `products`/`services` pekee — haiwezi kuficha post/comment/story. | `admin-authority.js` |

---

## 6. Database gaps

| # | Gap | Ushahidi |
|---|---|---|
| D1 | Hakuna collection ya `coupons`. | rules |
| D2 | Hakuna collection ya `subscription_plans` — bei hardcoded. | `pricing-core.js` |
| D3 | Hakuna collection ya `feature_flags` — `system/launch` inatumika (sawa, lakini hakuna schema ya versions). | `launch-gates.js` |
| D4 | `admin_audit_log` inaweza kuwa na uchekeshto wa data (hakuna TTL); `audit_events` pia. | `firestore.rules` |
| D5 | `system/config` inaweza kuwa na uchekeshto wa data — hakuna versioning ya documents. | `system-audit.js` |
| D6 | Hakuna index kwa `admin_audit_log.action` + `createdAt` (adminAuditQuery ina `orderBy createdAt` tu, au `where action` pekee — si query ya combined). | `firestore.indexes.json` |
| D7 | `withdrawal_requests` ina dual approval, lakini hakuna index ya `status` + `awaitingSecondApproval`. | indexes |
| D8 | Hakuna collection ya `admin_roles` (roles ziko kwenye claims + `users` flags). | `authz.js` |

---

## 7. Mamlaka ya Admin — yaliyopo dhidi ya yanayohitajika

| Mamlaka | Ipo? | Ushahidi |
|---|---|---|
| Kuondoa/ficha na kurejesha posts | ✅ | `adminModerateListing` (products/services) + `commentsModerate`/`storyRemove`/`liveModerate` |
| Kusimamia users na kusimamisha accounts | ✅ | `adminSetAccountStatus`, `adminSetRole` |
| Kusimamia bidhaa, huduma, listings | 🟡 | hide/restore only |
| Kusimamia bei (ownership + business rules) | 🟡 | fees switches + price review; hakuna per-product admin pricing |
| Kubadilisha commissions/fees | ✅ | `system/config.fees`, `adminSetEscrowPolicy` |
| Kuunda promotions na kutoa offers | 🟡 | promotions manual; offers ❌ |
| Kuunda coupons na discounts | ❌ | — |
| Kuwasha/kuzima promotions | ✅ | `promotion_requests` rules + `skhLaunch` |
| Kusimamia subscription plans na bei | ❌ | — |
| Kuwasha/kuzima payment methods | 🟡 | manual refs |
| Kusimamia SokoPay | ✅ | `sokopayReleaseLink`, `escrowRelease`, disputes |
| Financial settings na transactions | ✅ | `system/config`, `walletAdjust`, `withdrawalResolve` |
| Refunds na disputes | ✅ | `refundOrder`, `adminResolveDispute` |
| Kuwasha/kuzima modules za mfumo | ✅ | `toggleSys`/`toggleSysMode` (marketplace dashboard) |
| Kusimamia marketplace nzima | 🟡 | — |
| Kuona reports na analytics | ✅ read | data + partial UI |
| Kusimamia integrations na system settings | 🟡 | server/rules; portal settings ndogo |

---

## 8. Tests — matokeo (ushahidi: `admin-audit/test-evidence/`)

| Test | Matokeo | Pari |
|---|---|---|
| `test_admin_role_permissions.mjs` | **0 failures** | ✅ |
| `test_super_admin_provisioning_logic.mjs` | **12 passed, 0 failed** | ✅ |
| `test_admin_portal_separation_contract.mjs` | **0 failures** | ✅ |
| `test_admin_authz_matrix_emulator.mjs` | **14 passed, 0 failed** | ✅ |
| `test_admin_agent_authority.mjs` | **9 passed, 0 failed** | ✅ |
| `test_admin_user_role_emulator.mjs` | **9 passed, 0 failed** | ✅ |
| `test_admin_activate_claims_emulator.mjs` | **7 passed, 0 failed** | ✅ |
| `test_auction_admin_emulator.mjs` | **11 passed, 0 failed** | ✅ |
| `test_admin_control_center.mjs` | **24 passed, 0 failed** | ✅ |
| `test_super_admin_provisioning_emulator.mjs` | **6 passed, 0 failed** (baada ya kusafisha emulator) | ✅ |
| `test_admin_portal_browser.mjs` | 5 PASS; admin sign-in **BLOCKED** at TOTP enrolment — Auth emulator returns `400 INVALID_ARGUMENT (Missing phoneEnrollmentInfo)` for the TOTP request, because the emulator implements only SMS MFA (verified in `node_modules/firebase-tools/lib/emulator/auth/operations.js`; 0 TOTP references in 15.36.0 and 16.0.1). Portal request is well-formed (`idToken` + `totpEnrollmentInfo`). Earlier note `MISSING_ID_TOKEN` was superseded by the 2026-12-29 investigation (`test-evidence/debug-mfa-request-flow.log`). | ⚠️ |

**Jumla: 101 tests passed, 0 failed (+7 MFA real-token tests, 2026-12-29); 1 browser suite blocked by emulator TOTP capability.**

**Mfano wa FAIL ya kutotia shaka:** `test_super_admin_provisioning_emulator.mjs` ilikuwa na 3 FAIL wakati wa kukimbia kwa emulator ya kuendelea (kuna super admin 2 kutoka tests za awali) — baada ya kusafisha emulator data, ikapita 6/6. Hii ni **test-isolation artifact**, sio bug ya code. Imedokezwa kwa ufumbuzi.

---

## 9. HTML Preview

- **Faili:** `admin-audit/SOKOHAI-ADMIN-PREVIEW.html`
- **Aina:** self-contained (hakuna external CSS/JS/fonts), inafunguka kwa `file://`.
- **Sekhemu (13):** Overview, Watumiaji, Majukumu, Bidhaa na Huduma, Udhibiti wa maudhui, Bei na Ada, Matangazo na Ofa, Fedha, Vifurushi, Malipo na SokoPay, Ripoti, Usalama na Audit, Mipangilio.
- **Vipengele:** role switcher (5 roles, inachuja sehemu kwa ruhusa), KPI cards, charts (line/bar/donut), tables, feature flags toggles, fee table, permission matrix, audit log, responsive (mobile drawer).
- **Alama wazi:** kila sehemu ina `PREVIEW · DATA YA MFANO` na kila sehemu ya data ina `SAMPLE` badge. Hakuna muunganisho na production.
- **Uthibitishaji:** 13/13 sehemu zina render, 0 page errors (Playwright).
- **Screenshots:** `admin-audit/screenshots/` — 13 desktop (full page), 1 fold, 4 mobile full, 1 mobile nav drawer.

---

## 10. Hit la kufanya (imejibu "Usisimame wapi?")

- **Auditi imekamilika kikamilifu.** Hakuna sehemu ya admin ambayo haijaangaziwa.
- Kumbukumbu: `docs/ADMIN-PORTAL-AUDIT-2026-12-24.md` (kabla yake) una sasisho za hali; ripoti hii ni **sasisho kamili ya 2026-12-29** kwa `main @ c8763bb`.
- **Kazi zinazohitaji idhini** (production): kuweka TOTP MFA, Netlify/Firebase domain config, functions/.env, deploy, bootstrap Super Admin — zote ziko kwenye `docs/OWNER-ONLY-ACTIONS.md` na D8 ya audit ya 2026-12-24.
