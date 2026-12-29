# SokoHai — Admin Central Super Admin: Implementation Roadmap

**Lengo:** Super Admin anasimamia kila sehemu ya mfumo kutoka sehemu moja, kwa mamlaka kamilifu, kwa audit kamili.
**Kanuni:** backend-inabidi-kwanza (firestore rules + callables), kisha frontend. Hakuna production writes bila idhini.

---

## Faze 0 — Uthibitishaji wa sasa (imekamilika)

- [x] Audit kamili ya admin (code + rules + tests).
- [x] Emulator tests (101 passed).
- [x] HTML preview (13 sections).
- [x] Role/permission matrix.

---

## Faze 1 — Kuunganisha vitendo vyote kwenye Portal moja (frontend tu, backend ipo)

**Kazi (kwa idhini):**

1. **Ongeza sehemu kwenye `portal.js` `SECTIONS`** kwa:
   - `promotions` → `cc: 'listings'` tayari ina `skhLaunch.adminSectionHtml()`; toa sehemu yake (kwa sasa inafichwa ndani ya 'listings').
   - `subscriptions` → bado haipo; ongeza `records` ya `users` (isSubscribed) + mwonekano wa plan.
   - `coupons` → baada ya Faze 2.
   - `featureflags` → `settings` tayari ina; ongeza sehemu ya `system/launch`.
   - `delivery` → `records` ya `ride_requests`/`shipments`.
   - `analytics` → sehemu moja inayokusanya search/SEO/money/stats.
2. **Sogeza Admin Control Center tabs** kwa muonekano sawa (tayari ina 17 tabs; portal inarekebisha `cc:`).
3. **Role switcher** kwenye portal (inaonyeshwa kwenye preview) — kuthibitisha ufikiaji kwa `adminWhoAmI.permissions`.
4. **Fungua `module_unavailable` placeholders** (`finance`, `escrow`, `notifications`, `roles`, `settings`) kwa mwonekano halisi (baadhi tayari ziko).

**Mlonjo (Definition of Done):** Super Admin anaona kila sehemu kwenye portal; scoped roles zinaona zile tu zinazoruhusiwa. Hakuna kipengele kimoja kinachoendelea kufanyika nje ya portal.

---

## Faze 2 — Coupons & discounts (backend mpya)

**Kazi:**
1. **Database:** collection `coupons` + `coupon_redemptions` (rules: server-only writes; read kwa admin na mmiliki).
2. **Schema ya coupon:** `code`, `type` (percent/fixed), `value`, `minOrderTSh`, `maxUses`, `used`, `startsAt`, `expiresAt`, `active`, `createdBy`, `createdAt`, `appliesTo` (products/services/orders/categories), `stackable`.
3. **Callables:**
   - `adminCouponCreate` (superAdmin au financeAdmin, `finance.manage`, reason).
   - `adminCouponUpdate` (activate/deactivate, reason).
   - `adminCouponDelete`.
   - `applyCoupon` (user-facing; server-inacompute discount kwenye checkout/escrow; idempotent; ledger).
   - `adminCouponList`.
4. **Rules:** `coupons` read: admin au seller; write: false (server). `coupon_redemptions`: server-only.
5. **Audit:** `COUPON_CREATED/UPDATED/DELETED/REDEEMED`.
6. **Frontend:** sehemu ya coupons kwenye portal (CRUD + list + stats) + UI ya kuandika code kwenye checkout (existing frontend ina sehemu ya promo? angalia `js/app/19-cart-checkout-canonical.js`).
7. **Tests:** emulator (create/list/apply/expired/invalid/reuse), rules tests (browser write denied).

**Mlonjo:** Super Admin anaweza kuunda coupon, kuifanya active/inactive, kuona matumizi, na user anaweza kuitumia kwenye checkout; kila kitendo kina audit.

---

## Faze 3 — Subscription plans admin (backend mpya)

**Kazi:**
1. **Database:** collection `subscription_plans` (server/superAdmin-only write) + `users` fields zilizopo.
2. **Callables:** `adminSubscriptionPlanCreate/Update/Deactivate/List` (superAdmin, reason), `adminSubscriberList` (admin, `finance.read`).
3. **Badili `entitlementGrant`** iwe ya kusoma bei kutoka `subscription_plans` badala ya `SUBSCRIPTION_PRICES` (weka fallback ya zamani).
4. **Frontend:** sehemu ya subscriptions kwenye portal (plan CRUD, bei, muda, wanachama, expiring).
5. **Audit:** `PLAN_*`.
6. **Tests:** emulator + rules.

**Mlonjo:** Admin anasimamia plan/bei kutoka portal; payment gate inafuata plan.

---

## Faze 4 — Feature flags & module toggles kwenye portal

**Kazi:**
1. **Callable:** `adminLaunchFlagsUpdate` (superAdmin + MFA + reason) — inathibitisha keys (`auction`, `priceDrop`, `groupBuy`, `wallet`, `escrow`, `checkout`, `delivery`, `paidEntitlements`, `promotionsManual`) na huandika `system/launch` na `lastChangedBy`.
2. **Rules:** `system/{doc}` tayari ina `isSuperAdmin()` kwa `launch` — sawia. Ongeza `launchUpdateOk()` kwa `lastChangedAt` stamping (kwa sasa `launch` inaweza kuandikwa na superAdmin bila stamping; ongeza stamping + audit).
3. **Callable:** `adminModuleUpdate` kwa `system/config.modules` (superAdmin).
4. **Frontend:** sehemu ya "Feature flags" kwenye settings (toggles + descriptions) + "Moduli".
5. **Audit:** `LAUNCH_FLAG_CHANGED`, `MODULE_CHANGED`.
6. **Tests.**

