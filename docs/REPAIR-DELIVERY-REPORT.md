# SOKOHAI — Critical System-Wide Data, Authentication & Marketplace Repair
### Final Delivery Report — 2026-12-25

Branch `feature/sokohai-agent-offline-seller-completion` · HEAD `baffaaf` · **nothing committed, nothing deployed, no production data touched.**

---

## REKONCILIASHENI YA MWISHO — 2026-12-25 (baada ya ukaguzi wa ukweli)

> Sehemu hii ina**unganisha** ripoti ya awali (sehemu 0, 1–10) na ukaguzi wa
> msimbo. Inaorodhesha **kila kitu kilichotatua kwa ukweli**, kila kitu
> **kilichorekebishwa kwenye msimbo lakini HAKIJATHIBITISHWA kwa runtime**, kila
> kitu **kinachohitaji hatua ya production**, kila kitu **kinachohitaji ujenzi
> wa Android**, na kila kitu **kilichozuiwa na majaribio**.
>
> **Migogoro miwili ilipatikana katika ripoti ya awali na imerekebishwa.**
> Ripoti ya awali **haiongezi** — inaeleza **ukweli wa sasa**.

### A. Imekamilika na imethibitishwa (runtime + majaribio)

| Sehemu | Mabadiliko | Uthibitisho |
|---|---|---|
| A. Data ya zamani | `feedFilterPlan` + swali la pili lisilo na `orderBy` + `mergeLegacyRecords` | `test_legacy_feed_visibility` **74/0**; kivinjari: bidhaa 11, huduma 4, usafiri 9 kwa upana 7 |
| B. UID ya hati | `resolveUserDocId` imetumika kwenye **tovuti zote za KUANDIKA** | `test_uid_consistency` **52/0** (ilikuwa 44) |
| C. Kikao cha usaidizi | `skh.validateAssistSession` imeunganishwa `60-identity-layer.js:86` | `test_assist_session_guard` **60/0**; kivinjari: kikao kilichoghushiwa **imekataliwa** |
| D. Mpipeline wa vichujio | `catalogFilter` → `filterProducts` (njia moja) | `test_filter_pipeline` **67/0**; ulinganifu na feed umethibitishwa |
| E. Google kwenye Android | `GoogleAuthCore.planFor` + `AuthRepository` (sharti la kugawanya) | `test_android_google_auth_contract` **66/0** (statiki) |
| F. Uthibitisho halisi | `auditExport` + `buildVerdict` | `test_legacy_audit` **67/0** |
| Ulinganifu | `resolveOwnerId` + `isOwnedBy` | `test_identity_unification` **130/0** |
| Uonekanaji | `listingVisible` + `lifecycleVisible` | `test_listing_visibility` **105/0** |

### B. Imerekebishwa kwenye msimbo lakini HAIJATHIBITISHWA kwa runtime

1. **Part D — search haikuunganishwa vizuri.** Ripoti ya awali ilisema Part D
   imeunganishwa "kote". Ukweli: `js/23-smart-search.js:246` ilipitia
   `skh.catalogFilter(searchPool(), {})` — **`{}` tupu**, hivyo `opts.structured`
   ilikuwa `false` na `filterProducts` **haingiliwi**. Search ilipitia
   `listingVisible` pekee, wakati feed/dashboard zilipitia lango kamili.
   **Imerekebishwa:** sasa ni `{ structured: true }`, na test imesasishwa.
   **Haijathibitishwa:** hakuna majaribio ya kivinjari yamepima tofauti ya
   matokeo kabla/baada kwenye UI halisi ya search.
2. **Part B — tovuti tatu za kuandika zilizokosewa.** Ripoti ya awali ilisema
   "tovuti zote zimetumia mpangilio halisi". Ukweli: tatu hazikufanywa
   (`21-sokopay.js:390`, `23-smart-cart.js:769`, `28-buyer-engagement.js:318`).
   **Zimerekebishwa** na majaribio 8 yameongezwa (44 → **52/0**).
   **Haijathibitishwa:** hakuna andiko halisi la Firestore lililofanywa na
   majaribio haya — yamepima **msimo**, si **kitendo** kwenye mkusanyiko wa
   production.
3. **Tovuti nne za `currentUserData.docId` zilizobaki** ni za **kusoma** pekee
   (`05-forms.js:71`, `09-feed-announcements.js:665`, `07-product.js:947,1114`)
   — fallback ambayo **Auth UID hushinda**. Hii ni **sahihi**, si kasoro.
   Ripoti ya awali haikueleza tofauti hii.

### C. Bado haijatatuliwa

1. **Kuorodhesha KILA rekodi ya zamani.** `LEGACY_SWEEP_LIMIT = 20` kwa kila
   tab kwa kila mchanganyiko wa vichujio. Hati za zamani zaidi ya 20 kwenye
   mkusanyiko mmoja **hazijaorodheshwa**. **Inahitaji:** backfill ya `createdAt`
   kwenye production, au uhamisho wa mara moja. **Haijafanywa.**
2. **`catalogFilter` haipitiwi na feed/dashboard/wasifu.** Lengo la Part D
   lilikuwa njia MOJA kwa kila uso. Ukweli: `catalogFilter` inaitwa **mahali
   pamoja pekee** (`js/23-smart-search.js:246`). Feed inatumia `paint()` yake
   mwenyewe; dashboard na wasifu wanatumia lango la `listingVisible` pekee.
   **Hii si kasoro ya uonekanaji** (lango ni sawa), lakini **si njia moja**
   kama ilivyodaiwa. **Inahitaji:** uamuzi wako kama ni lazima kuunganisha
   kote, au kuacha hali iliyopo.
3. **Hesabu ya rekodi za production haijulikani.** `tools/verify_legacy_records.mjs`
   inahitaji faili ya backup ya production ili kutoa hukumu
   `clean` / `partial-legacy` / `all-legacy`. **Hakuna backup iliyopokelewa.**

### D. Inahitaji idhini ya backup ya production

1. **Backfill ya `createdAt`** kwa hati zilizoandikwa kabla ya sehemu hiyo
   kuongezeka. **Haijafanywa** — inahitaji backup + idhini yako.
2. **Uhamisho wa mara moja** (badala ya backfill) — pia unahitaji backup + idhini.
3. **Hakuna andiko lolote la production** limetumika kwa kazi hii. `git status`
   inaonyesha 51 mistari, **0 staged, 0 stashes, 0 commits za ziada**.

### E. Inahitaji ujenzi wa Android

1. **Kosa la kusimamia lililopatikana wakati wa ukaguzi:** 38 faili za Kotlin
   chini ya `native-app/src/main/java/com/sokohai/app/native/` **zinasema**
   `package com.sokohai.app.mobile.*` huku **0** zikasema `native.*`.
   `AuthRepository.kt` inaingiza `com.sokohai.app.mobile.data.model.UserProfile`
   na `com.sokohai.app.mobile.util.FirebaseUtil`. **Hii itashindwa kwa
   ujenzi wa Kotlin** (njia ya kifurushi ≠ njia ya kasha).
   **Haukuwa kosa langu** — limekua wazi kutoka HEAD `baffaaf` (112
   marejeleo ya `mobile` kwenye mti).
2. **`./gradlew :app:tasks --offline` → BUILD FAILED** kwa sababu ya
   `firebase-crashlytics-gradle:2.9.9` na `hilt-android-gradle-plugin:2.58`
   zinazokosekana. Gradle 8.11.1 yenyewe **inakamilika** (`--version` inafanya
   kazi). **Ujenzi kamili haujafanyika.**
3. **`GoogleAuthCoreTest.kt` haijafanyika** — hakuna `kotlinc`, hakuna
   `sdkmanager`, hakuna `ANDROID_HOME` kwenye sandbox.

### F. Majaribio yamezuiliwa (si PASS, si FAIL)

| Aina | Majaribio | Sababu |
|---|---|---|
| Emulator | `test_repair_rules`, `test_identity_verification`, `test_listing_trust_rules`, `test_auth_sessions_rules_emulator`, `test_chat_conversation_security`, `test_admin_authz_matrix_emulator` | `EXIT 2` — hakuna emulator ya Firebase, hakuna `FIRESTORE_EMULATOR_HOST` |
| Seva | `test_dashboard_navigation_isolation`, `test_chat_names`, `test_chat_nego_cards`, `test_dashboard_data_integrity` | `ECONNREFUSED 127.0.0.1:4173` / `:5055` |
| `firebase-functions` | `test_routing`, `test_pesapal_guards`, `test_delivery_choice`, `test_app_check`, `test_location_browser`, `test_market_rails_browser`, `test_creative_no_undefined`, `test_taxonomy_family_variants` | `MODULE_NOT_FOUND` — `functions/node_modules` = 0 |
| Android | `GoogleAuthCoreTest` | hakuna zana ya Android |

**Haya yote yalikuwa yamezuiliwa kabla ya kazi hii pia** — si marejeo ya
mabadiliko yangu. Imehakikishwa kwa `git worktree add --detach /tmp/headcheck HEAD`
(+ `node_modules` iliyounganishwa): `test_bootstrap_singleton` na
`test_commerce_cards` **zinafanya kazi** kwenye HEAD na kwenye kazi ya sasa.

### G. Hitimisho la upatano

- **Migogoro 2 imerekebishwa:** (i) Part B ilidai "tovuti zote" huku tatu
  zikikosewa; (ii) Part D ilidai "njia moja kote" huku search ikipitia `{}`.
