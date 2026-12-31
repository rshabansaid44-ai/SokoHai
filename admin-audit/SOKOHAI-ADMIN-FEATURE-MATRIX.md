# SokoHai — Admin Feature Matrix

**Repo:** `rshabansaid44-ai/SokoHai` · **Branch:** `main` · **Commit:** `c8763bb` (2026-12-28)
**Audit date:** 2026-12-29 · **Method:** static code read + emulator/unit tests (no production access)

Legend: ✅ **Kipo na kinavofanya kazi** · 🟡 **Kipo sehemu / kimekamilika kwa sehemu** · 🔵 **Mockup/UI pekee au haijakamilika** · ❌ **Hakipo**

> Ufumbuzi: "Kinafanya kazi kweli" = kuna backend halisi (Cloud Function / Firestore rule) na sio UI pekee.
> Kila kipengele kimechanganywa na ushahidi wa faili halisi.

---

## 1. Admin login, authentication & roles

| Kipengele | Hali | Frontend | Backend / Rules | Ushahidi |
|---|---|---|---|---|
| Admin portal tofauti (`/admin/`) | ✅ | `admin/index.html`, `js/admin/portal.js`, `css/admin-portal.css` | — | Portal ya pekee, `noindex`, hakuna usajili |
| Login email/password + Google | ✅ | `portal.js` (`wire()`, `signInWithEmailAndPassword`, `signInWithPopup`) | Auth emulator test | ✅ |
| Session persistence + expiry (8h / 20m idle) | ✅ (client) | `portal.js` `startAdminSession`, `sessionIsExpired`, `ADMIN_SESSION_*` | — | Client-side; server refresh token inabaki hadi revoke |
| TOTP MFA enrollment + sign-in | ✅ (code) / 🟡 env | `portal.js` `requireMfaEnrollment`, `showMfaCard`, `TotpMultiFactorGenerator` | `requireMfa` server (`firebase.sign_in_second_factor`) | Emulator ya Auth hairuhusu `mfaEnrollment:start` (400 MISSING_ID_TOKEN) — BLOCKED kwenye sandbox hii |
| Role kutoka kwa server (`adminWhoAmI`) | ✅ | `portal.js` `claims()` | `functions/admin-authority.js` `adminWhoAmI` + `authz.js` | ✅ emulator tests |
| Self-activation ya claims | ✅ | `portal.js` `offerActivation`, `activate` | `adminActivateMyClaims` (audited) | ✅ 7 tests |
| Roles: superAdmin/admin/financeAdmin/marketplaceAdmin/customerSupportAdmin/moderationAdmin/securityAdmin | ✅ | `portal.js` `setRoleLabel`, `SECTIONS` | `authz.js` `ADMIN_ROLE_PERMISSIONS`; `firestore.rules` `isScopedAdmin` | ✅ `test_admin_role_permissions.mjs` 0 failures |
| Roles console (Roles & permissions) | ✅ | `js/app/98-admin-control-center.js` `VIEWS.roles` | `adminUserRole`, `adminSetRole` | ✅ 24 UI tests |
| Super Admin bootstrap script | ✅ | `tools/provision-super-admin.mjs` | Admin SDK | ✅ 12 logic + 6 emulator tests |
| Denial + sign-out kwa non-admin | ✅ | `portal.js` `deny()`, `onUser()` | `adminWhoAmI` | ✅ portal browser test (5 PASS) |

---

## 2. User management