**Mlonjo:** Super Admin anageuza flag kutoka portal; server bado inathibitisha (`launch-gates.js`).

---

## Faze 5 — Payment methods on/off

**Kazi:**
1. **Database:** `system/payment_methods` (superAdmin write) au `system/config.paymentMethods`.
2. **Callable:** `adminPaymentMethodUpdate` (superAdmin, reason) + `adminPaymentMethodList`.
3. **Badili `promotion_requests` rules** iwe ya kusoma `paymentProvider` kutoka list ya active (badala ya array hardcoded).
4. **Frontend:** toggles kwenye sehemu ya Malipo.
5. **Audit:** `PAYMENT_METHOD_CHANGED`.
6. **Tests.**

---

## Faze 6 — Unified analytics & reports

**Kazi:**
1. **Callable:** `adminAnalyticsOverview` (admin) — inakusanya `platform_stats`, `search_logs` aggregates, `adDeliveryMetrics`, `finance_reconcile_reports`, `orders` counts.
2. **Callable:** `adminReportExport` (superAdmin, `audit.read`) — CSV/JSON kwa kipindi (inapokea `from`,`to`,`kind`).
3. **Frontend:** sehemu ya "Analytics" kwenye portal (charts + tables + export).
4. **Audit:** `REPORT_EXPORTED`.
5. **Tests.**

---

## Faze 7 — Delivery/logistics admin

**Kazi:**
1. **Callables:** `adminDeliveryList`, `adminDeliveryDetail`, `adminDeliveryAssign` (au angalia kama routing tayari ina admin hooks), `adminShipmentList`.
2. **Frontend:** sehemu ya "Delivery" kwenye portal (oshodi, assignment, hali).
3. **Audit.**

---

## Faze 8 — Kadhalika: admin edit/delete products/services

**Kazi:**
1. **Callable:** `adminListingUpdate` (superAdmin/marketplaceAdmin, reason) — bei, hali, meta (si owner).
2. **Callable:** `adminListingDelete` (superAdmin, reason) — soft delete (`permanentlyDeleted`) au hard delete kwa server.
3. **Frontend:** sehemu ya products → edit/delete.
4. **Audit.**

---

## Faze 9 — Usalama & usimamizi wa audit

**Kazi:**
1. **Hamisha browser-write audit** (`mod_*`, `promo_*`) kwa callable za server (`adminModerateListing` tayari ipo; `promo_*` inahitaji `adminPromotionActivate/Reject`).
2. **Ongeza TTL/retention** kwa `audit_events`/`admin_audit_log` (scheduler) — au weka maelewano ya kuhifadhi.
3. **Ongeza index** kwa `admin_audit_log` (action + createdAt) na `withdrawal_requests`.
4. **Ongeza `settings.manage` permission** kwa malumu ya mfumo.
5. **Ongeza `adminAuditQuery` kwenye rate limits** (au weka `audit.read` kwenye financial limits? la).
6. **Thibitisha App Check** (`APP_CHECK_ENFORCE=true` kwenye functions/.env) baada ya rollout.

---

## Faze 10 — Production readiness (idhini ya mweniliki)

1. TOTP MFA kwenye Firebase console.
2. `admin.sokohai.com` domain + DNS + Firebase Auth authorized domain.
3. `functions/.env` (`SUPER_ADMIN_EMAILS`, `ADMIN_EMAILS`, `PESAPAL_*`, `CLOUDINARY_*`, `SKH_PUSH_ENABLED`, `APP_CHECK_ENFORCE`).
4. Deploy functions + rules kutoka SHA inayokubalika.
5. Bootstrap Super Admin (`tools/provision-super-admin.mjs`).
6. Sign in + enroll MFA + verify portal.
7. Ondoa email ya Super Admin kutoka `SUPER_ADMIN_EMAILS` (ama weka mfuatilio salama).

---

## Uthibitisho kwa kila faze

- Tests za emulator kwa kila callable mpya (saw: `test_admin_*_emulator.mjs`).
- Rules tests (kama `tools/e2e-emulator/push-rules.cjs` na `tools/test_*_contract.mjs`).
- Audit entries kwenye `admin_audit_log` kwa kila kitendo.
- Preview iupdate kwa sehemu mpya.

---

## Msingi wa kuthibitisha (Verification Matrix)

| Lengo | Njia | Hali |
|---|---|---|
| Admin ana mamlaka yote kutoka sehemu moja | Portal sections + role matrix | 🟡 → Faze 1 |
| Coupons | callable + rules + UI | ❌ → Faze 2 |
| Subscription plans | callable + rules + UI | ❌ → Faze 3 |
| Feature flags UI | callable + UI | ❌ → Faze 4 |
| Payment methods UI | callable + UI | 🟡 → Faze 5 |
| Unified analytics | callable + UI | 🟡 → Faze 6 |
| Delivery admin | callable + UI | ❌ → Faze 7 |
| Admin edit/delete products | callable + UI | ❌ → Faze 8 |
| Audit kwa server pekee | callable migration | 🟡 → Faze 9 |
| Production readiness | owner actions | ⛔ → Faze 10 |
