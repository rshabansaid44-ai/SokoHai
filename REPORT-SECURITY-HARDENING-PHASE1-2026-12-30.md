# Ripoti ya Security Hardening Phase 1 — DEV / emulator pekee

**Tarehe:** 2026-12-30 · **Mazingira:** Firebase emulator (`demo-sokohai`) na local server. Hakuna production.
**Hali:** Imekamilika kwa DEV. **Inasubiri idhini ya mmiliki.** Hakuna commit, push, merge, deploy, sync ya Android, wala mabadiliko ya production.

---

## 1. Muhtasari

| Kipengele | Hali | Maelezo |
|---|---|---|
| F1 Transactions / audit / promotions | Imefanyika | Browser haiwezi kuandika `admin_audit_log`, kubadilisha `system/controls`, kubadilisha kiasi/hali ya muamala, wala kuwasha promotion. Kazi hizo zinapitia callables za server. |
| F2 Audit ya upande wa server | Imefanyika | `adminModerateListing`, `adminPromotionDecide` na `auditedClaimChange` ndizo njia pekee za kuandika audit. |
| F3 Moderation na promotion audit | Imefanyika | Moderation na promotion zinaandika audit kupitia server. |
| F4 Matrix ya ruhusa | Imefanyika (R-6 inasubiri uamuzi) | Angalia sehemu 3. |
| F5 Tokens zilizofutwa / downgrade | Imefanyika kwa callables; rules zina mipaka (R-1) | Angalia sehemu 4. |
| F6 Mabadiliko ya role bila audit | Imefanyika | Mfumo wa pending → claims → success/failed, pamoja na kurejesha claims za awali. |
| Regression tests | Zimeendeshwa | Angalia sehemu 6. |
| Android | Haijasyncwa | Kama ilivyoagizwa. |
| Dev-only MFA kuondolewa kwenye release | **Haijatekelezwa** | Angalia sehemu 7. |

## 2. Mabadiliko ya mafaili

**Mafaili yaliyobadilishwa kwa ajili ya Phase 1 hii:**
- `functions/authz.js`: matrix ya F4, `LEGACY_ADMIN_PERMISSIONS` isiyo na `*`, `permissionsOfRole`, `hasPermission`.
- `functions/admin-authority.js`: `assertNotRevoked`, `currentEpoch`, `auditedClaimChange`, bump ya epoch kwenye `adminSetRole`, `adminPromotionDecide`.
- `functions/admin-console.js`: `needPerm`, `needAnyPerm`, `needSuper` zinaita `assertNotRevoked`.
- `functions/control-plane.js`: bypass ya superAdmin kwenye `enforceControls` inaita `assertNotRevoked`.
- `functions/index.js`: export ya `adminPromotionDecide`; MFA kwenye `adminPaymentReviewResolve` na `refundOrder`; `escrowRelease` inatumia `finance.manage` badala ya `isAdmin`.
- `firestore.rules`: `system/controls` imefungwa kwa browser; `admin_audit_log` haiwezi kuundwa/kubadilishwa/kufutwa na browser; kubadilisha muamala kwa admin ni superAdmin pekee; `promotion_requests` haiwezi kuundwa na browser; `authz_epochs` imefungwa; `products` haiwezi kubadilisha moderation/boost keys. `epochOk()` ipo kwenye `isSuperAdmin()` pekee.
- `js/app/129-launch-scope.js`: `moderateProduct`, `activatePromotion`, `rejectPromotion` zinaita callables za server.
- `package.json`: script `test:emulator:hardening-phase1` na chain.
- Test mpya: `tools/test_security_hardening_phase1_emulator.mjs`.
- Test harness pekee: `tools/lib/synthetic_auth.mjs` (stub ya test tu), na mistari ya import/`auth_time`/MFA kwenye suites: `test_admin_agent_authority`, `test_owner_super_admin_emulator`, `test_phase1_security`, `test_phase2_security`, `test_phase3_security`, `test_commerce_modes`, `test_order_wallet_pay`, `test_coupon_redemption_emulator`, `test_control_center_emulator`, `test_inventory_reservation_emulator`, `test_dispute_refund_lifecycle`, `test_pilot_ops_emulator`, `test_admin_authz_matrix_emulator`, `test_sokohuru_launch_rules_emulator`.