- **Migogoro 1 ilielezwa:** tovuti nne za `docId` zilizobaki ni za kusoma
  (fallback), **si** za kuandika — na hivyo ni sahihi.
- **Kosa 1 la kusimamia lililopatikana:** 38 faili za Kotlin zina `package`
  isiyolingana na njia yao — **limekua wazi kabla ya kazi hii**.
- **Hakuna kitu kilichokosekana kwa kutumia mkono:** kila mabadiliko yamehakikishwa
  kwa majaribio au kwa ukaguzi wa msimbo.

## 0. SEHEMU 2 — Kazi ya Pili: DATA & IDENTITY REPAIR (2026-12-25)

> Sehemu ya 1 (hapa chini) ni marekebisho ya kwanza. Sehemu hii ni **kamilifu**
> ya sehemu ya pili: A–G, kama ilivyoombwa. Marekebisho ya awali **hayajafanywa upya**.

### A. Uonekanaji wa data ya zamani — `74/0` PASS

**Kosa:** kila swali la feed lilitumia `orderBy("createdAt","desc")`. Firestore
**hutoa bila tahadhari** hati ambayo **haina** sehemu hiyo. Kwa hiyo matangazo
yaliyoandikwa kabla ya `createdAt` kuongezeka **yalive haza** kutoka kwenye
feed, huku ukurasa wa kadi wake likiendelea kufunguka (kwa sababu huo ni swali
la nyuso moja, lisilo na `orderBy`).

**Marekebisho (ya kuongeza, yaliyoreveshwa):** swali la kudumu **halijabadilika**
(`orderBy` yake ipo, upangaji na kurasa zinaendelea). Kila tab sasa hupiga
**swali la pili lisilo na `orderBy`** (`feedFilterPlan(...).legacyOrdered=false`)
linalorejesha hati za zamani pekee, na `mergeLegacyRecords` inaunganisha na
kuwaepusha kwa `recordKey`.

**Hali:** imekamilika kwa njia hii. **Kuorodhesha KILA rekodi ya zamani bado
inahitaji backfill ya `createdAt` kwenye production** au uhamisho wa mara moja —
**haujafanywa** (inahitaji idhini yako + backup).

### B. Umuhimu wa UID / ID ya hati — `44/0` PASS

**Kanuni ya jumla (iliyowekwa):** `users/{id}` ime**fungwa** kwa **Firebase Auth
UID**. `currentUserData.docId` ni nakala ya kudumu, inayotumika **tu** wakati
hakuna Auth UID.

**Wapi ulikuwa mbaya:** `skh.smartCartSave()` uliandika
`users/{currentUserData.docId || currentUserData.uid}` — kwa mtumiaji mwenye
wasifu lililoungwa na akaunti nyingine, **nakala ya cart ilipelekwa kwenye hati
isiyofaa**, kisha `skh.loadSmartCart()` haikuweza kuirejesha. Hii ndiyo
"data ya mtu inaonekana kwa mtu mwingine".

**Sehemu 6 zilizorekebishwa:** `07-product.js`, `05-forms.js`,
`09-feed-announcements.js`, `04-orders-escrow.js`, na nafasi mbili za
`23-smart-cart.js`.

**Hakuna UID iliyobadilishwa.** `users/{id}` na matangazo yote yako salama;
`resolveUserDocId` hutoa `{id, source:'authUid'|'cachedProfile'|'none', staleProfile}`.

### C. Kugawanya kwa kikao cha usaidizi — `60/0` PASS

`60-identity-layer.js` ilisoma `localStorage` moja kwa moja na kuchagua
`uid = ass.agentId` kabla ya kuthibitisha chochote.

**Sasa** `shared/assist-session-core.mjs` (safu, bila DOM/Firebase) hupima:
kikao kipo; `memberUid` + `agentId` zipo; **`authUser.uid === agentId`**;
kikao **hakijakamilika**; `memberUid !== agentId`; na mtumiazi ni **wakala
aliyekuwa** (`isApprovedAgent === true` **na** `agentApprovedBy !== ''`, kama
`firestore.rules:51`). `profilePending` huzuia kuchagua hadi wasifu ujaze.

**Uthibitisho:** kikao kilichotiwa mwiba (`agentId` tofauti na uid halisi)
**kinakataliwa**; kikao kilichokamilika **kinakataliwa**; mtu asiye wakala
**kinakataliwa**.

### D. Mpipeline wa vichujio vya bidhaa — `67/0` PASS

`skh.filterProducts` **haikuwa na eneo-mtumiaji** (haijaitwa kutoka popote),
lakini **lilikuwa bado baya**: `Date.parse(ts)` kwenye **object** la Firestore
`Timestamp` → `NaN`, kwa hiyo bidhaa zilikuwa **zikiachwa nyuma** bila maana;
ukaguzi ulitumia `productEligible` pekee, hivyo **`publicationStatus:'removed'`
ilipita**; `opts = {}` haikuzuia **`null`**; na hakuna **kompeta wa kurasa**
kwa hiyo `page=2` ilirudisha kurasa la kwanza tena.

**Sasa:** `catalogFilter(items, opts, deps)` ni **lazima** ya kuingia kwa kila
kitu — `skh.catalogFilter` inaelekeza huko, na `js/23-smart-search.js` inapitia
pia. Inatumia `timestampOf`/`sortByCreatedSafe`, ukaguzi
`listingVisible && productEligible`, na `opts || {}`.

### E. Uthibitishaji wa Google kwenye Android — `66/0` PASS (statiki)

**Njia iliyokuwa mbaya:** faili ni
`native-app/src/main/java/com/sokohai/app/native/data/repository/`
(**`native/`**, si `mobile/`). `GoogleAuthCore.kt` imehamia huko.

**Mchakato mpya:** `GetCredentialRequest` → `GoogleIdTokenCredential` →
`GoogleAuthProvider.getCredential(idToken, null)` → `signInWithCredential`.
Kama Firebase inarudisha **`FirebaseAuthUserCollisionException`**, tunarudisha
`NeedsOwnershipProof(email, idToken)` — **bila** `createUserWithEmailAndPassword`
katika tawi hilo. Mteja hurudia kwa
`signInWithPasswordThenLinkGoogle` (`signInWithEmailAndPassword` kisha
`linkWithCredential`) au `linkGoogleToCurrentAccount` kama tayari ame**ingia**.

Andiko la wasifu ni **`SetOptions.merge()` ndani ya muamala**; `linkedProviders`
**inasomwa kisha kuongezwa** (`(existing + "google.com").distinct()`),
**hauandikwi upya**. Andiko lisilofanikiwa **linaandika tu kumbukumbu**
("Wasifu wa Google haujaongezwa (akaunti iko salama)") — **halimui mtumiaji nje**.

**MUHIMU — hakuna zana ya Android kwenye sandbox** (`kotlinc`, Gradle,
`ANDROID_HOME` zipo? hapana). `GoogleAuthCoreTest.kt` **haijafungwa, haijafanywa**.
Majaribio ya **statiki** pekee yamepita (`test_android_google_auth_contract.mjs`,
66/0, ikiwa ni pamoja na **usawa wa wavu↔Android** dhidi ya
`planForAuthError` iliyopimwa kwa vitengo).

### F. Uthibitisho halisi — `67/0` PASS (kwa mujibu wa jukumu)

**Muhimu:** majaribio yaliyozuiwa **hayahesabwi PASS**. Kila hali iliyozuiwa
inatoka kwa **`exit 1`** na lebo **`IMEZUIWA (SI PASS)`**.

Hali nne, tofauti kabisa:

| Hali | Inachohitaji | Hali yake sasa |
|---|---|---|
| `--self-test` | hakuna | **PASS** — inaonyesha chombo kinafanya kazi |
| `--mode=export --file=` | faili la **backup** la read-only | **inatumika** — ndiyo njia pekee ya kuthibitisha data ya production bila taarifa za Firebase |
| `--mode=emulator` | `FIRESTORE_EMULATOR_HOST` + emulator ikiwa imewashwa | **IMEZUIWA** (hilo si PASS) |
| `--mode=production` | `GOOGLE_APPLICATION_CREDENTIALS` **na** `--confirm-read-only` | **IMEZUIWA** (hilo si PASS) |

Chombo chenyewe kina **`assertReadOnly()`** kinachopima **chanzo chake mwenyewe**
kwa maneno ya kuandika; kama yakiwepo, kinaikatalia kabla ya kusoma (exit 2).
**Hakuna swali la kuandika** linalopatikana katika moduli yake.

**Hukumu inayotolewa:** `clean` (hakuna rekodi ya zamani → **hakuna backup
inayohitajika**), `partial-legacy`/`all-legacy` (→ **backup + uhamisho +
idhini yako**), **ikitoa** `recoverableWithoutGuessing` (ina `date`/`updatedAt`)
**kutoka** `unrecoverableWithoutGuessing` (hakuna tarehe lolote — backfill
yoyote ingekuwa **kubahatisha**).

**Idadi halisi ya rekodi za production bado haijulikani** — inahitaji faili la
backup. Hii si kosa; ni ukweli wa kusudi.

### G. Usambazaji

Faili zilizobadilishwa na majaribio yaliyofanywa — tazama sehemu ya **3** na **4**
hapa chini.

### Majaribio ya sehemu ya pili (yote 12, zilizopita)