| Kipengele | Hali | Ushahidi |
|---|---|---|
| List/search users | ✅ | `98-admin-control-center.js` `VIEWS.accounts` + `skhAdminCCFindUser` (Firestore `users`) |
| Suspend / restore account | ✅ | `adminSetAccountStatus` — disables Auth + revokes refresh tokens, `users.accountStatus/isSuspended`, audit |
| Self-suspend denied | ✅ | `admin-authority.js` `ACCOUNT_SELF_STATUS_CHANGE_DENIED` |
| Super Admin pekee anasimamisha admin | ✅ | `admin-authority.js` `ADMIN_ACCOUNT_STATUS_CHANGE_DENIED` |
| Roles grant/remove | ✅ | `adminSetRole` (superAdmin + MFA), `mergeClaims`, revoke refresh tokens, audit + `security_events` |
| Verified email requirement | ✅ | `adminSetRole` `ROLE_UNVERIFIED_ACCOUNT_DENIED` |
| Agents (approve/reject/status/reverify) | ✅ | `adminApproveAgent`, `adminRejectAgent`, `adminSetAgentStatus`; `VIEWS.agents` |
| Verification (seller/driver/transport/logistics/service) | ✅ | `adminSetVerification`; `VIEWS.verify` |
| Identity verification (NIDA/pasipoti/leseni) | ✅ | `functions/verification.js` `adminVerificationQueue/DocUrls/Decide` |
| Trust badges (4 distinct, evidence required) | ✅ | `adminSetTrustBadge`; `trust_badges` + `trust` projection; `VIEWS.trust` |
| User cards backfill | ✅ | `adminBackfillUserCards` (superAdmin) |
| User profiles (read) | ✅ | Portal `users` records (`userCards`) |

---

## 3. Products, services, listings

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Products read | ✅ | Portal `products` records; control center |
| Services read | ✅ | Portal `services` records |
| Hide / restore listing | ✅ | `adminModerateListing` (server) + `skhLaunch.moderateProduct` browser fallback (audited) |
| Reports queue (listing_reports) | ✅ | `129-launch-scope.js` `adminSectionHtml`; `listing_reports` rules; portal `reports` records |
| Products management (edit/delete) | 🟡 | Hakuna admin API ya kuhariri/kufuta bidhaa. Admin anaweza tu kuficha/rudisha. Kuongeza/kuhariri ni kwa mmiliki. |
| Categories / taxonomy | 🔵 | Taxonomy static (`shared/canonical-taxonomy-*`, `taxonomy-draft/`). Hakuna admin management UI/API. |
| Transport/drivers list | ✅ | Portal `drivers` records; `drivers` rules |
| Live commerce records | ✅ | Portal `live` records (`live_sessions`) |
| Auctions admin | ✅ | `functions/auction-admin.js` `adminAuctionsList/Detail/Action` + `auctionCancel`; `VIEWS.auctions` |
| Group Buy admin | ✅ | `adminGroupBuyList`, `adminSetGroupBuyPolicy`, `groupBuyCancel`, `groupBuySettleNow`; `VIEWS.groupbuy` |

---

## 4. Posts, comments, reviews moderation

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Comments hide/unhide/delete | ✅ | `commentsModerate` (`functions/comments-reviews.js`); UI `js/app/36-seller-chat-comments.js` `skhAdminModerateComment` |
| Reviews moderation | 🟡 | `reviewsPublish` + `commentsModerate` covers comments; hakuna UI ya reviews admin kwenye portal |
| Stories remove | ✅ | `storyRemove` (author or admin, audit `STORY_REMOVED`); UI `121-stories-ui.js` |
| Live chat moderation | ✅ | `liveModerate`, `adminLiveRemove` (`functions/live-commerce.js`); UI `120-live-commerce-ui.js` |
| Ads/creative moderation | ✅ | `creativeModerationQueue`, `creativeModerate`; UI `101-marketplace-ads-studio.js` (admin only) |
| Chat reports | 🟡 | `chatReports` collection + rules; portal `chatreports` records (read-only). Hakuna callable ya kusimamia chat reports. |
| Posts (feed) moderation | 🟡 | Hakuna "posts" collection. Maudhui yanaripotiwa kupitia `listing_reports`/`chatReports`/`story_reports`/`live_reports`; portal `reports` records. |

---