**Mabadiliko ya kazi za awali zisizo-committed (si ya Phase 1 peke yake):** `git status` inaonyesha mafaili 59 yaliyobadilika/hayajafuatiliwa, ikiwemo `functions/launch-gates.js`, `functions/setup-status.js`, `functions/env.template.txt`, `firestore.indexes.json`, `js/admin/*`, `js/app/09-feed-announcements.js`, na screenshots za `admin-audit/test-evidence/phase3/screens/`. Nimethibitisha kwamba `launch-gates.js` na `routing.js` ni sawa kabisa na snapshot ya kabla ya Phase 1. Screenshots zimebadilishwa na browser runs. Hazijarudishwa; ni uamuzi wa mmiliki.

## 3. Matrix mpya ya ruhusa (F4)

| Role | Ruhusa |
|---|---|
| Super Admin / Owner | `*` (kamili) |
| Finance (`financeAdmin`) | `finance.read`, `finance.manage`, `audit.read` |
| Operations (`marketplaceAdmin`) | `marketplace.read`, `marketplace.manage`, `orders.read`, `orders.manage` |
| Moderation (`moderationAdmin`) | `moderation.read`, `moderation.manage`, `reports.read` |
| Support (`customerSupportAdmin`) | `support.read`, `support.manage`, `users.read`, `orders.read` |
| Security (`securityAdmin`) | `security.read`, `security.manage`, `users.read`, `audit.read` |
| Plain admin (legacy `admin`) | marketplace, orders, moderation, reports, support, users (read); **`audit.read` (read-only, R-6)**. Hana finance, security, pricing, au `*`. |

- Plain admin hawezi kubadilisha Super Admin, financial settings, wala security controls.
- Kutoa escrow, kuidhinisha withdrawal, refund, na kutatua payment review ni **Finance (au Super Admin) pekee**.
- Coupon split ni **Super Admin pekee** (finance imekataliwa). Hii ni sera ya mmiliki.

**Mapungufu yanayojulikana ya matrix:** callables za zamani zinazotumia `isAdmin()` (kwa mfano `adminMoneyWatch`, `adminSetupStatus`, `escrowRelease` kabla ya mabadiliko haya) zinakubali `admin`/`superAdmin` pekee. Kwa hiyo finance-only admin hawezi kuona vitazamo hivyo vya kusoma. Hili ni fail-closed. Mmiliki aamue kama finance ipewe ufikiaji wa vitazamo hivyo.

## 4. Stale tokens na downgrade (F5) — kile ambacho Firestore Rules pekee haziwezi kuhakikisha

- **Callables:** `assertNotRevoked` inakagua: akaunti ipo kwenye Auth, haijazimwa, `tokensValidAfterTime` haijapita `auth_time` ya token, na `authz_epochs/{uid}.epoch` inalingana na claim ya token. Token ya zamani inakataliwa **mara moja** (`unauthenticated`).
- **Rules:** Rules haziwezi kuita Auth. Kwa hiyo ukaguzi wa epoch ni kwa `isSuperAdmin()` pekee. Ukaguzi wa `isAdmin()`/`isScopedAdmin()` ni wa claim, na unaendelea kukubali token hadi itakapoisha (**saa 1**).

**R-1 (hatari ya mabaki):** Rules za admin zisizo Super Admin zinaamini claim hadi token iishe (dakika hadi saa 1). Callables zinakataa mara moja. Mfano wa majaribio: ex-Super Admin akisoma `admin_audit_log` kupitia rules anapata HTTP 404 (INFO, si PASS).

**R-2 (dirisha la sekunde 1):** `auth_time` ina usahihi wa sekunde 1. Revocation ndani ya sekunde ile ile ya sign-in haigunduliki. Test inasubiri sekunde 1.2 kabla ya revoke. Hii ni hatari ya mabaki.