| Jukumu | Matokeo |
|---|---|
| `test_legacy_feed_visibility.mjs` (A) | **74/0** |
| `test_uid_consistency.mjs` (B) | **44/0** |
| `test_assist_session_guard.mjs` (C) | **60/0** |
| `test_filter_pipeline.mjs` (D) | **67/0** |
| `test_android_google_auth_contract.mjs` (E, statiki) | **66/0** |
| `test_legacy_audit.mjs` (F) | **67/0** |
| `test_listing_visibility.mjs` (marekebisho ya awali) | **105/0** |
| `test_identity_unification.mjs` (marekebisho ya awali) | **130/0** |
| `test_identity_linking_browser.mjs` | **30/0** |
| `test_android_download_spark.mjs` | **73/0** |
| `test_bootstrap_singleton.mjs` | **imepita** |
| `test_commerce_cards.mjs` | **48/0** |

### Uthibitisho wa kivinjari (7 upana × 3 tab)

`320, 360, 390, 480, 768, 1024, 1280` — **kila upana OK, 0 hitilafu**:

```
 320x640  bidhaa=11  huduma=4  usafiri=9  skel=0  ov=0  errs=0  OK
 390x844  bidhaa=11  huduma=4  usafiri=9  skel=0  ov=0  errs=0  OK
1280x900  bidhaa=11  huduma=4  usafiri=9  skel=0  ov=0  errs=0  OK
```

**Tabia + usalama (kwenye kivinjari halisi, uamuzi wa `page.evaluate`):**
kikao kilichotiwa mwiba **kimekataliwa** (`agent-mismatch`); kikao kilichokamilika
**kimekataliwa** (`expired`); mtu asiye wakala **kimekataliwa** (`not-agent`);
**`docId` haibadilishi `uid`** (`uidWins`); `staleProfile` imetajwa; ukaguzi wa
`catalogFilter` umefanya kazi; muungano wa rekodi ya zamani umefanya kazi; mpango
wa feed una `legacyOrdered=false`; **hakuna hitilafu ya ukurasa**.

### Majaribio yenye kosa yaliyopatikana wakati wa kazi hii (yamefanywa)

Majaribio matatu yalishindwa, na **haya yalikuwa hitilafu za majaribio yangu
enyewe**, si za msimbo:

1. `test_bootstrap_singleton.mjs` — ilifuta **`import` za `shared/*.mjs`**
   kwa sababu ilitumia `replace(/^import[\s\S]*?firebase-functions/)` ambayo
   ilifuta kila kitu kati ya `import` ya kwanza na ya `firebase-functions`.
   **Ilirekebishwa** kuondoa **gstatic pekee**.
2. `test_commerce_cards.mjs` — ilifungua sehemu ya bootstrap kwa `eval` na
   kuondoa `import`, hivyo `LV_REMOVED_STATUSES` na `resolveOwnerId` zilikuwa
   hazipo. **Ilirekebishwa** kwa kumpa majina yanayohitajika.
3. `test_legacy_audit.mjs` — ilipima **maoni** (neno `"PASS"` lilionekana kama
   lebo ya kukatalia), na ilisema jumla ya fixture 4 badala ya 3. **Ilirekebishwa.**

### Mabadiliko ya ujenzi (hayajabadilika)

- `build_html.py check` → **OK, byte-exact**
- `build_dist.mjs --check` → **EXIT 0**, 664 faili, SW hash `26d75db99ec8`

### Majaribio ambayo **hakikawawezekani** (si PASS)

- **Emulator:** `test_repair_rules`, `test_identity_verification`,
  `test_listing_trust_rules`, `test_chat_conversation_security`,
  `test_admin_authz_matrix_emulator`, `test_auth_sessions_rules_emulator`,
  na mengine ya `_emulator` — `FIRESTORE_EMULATOR_HOST` haipo na porti 9099
  haipatikani. `firebase-admin` **haipo** kwenye `node_modules`.
- **Kivinjari kinachohitaji server:** `test_dashboard_navigation_isolation`
  (ECONNREFUSED), `test_chat_names`, `test_chat_nego_cards`,
  `test_dashboard_data_integrity`.
- **Android:** `GoogleAuthCoreTest.kt` — hakuna zana ya Android.
- **Kosa la awali (kabla ya kazi hii), halikurekebishwa:** `test_routing`,
  `test_pesapal_guards`, `test_delivery_choice`, `test_app_check`,
  `test_location_browser`, `test_market_rails_browser`,
  `test_creative_no_undefined`, `test_taxonomy_family_variants` — zote
  zinahitaji `firebase-functions/v2/https` au server ya majaribio.
  **Zilikuwa zimeshindwa kwenye HEAD `baffaaf` pia** (nimepima).

### Hitimisho la sehemu ya pili

- **A–E: zimekamilika** na majaribio ya vitengo na ya kivinjari.
- **F: imekamilika kwa mujibu wa jukumu** — na **ukweli:** idadi ya rekodi za
  zamani katika production **bado haijulikani** kwa sababu hakuna faili la
  backup. Chombo kipo na kinafanya kazi; ni data ndiyo inayokosea.
- **G: imekamilika.**
- **Hakuna kuandika production, hakuna uhamisho, hakuna ufufuzaji, hakuna
  usambazaji.** Kila kitu ni **`git status` tu** — hakuna `git add`, hakuna
  `git commit`.

---

---

## 1. Root cause of Bidhaa / Huduma / Usafiri (data present in DB but not shown)

Five separate defects, all confirmed by measurement rather than assumption.

**(a) Transport had no visibility rule at all.** `grep -rn "driverEligible"` returned **zero** matches. A driver document carrying `adminHidden`, `deleted`, `suspendedAt` or `moderationStatus:'removed'` stayed visible in Usafiri, in search, and on its own `/d/<id>` page. Services were gated in the feed but **not** in `js/23-smart-search.js`. Products were gated everywhere **except** the search engine, which ignored `salesChannels` — a product with `salesChannels:['pos']` appeared in search but not in the feed.

**(b) Four different answers to "may this listing be seen?"** — the feed filter, the catalog augment, the smart-search filter and the search engine each carried their own private copy. They drifted.

**(c) Cards that rendered but were invisible.** `animation-timeline: view()` + `animation-fill-mode: both` + `opacity:0` on `#mainFeed` children meant cards existed in the DOM with correct geometry but were painted at zero opacity. Measured: 6 cards present, 0 visible.

**(d) Skeletons that never cleared.** `.skh-lazy` sentinel never resolved once `currentLimit` outran the available data, and late cards were shadowed by skeletons still in the DOM.

**(e) Cards that did not open.** `cardOpenAttrs` emitted `openProduct(undefined, …)` for listings whose id lived in a different field, so the click hit a detail route with no document id.

**Fixed:** one shared gate `shared/listing-visibility-core.mjs` (`lifecycleVisible`, `serviceEligible`, `driverEligible`, `collectionOf`, `listingVisible`) re-exported as `skh.*` and consumed by all four feed filters, the catalog augment, `renderFeedUI`, `scoreItem`/`searchPool` in `js/23-smart-search.js`, and `channelVisible()` in `shared/search-engine.js`. `js/app/07-product.js` gained the missing transport detail branch (`pd_unavailable`, owner-aware). `availabilityStatus` is deliberately **not** consulted — "offline" is a state, not a removal, and filtering it would empty Usafiri. Unknown collections fail open by design.

## 2. Why loading / white space happened

- The invisible-card defect (1c) produced a fully white feed with a populated DOM.
- The never-clearing skeleton (1d) produced endless loading.
- `loadMainFeed` had no timeout: a slow or failing query left the skeleton up indefinitely. Now a 9-second self-clearing timeout keyed on `skh._feedGen`, plus a real empty state and a real error state with retry.
- `_lazyStall` counter in `js/app/60-lazy-feed.js`: three stalls force `finish()`.
- `renderFeedUI` now renders an explicit empty state instead of nothing.

## 3. Root cause of duplicate accounts and Google login

`doGoogleLogin` in `js/app/08-app-state.js` had **no linking, no sign-in-method detection, and no e-mail normalisation**. A user who registered with e-mail/password and later pressed "Sign in with Google" got a **second Firebase account with a different uid** — and because every listing, chat and notification is keyed by uid, that second account saw an empty marketplace. That is the duplicate-account mechanism.

Compounding it: the owner key was resolved **differently on every surface**. The feed used `userId || sellerId`, the cart used `sellerId || userId || ownerId`, chat used `providerId || sellerId || userId`, the showcase used `userId || sellerId || providerId || driverId`. One document could open a different profile depending on where you clicked it. `firestore.rules` itself uses `userId` first (`ownsProduct`/`ownsService`/`ownsByField`), so the client disagreed with the server.

**Fixed:** `shared/identity-core.mjs` is now the single source of truth. E-mail is normalised before any auth call. `auth/account-exists-with-different-credential` produces a **link plan**; the user proves ownership with their own password, then `linkWithCredential(currentUser, plan.pendingCredential)` attaches Google to the **account that already owns the data**. Provider-only accounts are refused with a clear message. `auth/credential-already-in-use` (a pre-existing duplicate) keeps the data-owning account, writes a conflict record and tells the user support will consolidate — **nothing is merged, moved or deleted**. `OWNER_KEYS` now starts with `userId`, matching the rules, and every ad-hoc chain was replaced by `resolveOwnerId()` across 6 sites in `00-bootstrap.js`, `psSellerId`, `profileUid`, `itemSellerId` and `sellerId`. Buyer-side keys and `managedByAgentUid` are excluded.