## 5. Orders, transactions, pricing, fees

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Orders read | ✅ | Portal `orders` records; `VIEWS.prices` |
| Price review (orders on hold) | ✅ | `adminApproveOrderPrice`; `VIEWS.prices` |
| Platform commission | ✅ | 5% (`functions/index.js:1286,1601`); `paymentGate('commission')` |
| Fee switches per feature | ✅ | `system/config.fees.*` + `toggleSys()` (`09-feed-announcements.js`, `16-pos-admin-jobs.js`); server `paymentGate()` |
| Pricing management UI | 🟡 | `16-pos-admin-jobs.js` fee toggles (marketplace admin dashboard). Portal hauna sehemu ya "pricing/fees" — kuna `prices` (price review) tu. |
| Order transactions | ✅ | `orders`, `sokopay_core_transactions`, `escrow_holds`, `wallet_ledger`, `adminRevenue` |
| Delivery code issue | ✅ | `orderDeliveryCodeIssue`, `deliveryGenerateToken` |
| Confirm delivery | ✅ | `orderConfirmDelivery`, `deliveryComplete` |
| Approve order price | ✅ | `adminApproveOrderPrice` |

---

## 6. Promotions, advertisements, offers, coupons

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Paid promotions (manual payment) | ✅ | `promotion_requests`, `promotion_payment_refs`, `system/promotion_packages`; `skhLaunch.openPromotionSheet/activatePromotion/rejectPromotion`; rules `promoBoostOk` |
| Boost (paid) | ✅ | `entitlementGrant` kind `boost`; `boostPrice` (`pricing-core.js`) |
| Ads platform / creative studio | ✅ | `functions/creative.js`, `functions/ads-delivery.js`, `101-marketplace-ads-studio.js`, `95-creative-studio.js` |
| Ads moderation | ✅ | `creativeModerationQueue/Moderate` |
| Ads delivery/metrics | ✅ | `adsRequestDelivery`, `adsTrackDeliveryEvent`, `adDeliveryState/Leases/Metrics/Events` |
| Offers (negotiation) | ✅ | `offers` collection + `negotiationEngine` (`negotiationSendOffer/Action`) |
| Admin offers management | ❌ | Hakuna admin UI/API ya kuunda/kusimamia "offers" kwa wateja |
| Coupons / discount codes | ❌ | **Hakipo.** Hakuna `coupons` collection, rules, au callable. (Coection: `grep coupon` → taxonomy files tu, si mfumo.) |
| Advertiser billing | 🔵 | `assets/ADVERTISER-BILLING-COMING-SOON-REPORT-2026-09-22.md`; test `test_advertiser_billing_coming_soon_contract` — "coming soon" |

---

## 7. Subscriptions & subscription plans

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Subscription entitlement (seller) | ✅ | `entitlementGrant` kind `subscription`; `users.isSubscribed/subscriptionType/subscriptionValidUntil` |
| Subscription payment (PesaPal) | ✅ | `paySubscription` UI + `consumePesaPal`; `SUBSCRIPTION_PRICES` |
| Subscription fee switch | ✅ | `fees.subscription` + `paymentGate('subscription')` |
| Seller lifecycle (temporary ↔ permanent) | ✅ | `sellerLifecycleChange` + `business-context-core.planSellerLifecycleChange` |
| Subscription plans admin management | ❌ | Bei zimekodheshwa kwenye `functions/pricing-core.js`; hakuna API/UI ya kusimamia plan/bei |
| Subscriptions dashboard | ❌ | Hakuna sehemu ya subscriptions kwenye portal |
| Subscription list/read | ❌ | Hakuna callable ya kusoma orodha ya wanachama wa subscription |

---