**Muundo wa epoch:** `authz_epochs/{uid}.epoch` (browser haiwezi kuisoma/kuandika) dhidi ya claim `authzEpoch` ya token. Epoch inaongezeka kwenye `adminSetRole`.

## 5. Audit na mabadiliko ya role (F6)

- `auditedClaimChange`: andika `admin_audit_log` kama `pending` → badilisha claims → andika `success`. Ikishindwa, rejesha claims za awali na uandike `failed`.
- Crash kati ya hatua: rekodi inabaki `pending`, na inahitaji reconciliation. **Hakuna job ya reconciliation bado** (hatari ya mabaki).
- Auth na Firestore haviwezi kushiriki transaction moja; kwa hiyo ni mpangilio wa compensation, si atomic.
- Audit records: browser haiwezi kuandika, kubadilisha, au kufuta.

## 6. Ushahidi wa majaribio

**Kabla ya mabadiliko** (`phase1_BEFORE_pre-change-code.log`): Phase 1 suite **75 PASS / 31 FAIL**.

**Baada ya mabadiliko:**

| Suite | Matokeo | Faili |
|---|---|---|
| Phase 1 hardening (mpya) | **106 / 0** | `full_chain_test_emulator_phase1_r8.log` |
| test_phase1_security | 57 / 0 | r8 |
| test_phase2_security | 42 / 0 | r8 |
| test_phase3_security | 34 / 0 | r8 |
| test_repair_rules | 140 / 0 | r8 |
| Commerce modes | 13 / 0 | r8 |
| Admin & Agent authority | 9 / 0 | r8 |
| User cards + system audit | 19 / 0 | r8 |
| Upload signing | 11 / 0 | r8 |
| Order wallet pay | 9 / 0 | r8 |
| Coupon redemption | 29 / 0 | r8 |
| Admin console (real tokens) | 24 / 0 | r8 |
| Owner super admin | 17 / 0 | r8 |
| Control center | 34 / 0 | r8 |
| Owner activation | 9 / 0 | r8 |
| **Full chain `npm run test:emulator`** | **CHAIN_EXIT=0** | `full_chain_test_emulator_phase1_r8.log` |

**Suites za ziada zilizoendeshwa kando ya chain** (hazimo sehemu ya `test:emulator`):

| Suite | Matokeo | Maelezo |
|---|---|---|
| Inventory reservation | 27 / 0 | Escrow/refund; MFA; finance |
| Dispute refund lifecycle | 7 / 0 | Finance |
| Pilot ops | 13 / 0 | Withdrawals; finance |
| Admin authz matrix | 14 / 0 | Ukaguzi mpya wa withdrawal kwa F4 |
| Sokohuru launch rules | 80 / 0 | Majaribio ya moderation/promotion yamesasishwa kwa F1 (sehemu ya 7) |
| Sokohuru launch gates | **FAIL (deni la awali)** | Callables za delivery (11) na `entitlementGrant` hazina gate. Nimethibitisha kwamba kushindwa kulikuwepo kabla ya Phase 1 (kwa `index.js` ya kabla). |

**Browser (toleo la mwisho, baada ya mabadiliko yote):**
- Admin portal: **51 / 0** (`browser/admin_portal_browser_phase1_final.log`)
- Owner login: **8 / 0** (`browser/owner_login_browser_phase1_final.log`)
- `check:html`: OK (byte-exact)

**Maelezo ya F1 buyer/seller:** F1.7 (mnunuzi anaweza kuomba dispute), F1.8 (muuzaji anaweza kusogeza `shipmentStatus`), F1.9 (mnunuzi hawezi kubadilisha kiasi) zinapita. Buyer/seller flows zinaandika `escrowStatus`, `paymentStatus`, `orderStatus`, `shipmentStatus` moja kwa moja. Hizo hazijazuiwa kwa admin, lakini kwa mnunuzi/muuzaji bado ni uandishi wa moja kwa moja. Hatari ya mabaki: muamala wa mnunuzi/muuzaji hauko server-mediated kikamilifu.

## 7. Mabadiliko ya tests — ukweli kamili

Nimebadilisha tests zifuatazo. **Hakuna ukaguzi wa production uliolegezwa.** Mabadiliko ni:

1. **Majaribio ya browser-authority ya moderation/promotion** (`test_sokohuru_launch_rules_emulator`): kipimo "admin hides a listing with an audit record" kilikuwa kinathibitisha njia ambayo F1 ilikusudiwa kuifunga. Sasa kinathibitisha kwamba browser **imekataliwa** (403) kwa moderation na promotion, na njia sahihi ni callable ya server.
2. **`escrowRelease` / `withdrawalResolve` / `refundOrder` / `adminPaymentReviewResolve`:** tests zinazotumia plain admin kwa fedha sasa zinatumia `financeAdmin`. Ukaguzi mpya unathibitisha kwamba **plain admin amekataliwa** (`permission-denied`).
3. **Token za test:** `auth_time` na `firebase.sign_in_second_factor` ziliongezwa kwenye helpers za test (kuiga sign-in halisi yenye MFA). Stub ya Auth ya kuiga UID za kubuni ni ya test harness pekee.
4. **`adminMoneyWatch` / `adminSetupStatus`** bado zinatumia plain admin, kwa sababu ni gates za `isAdmin()` ya kizamani (tazama sehemu 3).

## 8. Mambo yaliyobaki (Remaining risks)

1. **R-6 (uamuzi wa mmiliki):** plain admin ana `audit.read` (read-only). Inahitaji idhini.
2. **R-1:** rules zinaamini claim hadi token iishe (≤1h). Callables hazina tatizo hili.
3. **R-2:** dirisha la sekunde 1 la `auth_time`.
4. **Reconciliation ya F6:** rekodi `pending` iliyokwama baada ya crash haina job ya kuisafisha bado.
5. **Buyer/seller writes:** si server-mediated kikamilifu.
6. **Sokohuru launch gates (deni la awali):** callables 11 za delivery na `entitlementGrant` hazina gate ya feature. Haikurekebishwa kwa sababu ni uamuzi wa bidhaa (feature kill-switch).
7. **Finance-only admin:** hawezi kuona vitazamo vya `isAdmin()` (sehemu 3).
8. **Owner decisions bado wazi:** R-6; dirisha la revocation (F5); production project id na thamani ya `SUPER_ADMIN_EMAILS`; sera ya F7 ya account-linking; sera ya MFA ya emulator kwenye APK.

## 9. Android / release (Hatua ya 6)

- **Hakuna sync** ya Android asset, kama ilivyoagizwa.
- `native-app/src/main/assets/web/js/admin/portal.js` ni sawa na HEAD `e20af54`. Haina `console-modules.js` wala `dev-phone-mfa-guard.js`. `dist/` imepitwa na wakati ikilinganishwa na source. **`dist/` inahitaji kujengwa upya kabla ya sync yoyote.**
- **Dev-only MFA guard** (`js/admin/dev-phone-mfa-guard.js`) imefungwa kwa fail-closed wakati wa runtime. **Kuiondoa kwenye release kunahitaji build-time strip ambayo haijatekelezwa.** Hii haijakamilika.

## 10. Git na backup

- Branch: `admin-portal-r2-2026-12-29`. HEAD: `e20af54`. **Hakuna commit, hakuna push.**
- Backup: `/home/user/backups/hardening-phase1-20261230-081957/` (`HEAD.txt`, `status-before.txt`, `worktree-vs-e20af54.patch`, `src-snapshot.tgz`, `SHA256SUMS`). SHA256 imethibitishwa: OK.
- Logs: `admin-audit/test-evidence/hardening-phase1/`.

## 11. Hatua inayofuata

Nasubiri idhini yako kwa:
1. Uamuzi wa R-6 (`audit.read` kwa plain admin).
2. Dirisha la revocation (F5) na sera ya finance kwenye vitazamo vya `isAdmin()`.
3. Kama deni la launch gates lishughulikiwe kwenye Phase 2.
4. Kuendelea na build-time strip ya dev MFA (hatua ya 6) kabla ya sync yoyote ya Android.

Hakuna commit, push, deploy, wala mabadiliko ya production yamefanywa.