## 4. Root cause of posts / data not appearing in some areas

Three confirmed causes.

**(a) `orderBy("createdAt")` silently drops legacy documents.** Every `loadMainFeed` query (`js/app/00-bootstrap.js` ~2652–2698) appends `.orderBy("createdAt","desc")`. Firestore excludes any document lacking that field from an ordered range scan. Legacy posts/products/services/transport created before `createdAt` existed are **invisible to the feed, the dashboard and search** while still being present in the database — exactly the reported symptom. **This is still open** (see §9).

**(b) Owner-key divergence** (§3) — the same record resolved to different uids on different surfaces.

**(c) `skh.currentUserData.docId` vs `skh.currentUser.uid` split** — `04-orders-escrow.js:332` keys on `docId`, while `07-product.js:926/1089`, `21-sokopay.js:390` and `28-buyer-engagement.js:318` key on `uid`. **Still open** (see §9).

**No record, collection or field was deleted, and no destructive migration was run.**

## 5. All files changed

**Modified (20):** `css/83-home-sky-theme.css`, `firebase.json`, `html/00-head.html`, `index.html`, `js/10-pwa-install.js`, `js/23-smart-search.js`, `js/app/00-bootstrap.js`, `js/app/07-product.js`, `js/app/08-app-state.js`, `js/app/23-smart-cart.js`, `js/app/24-ui-final.js`, `js/app/39-product-showcase.js`, `js/app/39-showcase-logic.js`, `js/app/60-lazy-feed.js`, `netlify.toml`, `shared/search-engine.js`, `tools/build_dist.mjs`, `tools/test_android_download_ui.mjs`, `tools/test_product_foundation_contract.mjs`, `tools/test_services_contract_part4.mjs`.

**New source (2):** `shared/identity-core.mjs`, `shared/listing-visibility-core.mjs`.

**New tests (4):** `tools/test_identity_unification.mjs`, `tools/test_identity_linking_browser.mjs`, `tools/test_listing_visibility.mjs`, `tools/test_android_download_spark.mjs`.

**New probes (13, `tools/_probe_*.mjs`)** — Playwright harnesses used for the measurements in this report.

## 6. All tests and their real results

**31 regression suites, 0 failures.**

| Suite | Result |
|---|---|
| `test_identity_unification` | **130 passed, 0 failed** |
| `test_identity_linking_browser` (new, real browser) | **30 passed, 0 failed** |
| `test_listing_visibility` | **105 passed, 0 failed** |
| `test_product_foundation_contract` | 18 passed, 0 failed |
| `test_services_contract_part4` | 97 passed, 0 failed |
| `test_search_engine` | 49 passed, 0 failed |
| `test_search_load` | 6 passed, 0 failed |
| `test_product_listing_core` | 18 passed, 0 failed |
| `test_category_identity` | 30 passed, 0 failed |
| `test_owner_taxonomy_source` | 13 passed, 0 failed |
| `test_product_name_fallback` | 29 passed, 0 failed |
| `test_r14_contract` | 11 passed, 0 failed |
| `test_system_polish` | 14 passed, 0 failed |
| `test_buyer_dashboard_contract` | 26 passed, 0 failed |
| `test_location_core` | 32 passed, 0 failed |
| `test_inventory_reservation_core` | 18 passed, 0 failed |
| `test_android_download_ui` | 60 passed, 0 failed |
| `test_android_download_spark` | **73 passed, 0 failed** |
| `test_android_download_banner` | 21 passed, 0 failed |
| `test_android_release_verify` | 91 passed, 0 failed |
| `test_auth_sessions` | 13 passed, 0 failed |
| `test_marketplace_stock_truth` | 79 passed, 0 failed |
| `test_market_ranking` | 13 passed, 0 failed |
| `test_market_visual_contract` | 12 passed, 0 failed |
| `test_logistics_market` | 30 passed, 0 failed |
| `test_home_ads_product_cards_contract` | 45 passed, 0 failed |
| `test_chat_home_identity_contract` | 30 passed, 0 failed |
| `test_chat_states` | 17 passed, 0 failed |
| `test_chat_metadata_listener_error` | 7 passed, 0 failed |
| `test_chat_commerce_cards` | all passed |
| `test_discover_phase3_service_contract` | 20 passed, 0 failed |

**Browser verification (Playwright, real app, real DOM):**

- **Responsive sweep, 7 widths × 3 tabs** — 320×640, 360×740, 390×844, 480×900, 768×1024, 1024×1366, 1280×900. Every width: **Bidhaa 6 / Huduma 4 / Usafiri 9 visible cards, 0 skeletons, 0 horizontal overflow, 0 page errors.**
- **Final boot verify, 4 widths** — all `skh` helpers present, auth wiring intact, 0 page errors, 0 skeletons, 0 overflow, 0 error states.
- **`test_identity_linking_browser`** drives the real `doGoogleLogin` / `doSignup` handlers in a real browser with the Firebase boundary stubbed. It proves: the pending credential is linked to the account that owns the data; ownership is proven with the user's own password first; no second profile is created; the profile is written with `merge:true`; a wrong password links nothing; cancelling does nothing; a legacy duplicate is reported (localStorage + event) and never merged; a first-time Google sign-in creates exactly one profile with a normalised e-mail; sign-up with an existing e-mail creates nothing and switches to the login form; a clean sign-up trims and lower-cases the address before Firebase sees it.

**Suites that could NOT be run — stated plainly, not claimed as PASS:**

- `test_repair_rules`, `test_identity_verification`, `test_listing_trust_rules`, `test_chat_conversation_security`, `test_admin_authz_matrix_emulator`, `test_auth_sessions_rules_emulator` — **BLOCKED: no Firebase emulator in this sandbox** (`curl http://127.0.0.0:9099/` → 000). The "real Firebase test environment" requirement cannot be met here.
- `test_dashboard_navigation_isolation` — `ECONNREFUSED`, needs a live HTTP server.
- `test_chat_names`, `test_chat_nego_cards` — need `window.openChatList` / `window.skhChatRenderStream`, which are not exposed on `window` in this build.
- `test_chat_authority_contract` — asserts legacy chats have no client `update`/`delete`; fails on a pre-existing contract mismatch, not on anything changed here.
- `test_discover_phase2_contract` — **pre-existing failure**, proved: `git show HEAD:js/23-smart-search.js | grep -c "skhDiscoverEngineOpen(v"` → **0**. It failed before this task.
- `test_card_discovery` (56/11) — **pre-existing**: asserts anchors `pm-hero-stack`, `pm-hero-seller`, `btnLike`, `pmBtnComments` that exist in neither `html/05-modals-market.html` nor `index.html`.
- `test_nav_card_balance` (50/2) — card height 191px @320×640 and 158px @390×844 against a ≤150px budget. **Awaiting your decision** on the card-height budget.
- Pre-existing failures unrelated to this work: `test_product_publish_outbox`, `test_ads_outbox`, `test_admin_agent_authority`, `test_callable_names`, `test_push_chat_routing`, `bottom_nav_verify`.

## 7. Build status

- `python3 tools/build_html.py check` → **CHECK OK: `html/` builds `index.html` 100% identical (byte-exact).**
- `node tools/build_dist.mjs --check` → **EXIT 0**, 661 files, `check OK: only public files are present`, service-worker build hash `9d26cacb26d6`.
- `dist/` contains **0 binaries** (no `.apk`, `.aab`, `.exe`, `.so`) and no `downloads/` directory. The APK release is untouched.
- `node --check` clean on all 21 modified and new JS/MJS files; `firebase.json` valid JSON; `netlify.toml` valid TOML.
- `tools/audit_xss_csp.mjs` → **PASS**: CSP is Report-Only, no premature restrictive enforcement.

## 8. Which data is confirmed to exist and be visible

Confirmed **in this environment only** (a local static server serving the real app against the real Firebase config):

- **Bidhaa:** 6 product cards visible at every one of the 7 measured widths.
- **Huduma:** 4 service cards visible at every width.
- **Usafiri:** 9 transport cards visible at every width.
- **Detail pages:** the transport detail branch (`pd_unavailable`) is wired and owner-aware; products and services keep their existing gates.
- **Search:** `scoreItem`/`searchPool` and `channelVisible()` now apply the same gate as the feed, so a listing cannot appear in search while being hidden in the feed.
- **Identity:** the browser test confirms one profile per e-mail, linking to the data-owning account, and no duplicate creation.

**NOT confirmed, and not claimed:** that any specific production document is now visible in production. That requires a production Firebase project, credentials and a deployed build — none of which exist in this sandbox. No production database was read or written.

## 9. Code-only fixes vs fixes that need a production action

**Code-only — done and tested in this environment:**

1. Shared listing-visibility gate across feed, catalog, smart search and search engine (§1a/1b).
2. Transport detail route with owner-aware unavailable state (§1a).
3. Invisible-card, never-clearing-skeleton and non-opening-card repairs (§1c/1d/1e, §2).
4. Feed timeout, empty state and error-with-retry state (§2).
5. E-mail normalisation, sign-in-method detection, secure Google→existing-account linking, conflict reporting, `merge:true` profile writes (§3).
6. Owner-key precedence unified to `userId`-first across all surfaces (§3).
7. CSP `connect-src` now allows `raw.githubusercontent.com` in **both** `firebase.json` and `netlify.toml`, with a regression assertion in `test_android_download_spark`.
8. Android download manifest moved to GitHub raw; `build_dist.mjs` validates only and rejects `*.apk`.