## 8. SokoPay, wallets, commissions, revenue

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Wallet adjust (admin) | ✅ | `walletAdjust` (admin + MFA, self-credit denied, per-tx cap, atomic ledger) |
| Withdrawals (admin) | ✅ | `withdrawalRequest` / `withdrawalResolve` (admin, optional dual approval) |
| Escrow release | ✅ | `escrowRelease` (buyer or admin; admin override reason ≥10 + audit) |
| SokoPay links | ✅ | `sokopayReleaseLink`, `sokopayLinkWalletPay`, `sokopay_tokens` |
| PesaPal checkout | ✅ | `pesapalCheckout`, `pesapalTransactionStatus`, `pesapalIpn`, `pesapalRegisterIpn`, `pesapalReconcileSweep` |
| Finance console | ✅ | Portal `financeConsole()` (counts, wallet adjust, recent tx) |
| Commissions/revenue | ✅ (read) | `adminRevenue` (admin read, write false), `wallet_ledger`, `escrow_holds` |
| Finance reconcile | ✅ | `finance-reconcile.js` `financeReconcileDaily` (scheduled, read-only) |
| Money watch | ✅ | `adminMoneyWatch` (`pilot-ops.js`) |
| Refunds | ✅ | `refundOrder` (escrow), `refunds` collection (server-only write) |
| Disputes | ✅ | `disputeOpen`, `adminResolveDispute`; `VIEWS.disputes` |
| Payment reviews | ✅ | `adminPaymentReviewResolve` |
| Payment methods enable/disable | 🟡 | Njia za malipo zinatumika kwenye promotion workflow (`mpesa/tigopesa/airtelmoney/halopesa/bank/pesapal_manual`). Hakuna admin API ya kuwasha/kuzima kila njia ya malipo. |

---

## 9. Delivery & logistics

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Delivery accept/offer/custody/transit/complete | ✅ | `deliveryAccept`, `deliveryOfferAccept`, `deliveryConfirmCustody`, `deliveryStartTransit`, `deliveryPassengerBoard`, `deliveryComplete` |
| Route booking / matching | ✅ | `routing.js`, `transport-matching.js` |
| Delivery tokens | ✅ | `deliveryGenerateToken`, `deliveryTokenVerify`, `deliveryRevokeTokens` |
| Disputes (delivery) | ✅ | `deliveryDispute` |
| Ride requests | ✅ | `ride_requests`, `delivery_events`, `custody_attempts` |
| Drivers / transport profiles / logistics companies | ✅ | Collections + rules; portal `drivers` records |
| Admin delivery management UI | ❌ | Hakuna sehemu ya admin ya kusimamia delivery/logistics. |
| Location directory admin | ✅ | `locationAdminUpsert`, `locationSuggestionResolve` |

---

## 10. Notifications

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Notifications read | ✅ | Portal `notificationsConsole` (`notifications` collection, admin read) |
| Send notification (admin) | ✅ | Portal `notificationsConsole` — `addDoc` with `type:'admin'`, `fromUid` (rules reserve `admin_` ids) |
| Push (FCM) | ✅ | `functions/push.js` (sendEachForMulticast, triggers) |
| Push tokens | ✅ | `push_tokens` (server-only), `pushRegisterToken/UnregisterToken` |
| Notification prefs | ✅ | `push_prefs`, `notificationPreferences`, `pushSetPrefs` |
| Announcements (Home ads) | ✅ | `announcements` + `announcementsAudit` trigger |

---

## 11. Analytics & reports

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Platform stats | ✅ | `platformStatsRefresh`, `platformStatsHourly` → `platform_stats/current` |
| Search analytics | ✅ | `search_logs` + `131-search-insights.js` (top/zero-result/conversion) |
| SEO backlinks | ✅ | `seo_backlinks` + admin import |
| Money watch | ✅ | `adminMoneyWatch` |
| Finance reconcile | ✅ | `finance_reconcile_reports/{date}` |
| Ads metrics | ✅ | `adDeliveryMetrics`, `creativeEvents` |
| Unified business analytics dashboard | ❌ | Hakuna. Data inatupwa kwa sehemu tofauti; hakuna "analytics" moja kwa moja. |
| Custom report builder / export | ❌ | Hakuna |

---

## 12. Global settings & feature flags