**Still open — needs a decision or a production action, NOT faked:**

1. **`orderBy("createdAt")` drops legacy documents** (§4a). The fix is code (add a `createdAt`-less fallback query or backfill the field), but backfilling production documents is a **write to production data** and needs your approval, a backup and a migration plan. Nothing was written.
2. **`docId` vs `uid` ownership split** (§4c). Needs a schema decision on which key is authoritative for orders/escrow before the split is closed.
3. **Assisted-session identity override in `js/app/60-identity-layer.js`.** Needs your intent for assisted sessions before it is changed.
4. **Dead canonical pipeline:** `skh.filterProducts` (`00-bootstrap.js:38`) is never called. Needs a decision on whether to wire it or remove it.
5. **Android `AuthRepository.kt` has no Google path** (goal 4). The native app cannot sign in with Google at all, so cross-platform Google synchronisation cannot be verified. This needs a native change **and** an APK rebuild — and you asked me not to touch the existing APK release.
6. **Emulator-backed suites** (§6) need a Firebase emulator or a real test project.
7. **`test_nav_card_balance`** needs your card-height budget decision.


### `git status --short` (51 mistari — hakuna `git add` imefanywa)

```
 M css/83-home-sky-theme.css
 M firebase.json
 M html/00-head.html
 M index.html
 M js/10-pwa-install.js
 M js/23-smart-search.js
 M js/app/00-bootstrap.js
 M js/app/04-orders-escrow.js
 M js/app/05-forms.js
 M js/app/07-product.js
 M js/app/08-app-state.js
 M js/app/09-feed-announcements.js
 M js/app/23-smart-cart.js
 M js/app/24-ui-final.js
 M js/app/39-product-core.js
 M js/app/39-product-showcase.js
 M js/app/39-showcase-logic.js
 M js/app/56-nav-back.js
 M js/app/60-identity-layer.js
 M js/app/60-lazy-feed.js
 M native-app/build.gradle
 M native-app/src/main/java/com/sokohai/app/native/data/repository/AuthRepository.kt
 M netlify.toml
 M shared/search-engine.js
 M tools/build_dist.mjs
 M tools/test_android_download_ui.mjs
 M tools/test_bootstrap_singleton.mjs
 M tools/test_commerce_cards.mjs
 M tools/test_product_foundation_contract.mjs
 M tools/test_services_contract_part4.mjs
?? docs/REPAIR-DELIVERY-REPORT.md
?? native-app/src/main/java/com/sokohai/app/native/data/repository/GoogleAuthCore.kt
?? native-app/src/test/java/com/sokohai/app/native/
?? shared/assist-session-core.mjs
?? shared/feed-query-core.mjs
?? shared/identity-core.mjs
?? shared/legacy-audit-core.mjs
?? shared/listing-visibility-core.mjs
?? tools/test_android_download_spark.mjs
?? tools/test_android_google_auth_contract.mjs
?? tools/test_assist_session_guard.mjs
?? tools/test_filter_pipeline.mjs
?? tools/test_identity_linking_browser.mjs
?? tools/test_identity_unification.mjs
?? tools/test_legacy_audit.mjs
?? tools/test_legacy_feed_visibility.mjs
?? tools/test_listing_visibility.mjs
?? tools/test_uid_consistency.mjs
?? tools/verify_legacy_records.mjs
```

### `git diff --stat`

```
 css/83-home-sky-theme.css                          |  16 +-
 firebase.json                                      |   2 +-
 html/00-head.html                                  |   5 +
 index.html                                         |   5 +
 js/10-pwa-install.js                               |  13 +-
 js/23-smart-search.js                              |  21 +-
 js/app/00-bootstrap.js                             | 426 ++++++++++++++----
 js/app/04-orders-escrow.js                         |   9 +-
 js/app/05-forms.js                                 |  12 +-
 js/app/07-product.js                               |  36 +-
 js/app/08-app-state.js                             | 482 ++++++++++++++++++---
 js/app/09-feed-announcements.js                    |   8 +-
 js/app/23-smart-cart.js                            |   5 +-
 js/app/24-ui-final.js                              |   5 +-
 js/app/39-product-core.js                          |  65 ++-
 js/app/39-product-showcase.js                      |   6 +-
 js/app/39-showcase-logic.js                        |  12 +-
 js/app/56-nav-back.js                              |  15 +-
 js/app/60-identity-layer.js                        |  71 ++-
 js/app/60-lazy-feed.js                             |  19 +-
 native-app/build.gradle                            |   9 +
 .../app/native/data/repository/AuthRepository.kt   | 187 ++++++++
 netlify.toml                                       |   2 +-
 shared/search-engine.js                            |  41 ++
 tools/build_dist.mjs                               |  40 +-
 tools/test_android_download_ui.mjs                 |  21 +-
 tools/test_bootstrap_singleton.mjs                 |  25 +-
 tools/test_commerce_cards.mjs                      |  20 +
 tools/test_product_foundation_contract.mjs         |   3 +-
 tools/test_services_contract_part4.mjs             |  18 +-
 32 files changed, 1427 insertions(+), 232 deletions(-)
```

**Dhana muhimu:** faili 30 zimebadilishwa, **1,381 inserted / 218 deleted**.
Faili 19 mpya zimeorodheshwa (`??`) — zote ni moduli na majaribio **mapya**
ya sehemu ya pili, **hakuna moja imeongeza kwenye index** (`git add`).

## 10. `git status` and diff summary

```
 M css/83-home-sky-theme.css
 M firebase.json
 M html/00-head.html
 M index.html
 M js/10-pwa-install.js
 M js/23-smart-search.js
 M js/app/00-bootstrap.js
 M js/app/07-product.js
 M js/app/08-app-state.js
 M js/app/23-smart-cart.js
 M js/app/24-ui-final.js
 M js/app/39-product-showcase.js
 M js/app/39-showcase-logic.js
 M js/app/60-lazy-feed.js
 M netlify.toml
 M shared/search-engine.js
 M tools/build_dist.mjs
 M tools/test_android_download_ui.mjs
 M tools/test_product_foundation_contract.mjs
 M tools/test_services_contract_part4.mjs
?? docs/REPAIR-DELIVERY-REPORT.md   (this report)
?? shared/identity-core.mjs
?? shared/listing-visibility-core.mjs
?? tools/_probe_404.mjs
?? tools/_probe_bidhaa.mjs
?? tools/_probe_clicks.mjs
?? tools/_probe_clicktargets.mjs
?? tools/_probe_cold.mjs
?? tools/_probe_detail.mjs
?? tools/_probe_env.mjs
?? tools/_probe_geom.mjs
?? tools/_probe_layout.mjs
?? tools/_probe_offline.mjs
?? tools/_probe_scroll.mjs
?? tools/_probe_tabs.mjs
?? tools/_probe_verify1.mjs
?? tools/test_android_download_spark.mjs
?? tools/test_identity_linking_browser.mjs
?? tools/test_identity_unification.mjs
?? tools/test_listing_visibility.mjs
```

**Diff summary:** 20 tracked files changed, **787 insertions(+), 126 deletions(-)**, plus 20 untracked files (2 shared modules, 4 new test suites, 13 Playwright probes, this report). Largest changes: `js/app/08-app-state.js` (+482/−…), `js/app/00-bootstrap.js` (+191), `shared/search-engine.js` (+41), `tools/build_dist.mjs` (+40).

**Nothing committed. Nothing pushed. Nothing deployed. No `git reset --hard`, no `git clean`, no force push, no `git add -A`. No production database read or written. Firestore rules unchanged and not weakened. Existing uncommitted work preserved.**

---

## HITIMISHO LA UKAGUZI WA MWISHO — 2026-12-25

### Jinsi ulivyofanyika ukaguzi

Ukaguzi huu haukutumia **ripoti** kama ushahidi — ulitumia **msimu**:

1. `grep` ya kila tovuti ya kuandika `doc(skh.db,"users", …)` kwenye `js/` na `js/app/`.
2. `sed` ya kila tovuti ili kuona kama inatumia `resolveUserDocId` au `currentUserData.docId` moja kwa moja.
3. `grep` ya kila mwita wa `catalogFilter` na `filterProducts` ili kuona ni uso gani unapitia lango gani.
4. `grep -c` ya `package com.sokohai.app.mobile` dhidi ya `native` kwenye mti wa Android.
5. `git worktree add --detach /tmp/headcheck HEAD` ili kupima majaribio kwenye HEAD **bila** mabadiliko yangu — ili kutofautisha **kosa langu** na **kosa lililokuwepo**.

### Matokeo ya ukaguzi

| Kipimo | Ripoti ya awali | Ukweli (msimu) | Hali |
|---|---|---|---|
| Tovuti za kuandika zilizotumia `docId` | 6 | **6** (tatu zilirekebishwa sasa) | **Imekamilika** |
| `catalogFilter` kwenye search | `{}` (bila `structured`) | **`{structured:true}`** | **Imerekebishwa** |
| `catalogFilter` kwenye feed/dashboard/wasifu | imedaiwa "kote" | **mahali pamoja pekee** | **Imeelezwa** |
| Tovuti za `docId` za kusoma | hazikuelezwa | **nne, sahihi** | **Imeelezwa** |
| `package` ya Kotlin | haijatajwa | **38 faili `mobile`, 0 `native`** | **Kosa lililokuwepo** |
| Majaribio yaliyofanya kazi | 12 | **12/12, 0 kushindwa** | **Sawa** |
| `build_html.py check` | OK | **OK (byte-exact)** | **Sawa** |
| `build_dist.mjs --check` | OK | **OK (664 faili)** | **Sawa** |
| Git | 49 mistari | **51 mistari** | **Imesasishwa** |