| Kipengele | Hali | Ushahidi |
|---|---|---|
| system/config (payment safeguards) | ✅ | Portal `settingsConsole` (dual approval, pilot limits) + `systemConfigAudit` trigger |
| Escrow policy | ✅ | `adminSetEscrowPolicy`; `VIEWS.policy` |
| Group Buy policy | ✅ | `adminSetGroupBuyPolicy` |
| Feature flags (`system/launch`) | ✅ (server/rules) / 🟡 UI | `launch-gates.js` + `firestore.rules` `launchOff/launchOn`; UI ya admin **haijaletwa** |
| Module switches (`system/config.modules`) | ✅ | `toggleSys()`; `16-pos-admin-jobs.js` |
| Feature flags UI | ❌ | Hakuna sehemu ya admin ya kugeuza `system/launch` kwenye portal |
| Promotion packages admin | 🟡 | `system/promotion_packages` (superAdmin rules); hakuna UI/callable ya kusimamia pakiti |

---

## 13. Security & audit

| Kipengele | Hali | Ushahidi |
|---|---|---|
| `admin_audit_log` append-only | ✅ | `firestore.rules:940`; `writeAudit()`; `allow update,delete: if false` |
| `security_events` | ✅ | `firestore.rules:966`; `securityEvent()` |
| Unified `audit_events` | ✅ | `functions/audit-trail.js` (every callable outcome/denial + triggers) |
| Audit log UI | ✅ | `VIEWS.audit` (`adminAuditQuery`) |
| Security events UI | ✅ | Portal `security` records |
| Server-side rate limits | ✅ | `functions/audit-trail.js` `LIMITS` |
| Firestore rules claim-based | ✅ | `isAdmin()`, `isSuperAdmin()`, `isScopedAdmin()`; D-05 (email si mamlaka) |
| MFA enforcement server | ✅ | `requireMfa()` |
| App Check | 🟡 | `APP_CHECK_ENFORCE` env; default off |
| Setup checklist | ✅ | `adminSetupStatus` (booleans only) |
| Client error report | ✅ | `clientErrorReport`, `client_errors` (portal `errors`) |

---

## 14. Firebase / backend / database

| Kipengele | Hali | Ushahidi |
|---|---|---|
| Cloud Functions (server-authoritative) | ✅ | `functions/index.js` (~149 exports), `functions/*.js` |
| Firestore security rules | ✅ | `firestore.rules` (177 KB, 2814 lines) |
| Indexes | ✅ | `firestore.indexes.json` |
| Auth emulator + local server | ✅ | `functions/local-server.js`, `firebase.json` |
| Hosting (Netlify) | ✅ | `netlify.toml` (admin.sokohai.com → /admin/) |
| Hosting (Firebase) | ✅ | `firebase.json` hosting `dist`, `firebase.auth.json` |
| Android app (WebView) | ✅ | `native-app/src/main/assets/web/admin/` (portal.js), `js/admin` |
| Functions runtime | ✅ | `firebase.json` `nodejs22`, region `europe-west1` |
| Production project | ✅ | `.firebaserc` → `sokonet-3b847` |
| Secrets in repo | ✅ | `functions/.env` gitignored; `functions/env.template.txt` |
| Deploy / push | ⛔ | **Hakuna kufanywa** (kwa idhini) |

---

## 15. Mamlaka ya Admin — muhtasari

| Area | Mamlaka ya sasa | Inahitajika |
|---|---|---|
| Posts hide/restore | ✅ server | — |
| Users suspend/restore | ✅ server | — |
| Products/services hide/restore | ✅ server | ✅ Edit/delete (kwa admin) |
| Pricing (fees/commission) | ✅ server (`system/config.fees`) | ✅ Portal section |
| Promotions | ✅ manual verify | ✅ Admin-created promotions |
| Coupons/discounts | ❌ | ✅ Mfumo mzima |
| Subscriptions | ❌ (seller self-serve) | ✅ Plan/bei admin |
| Payment methods on/off | 🟡 partial | ✅ Admin toggle |
| SokoPay | ✅ (release/refund) | — |
| Financial settings | ✅ server | — |
| Refunds/disputes | ✅ server | — |
| Module on/off | ✅ server | ✅ Portal UI |
| Marketplace (kila kitu) | 🟡 | ✅ Central super admin |
| Reports/analytics | ✅ read | ✅ Unified dashboard |
| Integrations/settings | ✅ server/rules | ✅ Portal UI |