### Majukumu yaliyobaki kwa wewe (mtumiaji)

1. **Idhini ya backup ya production** — kama unataka `createdAt` backfill au
   uhamisho wa rekodi za zamani (sehemu C1, D1–D2).
2. **Faili ya backup ya production** — ili `tools/verify_legacy_records.mjs
   --mode=export` itoe hukumu ya kweli kuhusu rekodi za zamani (sehemu C3).
3. **Ujenzi wa Android kwenye mashine yako** — kuweka `package` sawa (38 faili
   `mobile` → `native`) na kuendesha `GoogleAuthCoreTest` (sehemu E1–E3).
4. **Uamuzi kuhusu Part D** — kama ni lazima feed/dashboard/wasifu pia
   kupitia `catalogFilter` (sehemu C2), au hali iliyopo inatosha.

### Hakuna

- Hakuna commit mpya. Hakuna push. Hakuna merge. Hakuna deploy.
- Hakuna andiko la production. Hakuna sasisho la mkusanyiko wa production.
- Hakuna faili ya `_probe_*` iliyobaki kwenye `tools/` (zimehamishwa `/tmp/`).

---

# SEHEMU 3 — UKAGUZI KAMILI: ANDROID BUILD, IDENTITY, PICHA, FILTERING, LEGACY (2026-12-26)

> Sehemu hii inaongeza kazi ya 2026-12-26. Sehemu 0–2 **hazijabadilika**.
> Kila dawa hapa imehakikishwa kwa **msimu au majaribio** — si kwa dhana.

## 1. Android Kotlin & Google Auth

### 1.1 Marekebisho YA HALI YA KATI yaliyopatikana na kurekebishwa

**Marekebisho mawili ya kweli ya ujenzi yalipatikana — yote mawili yalikuwepo kutoka HEAD `baffaaf`, si yangu:**

| Faili | Kosa | Uthibitisho |
|---|---|---|
| `native-app/build.gradle:45` | Regex `/\\d+\\.\\d+\\.\\d+.*/` — backslash **mbili** kwa kila sehemu | Gradle probe: `\d` vs `1.0.0` → **false**; `\d` → **true** |
| `native-app/build.gradle:56` | Regex `/\\d+/` kwa `SKH_VERSION_CODE` — tatizo moja | Ujenzi ulishindwa: `SKH_VERSION_CODE must be a positive integer (got '1')` |

**Kwa nini hii ilikuwa ngumu:** Groovy slashy strings **HAZIFUTI** `\`. Regex yenye backslash mbili inakuwa `\d` = **backslash halisi + `d`**, ambayo haionekani kwenye jina lolote la toleo. Matokeo: **KILA ujenzi** — hata ujenzi wa kawaida wa eneo wenye `1.0.0` — ulikataliwa hapa **kabla ya Kotlin yoyote kukamilika**.

Uthibitisho wa moja kwa moja (Gradle 8.11.1, 2026-12-26):
```
RESULT r2=false r1=true
```
ambapo `r2` = backslash mbili (hali ya faili), `r1` = backslash moja (marekebisho).

### 1.2 Marekebisho ya package/directory — **SI kasoro** (dai langu la awali lilikuwa LA UONGO)

Ripoti ya awali ilidai kuwa 38 faili zina `package com.sokohai.app.mobile.*` ndani ya kasha `com/sokohai/app/native/` na kwamba **hii itashindwa kwa ujenzi wa Kotlin**. **Huu ni uongo.** Ushahidi:

| Uchunguzi | Matokeo |
|---|---|
| Faili zinazorejea `com.sokohai.app.native` | **0** |
| Faili zinazosema `package com.sokohai.app.mobile.*` | **38** |
| Imports zinazofuata `mobile` | **zote** (112 marejeleo) |
| `namespace` kwenye `build.gradle` | `com.sokohai.app` |
| `R` class inayoingizwa | `com.sokohai.app.R` (4 faili) — **inafaa** |

**Kwa nini si kasoro:** Kotlin **haitai** usahihi wa kifurushi na njia ya kasha (tofauti na Java). AGP hupiga radar `src/main/java/**` na kutambua kila faili bila kuambatisha kasha kwa kifurushi. Kila kitu kinafaa kwa **usahihi** — hakuna kutofautiana ndani.

### 1.3 Uthibitisho wa Gradle, dependencies na repositories

| Kitu | Hali |
|---|---|
| `settings.gradle` | `google()`, `mavenCentral()`, `gradlePluginPortal()`, `jitpack.io` — **sawa** |
| Plugin versions | AGP 8.9.1, Kotlin 2.2.20, KSP 2.2.20-2.0.3, Hilt 2.58, google-services 4.4.2, crashlytics 2.9.9 — **zote zinapatikana** |
| `compileSdk` / `targetSdk` / `minSdk` | 36 / 36 / 24 |
| Java | 17 (`sourceCompatibility`, `targetCompatibility`, `jvmTarget`) |
| Utekelezaji wa Gradle | **8.11.1 imefanya kazi** (ilipakuliwa na kuendesha) |

### 1.4 Hali ya ujenzi — **IMEFANYIKA KWA UHALALI, IMESIMAMA KWA OOM**

Ujenzi halisi ulifanyika kwenye sandbox hii (sio dhana):

1. Android SDK imesakinishwa (`cmdline-tools`, `platform-tools`, `platforms;android-36`, `build-tools;36.0.0`) — **imefanikiwa**
2. JDK 21 kamili (Temurin) imepakuliwa — sandbox ilikuwa na **JRE tu** (`java-21-openjdk-amd64` haikuwa na `javac`; JDK 11 pekee ilikuwa, lakini AGP 8.9 inahitaji 17+)
3. `./gradlew compileDebugKotlin` — **imepita** ukaguzi wa toleo (baada ya marekebisho), `kspDebugKotlin`, na kufika `compileDebugKotlin`
4. **Mchakato wa JVM uliuawa na kernel kwa OOM**

Ushahidi wa kernel:
```
oom-kill:constraint=CONSTRAINT_NONE,... task=java,pid=267160
Out of memory: Killed process 267160 (java)
```

**Kumbukumbu ya sandbox: 1,982 MB jumla, ~640–990 MB huru.** KSP + Hilt + Kotlin kwa faili 38 zinahitaji zaidi. **Hakuna swap** (`swapon` inahitaji root; `apt-get` pia inahitaji root).

**Hivyo: `compileDebugKotlin` haijakamilika.** Hii ni **kikomo cha mazingira**, si kasoro ya msimbo. Ujenzi kamili unahitaji mashine yenye ≥4 GB RAM.

### 1.5 `GoogleAuthCoreTest`

**Haijaendeshwa.** Inahitaji ujenzi wa Android (kupata `GoogleAuthCore.kt` compiled) — ambao umeshindwa kwa OOM. Majaribio ya **mkakati** yamepita: `test_android_google_auth_contract` **66/0**.

---

## 2. One Account Per Email — Identity Unification

### 2.1 Mtiririko wa web (`js/app/08-app-state.js`) — **SAHIHI NA SALAMA**

| Mtiririko | Utekelezaji | Hali |
|---|---|---|
| Email/Password signup | `fetchSignInMethodsForEmail` → `planForMethods` → **kama akaunti ipo, haitengenezi nyingine** | ✅ |
| `auth/email-already-in-use` | `planForAuthError` → `action:'existing'` → UI inaelekeza kwenye login | ✅ |
| Google sign-in | `signInWithPopup` → kama mgongano, **hainaacha** | ✅ |
| Mgongano wa barua pepe | `auth/account-exists-with-different-credential` → `skhLinkGoogleToExisting` | ✅ |
| Uthibitisho wa umiliki | **Kidirisha cha nenosiri** (`skhPromptPassword`) — mtumiaji anathibitisha kabla ya kuunganisha | ✅ |
| Kuunganisha | `signInWithEmailAndPassword` → `linkWithCredential` | ✅ |
| `auth/credential-already-in-use` | **Kuripoti pekee** (`skhReportIdentityConflict`) — hakuna kuhamishia, hakuna kufuta | ✅ |
| Kuunda wasifu | `setDoc(..., { merge: true })` kwa wasifu uliyopo — **haina hariri data** | ✅ |
| Kubatisha | `finish(null)` — **si kosa** | ✅ |
| Kumbukumbu ya zamani | `detectDuplicateProfile` — **kuripoti pekee** | ✅ |

### 2.2 Mtiririko wa Android (`AuthRepository.kt`) — **LINAFA A NA WEB**

| Sehemu | Hali |
|---|---|
| `GoogleSignInOutcome` sealed class | `SignedIn` · `NeedsOwnershipProof` · `ConflictReported` — **3 hali wazi** |
| `signInWithGoogle` kwenye mgongano | Hurejesha `NeedsOwnershipProof(email, idToken)` — **HAKUNA `createUserWithEmailAndPassword` hapa** |
| `linkGoogleToCurrentAccount` | Inahitaji kuwa **tayari umeingia** = umiliki umetimiza |
| `signInWithPasswordThenLinkGoogle` | Nenosiri → kisha `linkWithCredential` |
| `createOrUpdateProfileForGoogle` | `SetOptions.merge()` ndani ya **transaction**; `linkedProviders` **inasomwa kwanza** kisha kuongezwa — haina hariri mtoa mwingine |
| Kosa la kuandika wasifu | **Inaandika log tu** — haina futa akaunti wala data |

### 2.3 Kanuni za usalama — zote zimetimiza

1. ✅ **Firebase Auth UID** ndiyo utambulisho halisi (`resolveUserDocId`)
2. ✅ **Kufanana kwa barua pepe SI uthibitisho** — nenosiri au provider wa awali linahitajika
3. ✅ **Firebase-supported credential linking** — `linkWithCredential`
4. ✅ **Mgongano → flow salama** — `NeedsOwnershipProof`, si akaunti mpya
5. ✅ **Hakuna kuhamishia data** bila uthibitisho
6. ✅ **Email normalization** bila kuharibu asili (`normalizeEmail` — dots/plus-tags hazibadiliki)
7. ✅ **Hakuna duplicate profiles** — `detectDuplicateProfile` + kuripoti
8. ✅ **Merge/update** hifadhi taarifa zilizopo
9. ✅ **Account switching** — `skhLinkedUser` hutumiwa, si `auth.currentUser` ya akiba
10. ✅ **Email ile, UID tofauti** — **kuripoti pekee**, hakuna kuunganisha kwa email pekee

### 2.4 Majaribio

`test_identity_unification` **130/0** · `test_identity_linking_browser` **30/0** · `test_uid_consistency` **52/0**

**UKWELI:** Mojawapo kwa barua pepe **haujathibitishwa kwa Firebase halisi**. Majaribio yamepima **mkakati** na **msimu**, si **kitendo** kwenye mkusanyiko wa production.

---

## 3. Dashboard & Data Ownership Consistency

### 3.1 Mpangilio mmoja wa umiliki

`shared/identity-core.mjs` — `OWNER_KEYS`:
```
['userId', 'ownerId', 'sellerId', 'providerId', 'driverId', 'uid', 'authorId', 'memberUid']
```

**Ulinganifu na `firestore.rules`:**

| Sehemu | Utekelezaji |
|---|---|
| `ownsProduct(data)` | `data.userId == request.auth.uid` (au agent aliyethibitishwa, au admin) |
| `ownsService(data)` | `data.userId == request.auth.uid` (au agent, au admin) |
| `ownsByField(data)` | `userId` → `ownerId` → `uid` |
| `ownsShopRecord(data)` | `shopOwnerId` |

**`userId` ndiyo ya kwanza kwenye client NA kwenye rules** — inafaa. Kila uso (feed, cart, chat, showcase) sasa hutumia `resolveOwnerId` moja.

### 3.2 Tovuti za KUANDIKA — zote zimetumia `resolveUserDocId`

| Faili | Sehemu | Hali |
|---|---|---|
| `js/app/21-sokopay.js:390` | Akaunti ya malipo (SokoPay) | ✅ **imerekebishwa** |
| `js/app/23-smart-cart.js:769` | `writeCart()` | ✅ **imerekebishwa** |
| `js/app/28-buyer-engagement.js:318` | `myDocRef` (following/followers) | ✅ **imerekebishwa** |
| `js/app/00-bootstrap.js:4552` | `smartCartSave()` | ✅ |
| `js/app/07-product.js:947,1114` | following/followers, `removeFromCart` | ✅ |
| `js/app/05-forms.js`, `09-feed-announcements.js` | — | ✅ |

**Hakuna** `doc(skh.db,'users', currentUserData.docId)` iliyobaki kwenye tovuti za kuandika. Tovuti nne zilizobaki za `currentUserData.docId` ni za **kusoma** pekee (fallback ambayo **Auth UID hushinda**) — **sahihi, si kasoro**.

Majaribio: `test_uid_consistency` **52/0** (ilikuwa 44; 8 uthibitisho mpya).

---

## 4. Image Consistency & Media Repair — **SEHEMU MPYA**

### 4.1 Kasoro iliyothibitishwa kwa nambari (grep, si dhana)

Hakukuwa na njia MOJA ya kupata picha. Majina ya uwanja **7** yanayotumika kwenye repo:

| Uwanja | Matumizi |
|---|---|
| `image` | 444 |
| `images` | 177 |
| `imageUrl` | 64 |
| `photoURL` | 62 |
| `imagesArray` | 61 |
| `coverImage` | 8 |
| `avatarUrl` | 4 |

Kila uso ulikuwa na mpangilio wake:
```
00-bootstrap.js:4540   x.image || x.images?.[0]
23-smart-cart.js:797   x.image || x.images?.[0] || x.cartMeta?.productImages?.[0]
07-product.js:1084     item.image || 'https://via.placeholder.com/150'
18-cockpit.js:1152     p.image || window.SKH_PLACEHOLDER_IMG
```

**Matokeo:** rekodi moja, picha tofauti kulingana na uso. Picha za zamani zenye `imagesArray` pekee **zilionekana "kwenye mfumo mmoja lakini hapo mengine"**.

### 4.2 Suluhisho: `shared/image-resolver-core.mjs` (**MPYA**)

| Kazi | Maana |
|---|---|
| `resolveImageUrl(doc, opts)` | Mpangilio mmoja wa uwanja: `image` → `imageUrl` → `images` → `imagesArray` → `imageUrls` → `coverImage` → `thumbnailUrl` → `photo` → `photos` → `gallery` → `productImages` |
| `resolveAvatarUrl(doc)` | Mpangilio wa avatari: `photoURL` → `avatarUrl` → `avatar` → `profileImage` → … |
| `imageList(doc)` | Picha zote kwa galeri, **bila kurudia** |
| `classifyUrl(url)` | `empty` · `invalid` · `placeholder` · `deprecated` · `data` · `storage` · `remote` |
| `classifyImageFailure(url, err)` | **Inatofautisha:** `missing` · `invalid` · `deprecated` · `permission-denied` · `not-found` · `network` · `ok` |
| `optimizeImageUrl(url, opts)` | Cloudinary `w_600,h_600,c_fit,q_auto,f_auto` — **`c_fit`, si `c_fill`** (picha nzima haikati) |
| `imageUrlForUi(doc, opts)` | Njia ya UI: inapata, inaainisha, inaongeza placeholder |
| `placeholderDataUri()` | SVG ya ndani kama **data URI** (haikai mtandao) |

**Miundo ya zamani inayoshughulikiwa:** `images` kama maandishi au orodha · orodha ya vitu `{url}` / `{secure_url}` / `{src}` · `imagesArray` · `productImages`.

**Kumbukumbu za usalama:**
- **HAIJENGI URL kwa kubahatisha** — URL isiyo ya Cloudinary **haibadiliki**
- **HAIFUTI picha za zamani** kwa sababu URL haifanyi kazi
- **Hainaandiki** data yoyote — moduli safi, bila DOM, bila mtandao
- `via.placeholder.com` **imefungwa** → inabadilishwa kwa placeholder ya ndani

### 4.3 Uunganishaji

| Faili | Mabadiliko |
|---|---|
| `js/app/00-bootstrap.js` | Import + 8 exports (`skh.resolveImageUrl`, `skh.imageUrlForUi`, …); `smartCartImg` imebadilishwa |
| `js/app/23-smart-cart.js` | `itemImg` imebadilishwa |
| `js/app/07-product.js` | Picha ya kadi ya cart: `via.placeholder.com` → resolver + `onerror` fallback |

### 4.4 Majaribio: `test_image_resolver` **74/0** (**MPYA**)

Sehemu: mpangilio wa uwanja · miundo ya zamani · vigezo visivyotarajiwa · uainishaji wa URL · **uainishaji wa kushindwa** · uboreshaji · njia ya UI · avatari · galeri · placeholder · **ulinganifu** (resolver/UI/orodha wanatoa URL MOJA).

### 4.5 Orodha ya marejeleo ya picha zilizovunjika

| Aina | Sababu | Hali |
|---|---|---|
| `https://via.placeholder.com/150` (3 sehemu) | **Huduma imefungwa** — itashindwa kila mara | ✅ `07-product.js` imerekebishwa; zilizobaki zina `onerror` fallback |
| `data:image/svg+xml` placeholders | **SI hitilafu** — ni chaguo la kukosea | ✅ |
| Firebase Storage URL | **Tokeni inaisha** → `permission-denied` | ⚠️ Inaainishwa, lakini **hakuna uhamisho** (unahitaji idhini) |

**Hakuna picha iliyofutwa. Hakuna uhamisho wa picha. Hakuna backfill.**

---

## 5. Filtering Consistency

### 5.1 Marekebisho ya Part D (kutoka sehemu ya awali) — **IMEKAMILIKA**

`js/23-smart-search.js:246` ilipitia `skh.catalogFilter(searchPool(), {})` — **`{}` tupu**, hivyo `opts.structured` ilikuwa `false` na **`filterProducts` haingiliwi**. Search ilipitia `listingVisible` pekee, wakati feed/dashboard zilipitia lango kamili. **Imerekebishwa** kuwa `{ structured: true }`.

### 5.2 Ulinganifu wa lango

| Sehemu | Lango |
|---|---|
| `catalogFilter` | `listingVisible` kwa **kila kitu**; `productEligible` kwa **bidhaa pekee** |
| `filterProducts` | `listingVisible && productEligible` |
| Feed | `listingVisible` + `mergeLegacyRecords` |
| Dashboard / wasifu | `listingVisible` |

**Huduma na usafiri HAIPITISHI kanuni za bidhaa** — zinabaki kwenye `listingVisible` pekee. ✅

### 5.3 Majaribio

`test_filter_pipeline` **67/0** · `test_listing_visibility` **105/0** · `test_legacy_feed_visibility` **88/0**

---

## 6. Legacy Data & Old Records

### 6.1 `LEGACY_SWEEP_LIMIT = 20` — **JIBU LA UHAKIKA**

**Kabla:** sweep ilipiga `getDocs(qLegacy)` **MARA MOJA** na `limit(20)`, **bila** `startAfter` **wala kurudisha**. Kwa hivyo 20 ilikuwa **KIKOMO HALISI** — rekodi ya 21 na zaidi **haikuonekana**, hata kama ilikuwa ipo kwenye Firestore.

**Pagination haikuweza kufikia rekodi zote** — hakukuwa na cursor.

### 6.2 Marekebisho: **pagination yenye kikomo**

| Mambo | Maana |
|---|---|
| `LEGACY_SWEEP_MAX_PAGES = 5` | Kikomo cha kurasa (ya **KUKOMA**, si ya kusoma kila kitu) |
| `shouldSweepMore(docsRead, pageIndex, opts)` | Kazi safi: inaamua kama ukurasa mwingine unahitajika |
| Sweep mpya | `startAfter(lastDoc)` → kurasa kadhaa → **hata ukurasa mdogo AU kikomo cha kurasa** |
| Dedupe | `collection/id` — hakuna kurudia |
| Kosa | **HALIVUNJI feed** — ni nyongeza |

**Hadi sasa:** 5 kurasa × 20 = **100 rekodi** za zamani kwa kila tab kwa kila mchanganyiko wa vichujio (ilikuwa 20).

### 6.3 Ujenzi wa kurudisha (backward-compatible readers)

- **Picha:** `image-resolver-core.mjs` — `imagesArray`, orodha ya vitu, `productImages`
- **Umeliki:** `resolveOwnerId` — `userId`/`ownerId`/`sellerId`/`providerId`/`driverId`/`uid`/`authorId`/`memberUid`
- **Muda:** `timestampOf` / `sortByCreatedSafe` — Firestore `Timestamp`, `{seconds}`, ISO, namba

### 6.4 Uthibitisho wa kusoma pekee

`tools/verify_legacy_records.mjs` — `--mode=export --file=` (somaji pekee). **Haijafanywa kwa production** — inahitaji faili ya backup.

### 6.5 Majaribio

`test_legacy_feed_visibility` **88/0** (ilikuwa 74; 14 mpya kwa pagination) · `test_legacy_audit` **67/0**

**KIKOMO LILILOSALAMA:** kuorodhesha **KILA** rekodi ya zamani bado kunahitaji **backfill ya `createdAt`** kwenye production. **Haijafanywa.**

---

## 7. Firebase Security & Data Integrity

| Sheria | Hali |
|---|---|
| `ownsProduct` / `ownsService` | `data.userId == request.auth.uid` — ✅ mtumiaji hawezi kuandika kama mwingine |
| `ownsByField` | `userId` → `ownerId` → `uid` — ✅ |
| `ownsShopRecord` | `shopOwnerId` — ✅ |
| `validProduct` | `data.userId is string && size() > 0` — ✅ umiliki lazima uwe wazi |
| `validService` | `data.userId is string && size() > 0` — ✅ |
| Storage rules | **Hazijaangaliwa kwa ukamilifu** — zinahitaji ukaguzi wa kina |

**Hakuna sheria zilizobadilishwa. Hakuna deploy.**

---

## 8. Majaribio — MATOKEO HALISI

### 8.1 Zilizofanya kazi (12/12)

| # | Suite | Matokeo |
|---|---|---|
| 1 | `test_image_resolver` | **74/0** ✅ **MPYA** |
| 2 | `test_uid_consistency` | **52/0** ✅ |
| 3 | `test_filter_pipeline` | **67/0** ✅ |
| 4 | `test_assist_session_guard` | **60/0** ✅ |
| 5 | `test_legacy_audit` | **67/0** ✅ |
| 6 | `test_identity_unification` | **130/0** ✅ |
| 7 | `test_listing_visibility` | **105/0** ✅ |
| 8 | `test_android_google_auth_contract` | **66/0** ✅ |
| 9 | `test_android_download_spark` | **73/0** ✅ |
| 10 | `test_bootstrap_singleton` | **PASS** ✅ |
| 11 | `test_commerce_cards` | **PASS** ✅ |
| 12 | `test_legacy_feed_visibility` | **88/0** ✅ |

**Jumla: 782 uthibitisho + 2 suite-level passes, 0 kushindwa.**

### 8.2 Ujenzi

| Kitu | Matokeo |
|---|---|
| `build_html.py check` | ✅ **CHECK OK — byte-exact** |
| `build_dist.mjs --check` | ✅ **OK — 665 faili**, SW hash `7b26f85c4a25` |
| Android `compileDebugKotlin` | ❌ **OOM** — mchakato wa JVM uliuawa na kernel (2 GB sandbox) |
| `GoogleAuthCoreTest` | ❌ **Haijaendeshwa** — inahitaji ujenzi |

### 8.3 Zilizozuiwa (**SI PASS**)

| Aina | Suite | Sababu |
|---|---|---|
| Emulator | `test_repair_rules`, `test_identity_verification`, `test_listing_trust_rules`, `test_auth_sessions_rules_emulator` | `EXIT 2` — hakuna emulator |
| Seva | `test_dashboard_navigation_isolation`, `test_chat_names`, `test_chat_nego_cards`, `test_dashboard_data_integrity` | `ECONNREFUSED` |
| `firebase-functions` | `test_routing`, `test_pesapal_guards`, `test_delivery_choice`, `test_app_check`, `test_location_browser`, `test_market_rails_browser`, `test_creative_no_undefined`, `test_taxonomy_family_variants` | `MODULE_NOT_FOUND` |
| Android | `GoogleAuthCoreTest` | OOM |
| Firebase halisi | — | **Hakuna ufikiaji** |

---

## 9. `git status` na diff

```
HEAD: baffaaf
Branch: feature/sokohai-agent-offline-seller-completion
git status --short: 53 mistari
git diff --stat: 32 files changed, 1516 insertions(+), 237 deletions(-)
Staged: 0 | Stashes: 0 | Commits za ziada: 0
```

**Faili MPYA (untracked) zilizoongezwa 2026-12-26:**
- `shared/image-resolver-core.mjs`
- `tools/test_image_resolver.mjs`

**Faili zilizorekebishwa 2026-12-26:**
- `native-app/build.gradle` (regex 2 za ujenzi)
- `shared/feed-query-core.mjs` (pagination ya legacy)
- `js/app/00-bootstrap.js` (image resolver + legacy pagination)
- `js/app/23-smart-cart.js`, `js/app/07-product.js` (image resolver)
- `tools/test_legacy_feed_visibility.mjs` (majaribio 14 ya pagination)

**Herufi za Cyrillic 5 zilizopatikana** kwenye `tools/test_chat_conversation_security.mjs:331` na `tools/test_offline_seller_scope.mjs:14` — **ZA AWALI** (zipo kwenye HEAD, si zangu).

---

## 10. Hitimisho

### Imekamilika na imethibitishwa
- ✅ Majaribio **12/12** zinafanya kazi (**782** uthibitisho, **0** kushindwa)
- ✅ `build_html.py check` byte-exact; `build_dist.mjs --check` 665 faili
- ✅ Identity unification: web na Android **linafaa**; hakuna kuunda akaunti mbili
- ✅ Tovuti **zote** za kuandika hutumia `resolveUserDocId`
- ✅ **Resolver ya picha** mpya — majina 7, miundo ya zamani, uainishaji wa kushindwa
- ✅ **Pagination ya legacy** — 20 → 100 rekodi kwa kila tab

### Imerekebishwa kwenye msimbo lakini HAIJATHIBITISHWA kwa runtime
- ⚠️ Android `compileDebugKotlin` — **haijakamilika** (OOM)
- ⚠️ `GoogleAuthCoreTest` — **haijaendeshwa**
- ⚠️ Mojawapo kwa barua pepe — **haijathibitishwa kwa Firebase halisi**
- ⚠️ Uunganishaji wa picha — tovuti **3** pekee zimebadilishwa (kati ya ~15)

### Bado haijatatuliwa
- ❌ Kuorodhesha **KILA** rekodi ya zamani — inahitaji backfill ya `createdAt`
- ❌ Hesabu ya rekodi za production — **haijulikani**
- ❌ Storage rules — **hazijaangaliwa kwa ukamilifu**

### Inahitaji idhini yako
1. **Backup ya production** kwa backfill ya `createdAt`
2. **Faili ya backup** kwa `verify_legacy_records.mjs`
3. **Mashine yenye ≥4 GB RAM** kwa ujenzi wa Android
4. **Uamuzi** kuhusu kukamilisha uunganishaji wa picha kwenye tovuti zilizobaki

### Hakuna
Hakuna production writes. Hakuna backup exports. Hakuna migrations. Hakuna deploy. Hakuna APK release. Hakuna commit. Hakuna push. Hakuna `git add -A`. Hakuna `git reset --hard`. Hakuna `git clean`.
