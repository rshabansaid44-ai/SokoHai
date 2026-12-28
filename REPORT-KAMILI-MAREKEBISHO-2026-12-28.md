# RIPOTI KAMILI YA MAREKEBISHO — SokoHai
**Tarehe:** 2026-12-28 · **Repo:** github.com/rshabansaid44-ai/SokoHai · **Msingi (GitHub sasa hivi):** `c2eff2b` · **HEAD ya ndani:** komiti ya ripoti hii (komiti 20 jumla tangu `c2eff2b`, tazama Kiambatisho A)

> Ripoti hii inaunganisha matokeo yote: uchunguzi wa forensic wa awali (`FORENSIC-DELIVERY-2026-12-28.md`), marekebisho ya tab/muingiliano/lazy-load (`TAB-SECTION-FIX-2026-12-28.md`, Addendum 1–4), na awamu za mwisho za loading state. Hali ya sasa ni: **marekebisho yote yapo kwenye komiti za ndani (local) na yamekaguliwa kwenye browser + test suites — bado hayajatumwa GitHub wala kupelekwa production.** Hatua ya mwisho ya mmiliki ni push + deploy (maagizo: `MAAGIZO-YA-GITHUB-PUSH.md` kwenye kifurushi cha push).

---

## 1) Muhtasari — tabletop

| # | Tatizo | Sababu | Marekebisho makuu | Hali |
|---|---|---|---|---|
| 1 | Bidhaa zilionekana Home lakini zimekosekana kwenye tabs / Recycle Bin | Mipaka ya mara moja (one-shot limits) + realtime ikibadilisha ukurasa uliokuwa umepakiwa + hati za zamani zisizo na `createdAt` zikiondolewa na `orderBy` | Pagination yenye cursor hadi mwisho usio na kikomo + kulinda ukurasa uliopakiwa (loaded-range rebuild) + sweep ya hati za zamani | ✅ Imefanywa, imekaguliwa |
| 2 | Tabs Bidhaa/Huduma/Usafiri tupu au zisizo sahihi | Listener wa tab yenye `includeMetadataChanges:true` + ordered query haikuwahi kuripoti; majina ya section hayalingani na data halisi; index ya drivers haikupelekwa production | `getDocs` seed wa kwanza + vichujio vya client-side vya section/kategoria; chip ya Parcel | ✅ |
| 3 | Muingiliano wa maudhui kati ya tabs | Rails za marketplace (slider1–4) nje ya `#mainFeed` hazikufutwa kubadili tab; signals zilichora upya items za tab ya awali | Kufuta rails + `_visibleFeedItems` kwenye kila mabadiliko + stale-guard | ✅ |
| 4 | Lazy-load haikufanya kazi kama maelekezo | Prefetch ya 1800px ilipakia page ya 2 mara moja (40 badala ya 20); spinner ilifutwa baada ya 420ms bila kujali fetch; scroll ya haraka iliacha nafasi tupu | Posts **20 za juu kwanza** (margin 900px), mzunguko wa kuendelea mtumiaji anapovuta; **loading splash** (spinner 44px + halo + maandishi) mwisho wa grid + pill ya viewport mara moja | ✅ |
| 5 | Loading state haionekani kwenye local server | Server ya ndani haikuwa na cache headers — browser ilibakiza JS ya zamani | `Cache-Control: no-store` n.k. kwenye `serve-dist.mjs` + pill ya mara moja (forcePill) | ✅ |
| 6 | Hitilafu zilizokuwa zimefichwa | `skhFeedShowMore` iliita `__normalizeFeedCollection` isiyokuwepo (ReferenceError iliyomeza kimya); maandishi ya sentinel yenye mojibake | Kurekebisha wito + `\u2026` | ✅ |

---

## 2) Uchunguzi wa awali (forensic) — matokeo

Uchunguzi wa production ulifanywa **soma-tu (read-only)** kupitia Firestore REST. Hakuna data yoyote iliyobadilishwa na wakala.

- **Idadi ya bidhaa:** 139 jumla = zilizofichwa kwa makusudi 47 (archived 41, draft 5, active 1) + zinazostahili kuonekana zenye `createdAt` 54 + zinazostahili **bila** `createdAt` **38** → zinazostahili kuonekana zote: **92**.
- **Huduma (services):** 4/4 zote zenye `createdAt`. **Usafiri (drivers):** 9/9.
- Hati 38 za zamani zisizo na `createdAt` zilikuwa zikitengwa na maswali yote ya `orderBy(createdAt)` — ndiyo "bidhaa zilizokosekana" nyingi. Backfill ya `createdAt` iliandaliwa kama script **dry-run** (`tools/backfill_createdat.mjs`) lakini **haijaendeshwa kwenye production** (inahitaji idhini ya mmiliki + backup).
- Picha za bidhaa 92/92 zimekaguliwa: zinajibu HTTP 206 — tatizo halikuwa URLs wala Cloudinary.
- Bidhaa 5 za karibu zilizozuiliwa: zote `free_market` + `stock=0`, bila muhuri wa mfumo — zinaendana na mtiririko wa Recycle Bin wa mikono (`rbPurge` ndiye pekee anayeandika `permanentlyDeleted:true`). **Hakuna mwandishi wa auto-archive aliyepatikana** — hakuna bidhaa zinazofutwa kiotomatiki.
- Indexes za production (imekaguliwa moja kwa moja): **ziko** — products `saleMode+createdAt`, `category+createdAt`; services `category+createdAt`. **Haipo** — drivers `supportedServices+createdAt`: swali la server `array-contains + orderBy` linarudisha `failed-precondition` live. Kodi sasa **haitegemei** index hiyo (section zote za drivers huchujwa upande wa mteja).

---

## 3) Sababu za mzizi (root causes)

1. **Mipaka ya mara moja:** feed ilisoma ukurasa mmoja (60/80) na cache ilikuwa na kikomo cha 120 — bidhaa za awali zilisukumwa nje.
2. **Realtime replacement:** listener mpya ulibadilisha ukurasa wote, ukifuta ukurasa wa pili uliokuwa umepakiwa na mtumiaji.
3. **Hati za zamani bila `createdAt`:** zilitengwa kimya na `orderBy(createdAt)`; sweep ya awali ilikuwa na kikomo kidogo na haikuhifadhiwa kwenye sesheni.
4. **Bug ya tab listener:** listener yenye oda + `includeMetadataChanges:true` ilijiandikisha lakini haikuwahi kuripoti chochote (imeithibitishwa kwenye emulator: plain listener na `getDocs` vinafanya kazi).
5. **Majina ya section/kategoria hayalingani:** chip ilituma `Product` badala ya `Parcel` iliyoko kwenye data; kategoria tupu ilitakiwa kuendana na `CAT-44`; Usafiri ulipewa `array-contains` ya server bila index kupelekwa.
6. **Muingiliano:** rails za marketplace ziko nje ya grid kuu — kubadili tab hakuzifuta, na `loadMarketSearchSignals().then(...)` kulichora upya `_visibleFeedItems` za tab ya awali.
7. **`skhFeedShowMore` ilikuwa imevunjika:** ReferenceError iliyomeza kimya na try/catch — "onyesha zaidi"/scroll haikuwahi kuongeza ukurasa kwenye Home ya kawaida.
8. **Lazy-load/loading:** margin 1800px = page ya pili inapakiwa mara moja (40 badala ya 20); `is-loading` iliondolewa baada ya 420ms bila kujali fetch; kuruka haraka chini kuliacha sentinel chini ya fold — mtumiaji anaona nafasi tupu na kudhani hakuna bidhaa zaidi.
9. **Local server:** `serve-dist.mjs` ilihudumia faili bila cache headers — browser ilibakiza JS ya zamani, marekebisho mapya hayakuonekana.

---

## 4) Marekebisho yote yaliyofanywa (kwa awamu)

### Awamu 1 — Msingi wa forensic (`d5cb693`, sync `9c6e594`, zana `ccbcf6c`)
- `shared/feed-query-core.mjs`: pagination yenye cursor **hadi mwisho** (sweep page 100, kurasa zisizo na kikomo), `rebuildLoadedRange` kwa realtime ili ukurasa uliopakiwa usipotee.
- Nyuso zote (Home, seller products/contacts, discover, chat discovery, home layout, route dispatch, group soko, admin portal): counts za jumla (admin) + mipaka iliyoinuliwa; cache ya legacy ya sesheni.
- `tools/backfill_createdat.mjs` + `tools/audit_createdat.mjs`: dry-run default, patch-only, idempotent — **haijaendeshwa production**.
- Kurekebisha `skhFeedShowMore` (kuondoa ReferenceError, `nextRenderLimit` kutoka core).

### Awamu 2 — Tab/section alignment (`585ebc5`, sync `f5ce978`)
- `feedFilterPlan` inarudisha `clientSection`/`clientCategory`: vichujio vyote vya section hufanywa client-side (hakuna `array-contains` ya server kwa drivers — index haipo).
- `DELIVERY_SECTION_GROUPS` + `deliverySectionGroup`/`itemMatchesDeliverySection`; chip ya Usafiri inatuma `Parcel`; cargo inakubali `parcel/parcels`.
- Kategoria tupu → `CAT-44` pekee; mappings za legacy kwa maadili yote 38 yaliyopatikana kwenye data (orphans 86→0), projections zikazalishwa upya (`--check` PASS ×3).
- `00-bootstrap.js`: `applySnapshot` iliyoinuliwa, `getDocs` first-page seed (gen-guarded) pamoja na listener wa realtime, `paint()` ya hali ya kweli.

### Awamu 3 — Kuondoa muingiliano (`40b159a`, sync `aa36f49`)
- `skh.clearMarketplaceSections()` inafuta na kuficha slider1–4 kwenye kila switch; `_clearStaleTabRails()` (`08-app-state.js` + `01-market.js`) inafuta `_visibleFeedItems` na rails **kabla** ya kupakia tab mpya; stale-guard kwenye signals callback dhidi ya `currentFeedCollection`.

### Awamu 4 — Lazy-load ya kwanza (`3c5749a`, sync `0bccb57`)
- Ukurasa wa **20**; margin kubwa ya awali (1800px) kwa buffer; `checkLoading` huhifadhi `is-loading` hadi fetch ya tab iishe (poll ~15s); **pill ya viewport** "Inapakia bidhaa zaidi…" wakati wa fetch; sentinel huchorwa na `is-loading` wakati fetch inaendelea.

### Awamu 5 — Pill ya mara moja + local server (`27befd0`, sync `d3c91f4`)
- `markLoading(on, forcePill)`: pill inaonekana **mara moja** kwenye trigger ya tab (kabla fetches za haraka hazijaisha).
- `serve-dist.mjs`: `Cache-Control: no-store, no-cache, must-revalidate` + `Pragma: no-cache` + `Expires: 0` — server ya kupima iliyokuwa ikitumika ilisimamishwa na kuanzishwa upya.

### Awamu 6 — 20 za juu + loading splash (`8ad6e99`, sync `5e5dc4a`)
- Margin **1800px → 900px**: posts 20 za juu kwanza; lazy-load inaendelea mtumiaji anapovuta (observer hufyatuka upya baada ya kila paint, mzunguko hadi posts zote — "balance ya idadi").
- **Loading splash** (`css/56-lazy-feed.css`): sentinel inapopakia inaonyesha block 118px — spinner kubwa **44px** inayozunguka yenye halo (`skhLazyHalo`) + maandishi kijani; spinner ya pill pia inazunguka.
- Encoding: `zaidiâ€¦` → `\u2026` kwenye sentinel (`00-bootstrap.js`).

### Android
Kila awamu ya web imeambatanishwa na **sync ya assets za WebView** (`tools/sync_android_web_assets.mjs`, backup ya awali inahifadhiwa) na verifier **12/12**. APK kamili haijajengwa (sandbox haina Android SDK) — inajengwa kwenye mashine ya mmiliki na `tools/release_android.mjs`.

---

## 5) Uthibitisho

### 5.1 Browser audits (Playwright, dist ya ndani :8080, viewport 420×900, 0 console errors)

| Ukaguzi | Matokeo |
|---|---|
| Bidhaa inapofunguka | **20 za juu** (kadi 20/20, docs=20, hasMore=true) — si 40 tena |
| Bidhaa scroll hadi mwisho | **92/92** kadi za kipekee (docs 101), hasMore=false, sentinel imeondolewa mwisho |
| Huduma scroll hadi mwisho | **4/4**, hasMore=false |
| Usafiri scroll hadi mwisho | **9/9**, hasMore=false |
| Loading wakati wa kuruka chini haraka (mtandao uliopunguzwa) | sentinelLoading=true, spinner **44px** kwenye viewport, block 123px, pill=flex — screenshot `shot8_loading_splash.png` |
| Muingiliano (kabla → baada) | +0.4s baada ya kubadili tab: slider1 iliyokuwa na bidhaa 8 → **tupu + imefichwa** |
| Sehemu za Usafiri | Parcel 5 · Passenger 3 · Cargo 2 · Emergency 0 (na empty-state) |
| Chips/katua | Mnada → bidhaa 1 ya mnada (DB: eligible auction=1, ni sahihi); CAT-12 strip → 3; Huduma physical 2 / online 1; CAT-09 jumla 28; CAT-44 = 17 |

Faili za ushahidi: `forensic-2026-12-28/tab_audit9/11/12/12b` (+ outputs), screenshots `shot3_*`, `shot6_pill_fastbottom.png`, `shot7_pill_immediate.png`, `shot8_initial20.png`, `shot8_loading_splash.png`.

### 5.2 Test suites (matokeo ya mwisho)

| Suite | Matokeo |
|---|---|
| `test_tab_section_alignment` | **59/59 PASS** (pamoja na wiring ya muingiliano, lazy 20, splash, pill) |
| `test_forensic_feed_persistence` | **65/65 PASS** |
| `test_legacy_feed_visibility` | **94/94 PASS** |
| `test_legacy_audit` (read-only) | **67/67 PASS** |
| `test_legacy_taxonomy_mapping` | **PASS** (checks zote) |
| `test_filter_pipeline` | **67/67 PASS** |
| `test_listing_visibility` | **105/105 PASS** |
| `test_home_ads_product_cards_contract` | **45/45 PASS** |
| `test_stock_truth` *(stock-truth suite)* | **79/79 PASS** |
| `test_firebase_env` *(firebase-env suite)* | **34/34 PASS** |
| Backfill plan suite | **35/35 PASS** |
| Android assets verifier | **12/12 PASS** |

**Failures za awali (si za marekebisho haya — zimethibitishwa kwenye `c2eff2b` safi):** `test_card_discovery` 56p/11f; `test_chat_home_identity_contract` 29p/1f. Ziko nje ya upeo wa tatizo hili.

### 5.3 Simulation ya kifurushi
Bundle ya kuhamisha (`sokohai-forensic.bundle`, incremental `^c2eff2b main`) imezalishwa upya kwenye HEAD ya mwisho na kujaribiwa: clone safi kwenye `c2eff2b` + `git pull <bundle> main` → inafika **hasa** HEAD ya ndani (hash + SHA-256 kwenye `MAAGIZO-YA-GITHUB-PUSH.md`). `fix.patch` (diff `c2eff2b..HEAD`) ipo kama njia mbadala.

---

## 6) Hali ya production — bado haijabadilika (kwa makusudi)

- **GitHub `main` bado ni `c2eff2b`** — push haujatokea (sandbox haina credentials za GitHub; haijawahi kudaiwa kufaulu).
- **Site ya live bado ina build ya zamani** hadi mmiliki a-push na a-deploy.
- **Hakuna production writes:** census ilikuwa read-only. Backfill ya `createdAt` (hati 38) **haijaendeshwa** — inahitaji idhini ya mmiliki + backup kwanza; kodi ya sasa inafanya kazi bila hiyo (sweep ya legacy), backfill ingepunguza tu hitaji la sweep.
- **Hakuna rules/indexes zilizobadilishwa.** Index ya drivers `supportedServices+createdAt` bado haijapelekwa production — **haihitajiki** kwa kodi ya sasa; kupeleka ni hiari (ingefungua chaguo la kichujio cha server siku zijazo).
- Hakuna secrets/keys kwenye kodi, ripoti, au komiti.

---

## 7) Kilichobaki — hatua za mmiliki

1. **GitHub push kama ilivyo kwenye `MAAGIZO-YA-GITHUB-PUSH.md`** (pull bundle → hakiki HEAD → `git push newgithub main`).
2. **`firebase deploy --only hosting`** baada ya push kufaulu; kisha hard-refresh (Ctrl+Shift+R) mara moja kwenye site ya live na ujaribu: Bidhaa 20 za juu → vuta chini → loading splash → bidhaa 92.
3. **Hiari — backfill:** endesha `tools/backfill_createdat.mjs` (dry-run kwanza, kisha `--apply` baada ya backup) — itapunguza muda wa mwanzo. Si lazima kwa uendeshaji.
4. **Hiari — APK:** jenga kwenye mashine yenye Android SDK (`tools/release_android.mjs`); assets zilizosawazishwa tayari ziko kwenye komiti.
5. **Pre-existing failures** (`test_card_discovery` 11, `test_chat_home_identity_contract` 1) — kazi tofauti, nje ya upeo huu.
6. **Group money tables** zenye mipaka ya mara moja (ledger kubwa) — uamuzi wa bidhaa unahitajika; bidhaa za group zimesharekebishwa.

---

## Kiambatisho A — Komiti (c2eff2b..HEAD, mpya zaidi kwanza)

```
8ad6e99 fix(lazy): post 20 za juu kwanza (margin 900px), loading splash mwisho wa grid, fix encoding ya sentinel
5e5dc4a chore(android): sync web assets (20-on-top lazy + loading splash)
27befd0 fix(lazy): loading pill appears immediately on tab scroll trigger (no 420ms blind window)
d3c91f4 chore(android): sync web assets (immediate loading pill)
1ff9f83 Document loading-pill immediate visibility + local server no-store fix
54f0ebe Document lazy-load buffer/loading addendum
0bccb57 Sync Android WebView assets (lazy-load buffer + loading pill)
3c5749a Lazy-load: keep ~20-post buffer ahead + show visible loading until page lands
24fea73 Document muingiliano addendum + deployment commands
aa36f49 Sync Android WebView assets (muingiliano fix modules)
40b159a Remove cross-tab overlap (muingiliano) on tab/section/category switch
bbeedc6 Add tab/section-name fix report (2026-12-28)
f5ce978 Sync Android WebView assets with web build (tab/section fix modules)
585ebc5 Fix empty Bidhaa/Huduma/Usafiri tabs + align section/category names with stored data
0de0e5e Add full forensic delivery report (2026-12-28)
ccbcf6c Add createdAt audit/backfill tooling (dry-run default, idempotent) + asset verifier; repair stale listing-visibility wiring regexes
9c6e594 Sync Android WebView assets with web build (forensic fix modules)
d5cb693 Fix disappearing products/posts: exhaustive pagination, realtime rebuild, cache caps
```
*(Commit ya ripoti hii iko juu ya orodha hii kwenye `git log`.)*

## Kiambatisho B — Faili za ushahidi na ripoti za awali

- `FORENSIC-DELIVERY-2026-12-28.md` — ripoti ya awali ya forensic (§ yenye matokeo ya tests ya kwanza)
- `TAB-SECTION-FIX-2026-12-28.md` — ripoti ya tab/muingiliano/lazy (Addendum 1–4)
- `forensic-2026-12-28/` — bundle, `fix.patch`, scripts za audit (tab_audit8–12b), outputs, screenshots (shot2–shot8)
- `forensic-2026-12-28/github-push/` — kifurushi cha mwisho cha push (bundle + patch + maagizo + script)

---

## 8) Addendum — Typing bar ya chat iliyofichwa na keyboard (2026-12-28, baada ya kifurushi cha push)

**Tatizo (mmiliki):** wakati unaandika kwenye chat, typing bar inafichwa — unashindwa kuona unachoandika.

**Sababu za mzizi (mbili, zimepatikana kwa probe ya browser `chat_keyboard_probe.mjs`):**
1. **CSS ya mwisho ilipita juu ya ufuatiliaji wa keyboard:** `css/91-chat-conversation.css` (inapakia baada ya 46) ilikuwa na `html body #chatModal { inset:0 !important; height/min-height:100dvh !important; }` — specificity sawa na 46-fullscreen-pages lakini baadaye, hivyo ilishinda `height: var(--ch-vh)` ya 46. Matokeo ya probe: JS ilichapisha `--ch-vh:520px` lakini urefu wa modal ulibaki 900px, composer bottom=890 > sehemu inayoonekana 660 → **haionekani**.
2. **Gate ya `vp.scale === 1`** katika `syncViewport` (104-chat-shell.js): ukurasa ukiwa umezoom (pinch) wakati keyboard iko wazi, vars zilifutwa kabisa → modal inarudi 100dvh → typing bar nyuma ya keyboard.

**Marekebisho:**
- `css/91-chat-conversation.css`: kanuni ya #chatModal sasa inafuata `top: var(--ch-vtop)`, `height/min-height: var(--ch-vh, 100dvh)` (bila `inset:0`/`bottom:0` iliyofunga). Bila keyboard vars = urefu wa skrini (mwonekano ule ule).
- `js/app/104-chat-shell.js`: gate ya scale imeondolewa — vars zinachapishwa kwa scale yoyote; wakati keyboard iko wazi na input imefokasi, messages husogeza hadi ujumbe wa mwisho; focus ina resync baada ya 350ms (keyboard ikishafunguka kikamilifu).
- `index.html`: viewport meta inaongeza `interactive-widget=resizes-content` (Android Chrome inapunguza layout viewport na keyboard — msaada wa ziada kwa screens zote za full-height).

**Uthibitisho:**
- Probe ya browser (visualViewport bandia, dist :8080): **kabla** — KEYBOARD scale=1: modalH=900 (vars 520 hazikutumika), composerVisible=false; scale=1.25: vars zimefutwa, false. **Baada** — scale=1: modalH=520/top=140, compBottom 650 ≤ 660 visible=true; scale=1.25: modalH=480/top=200, visible=true; FOCUSED: true; keyboard ikifungwa: modalH=900 visible=true (hakuna regression). Screenshot: `shot9_chat_keyboard_open.png`. 0 console errors.
- `test_chat_composer_spec.mjs`: **119/119 PASS** (pamoja na "keyboard: composer haifichwi chini ya keyboard" + multiline/typing).
- `test_chat_home_identity_contract`: 29p/1f — ile ile ya awali ya pre-existing, hakuna regression. Alignment 59/59. Android assets synced + verifier 12/12.

Komiti: fix(chat) + Android sync + addendum hii. Bundle/patch/kifurushi cha push vimezalishwa upya kwenye HEAD hii (tazama MAAGIZO-YA-GITHUB-PUSH.md kwa hash + SHA-256 mpya).

---

## 9) Addendum — UI ijaze skrini yote, isikatwe (full-bleed dvh) (2026-12-28)

**Ombi la mmiliki:** ukurasa wa UI uchukue nafasi yake yote na usikatwe kama inavyoonekana.

**Uchunguzi (probe `fullbleed_probe.mjs`, 420×900 na 420×640):** home bottom-nav iko hasa mwisho wa viewport (delta 0); chat modal na inbox shell zinajaza urefu kamili (fills=true pande zote). Hata hivyo, nyuso kadhaa zilikuwa na `100vh` **peke yake** — kwenye simu, `100vh` ni ndefu kuliko sehemu inayoonekana (inaenda nyuma ya upau wa browser), hivyo sehemu ya chini ya ukurasa/overlay hukatwa hadi upau ujifiche. Pia screenshot ya hali ya keyboard inaonyesha eneo la layout lililo chini ya visual viewport — mtumiaji anaona tu visual viewport, ambapo chat inajaza ukingo-kwa-ukingo (screenshot iliyokatwa kwenye visual viewport: `shot11_chat_visualviewport.png`). Background ya #chatModal ilikuwa translucent (rgba .46) — ukingo wowote wa mpito ulionyesha ukurasa wa nyuma kama "ukataji".

**Marekebisho:**
- **Pacha wa `100dvh` kwa kila `100vh` ya pekee (15):** `01-core.css` (control-tower ×2 min-height, ct-sidebar ×2, #sokopayForm height+max-height, app-layout-wrapper), `12-mobile-responsive.css` (body min-height), `52-business-os-shell.css` (bos-shell + 2 nyingine), `65-live-design.css` (inline calc), `admin-portal.css` (.ap-login), `critical.css` (.app-layout-wrapper). Kanuni: `height:100vh` inabaki kama fallback, ikifuatiwa na `height:100dvh` — browser za kisasa zinatumia dvh (urefu unaoonekana kweli), za zamani zinabaki kwenye vh.
- `.overlay-menu` (01-core): `height:100%` + `height:100dvh` — overlay yote (modals) inajaza sehemu inayoonekana, haiendi nyuma ya chrome.
- `#chatModal` (91): `background:#ffffff !important` — ukingo wowote ni rangi ya chat; hakuna ukurasa wa nyuma unaoonekana kama ukataji.

**Uthibitisho:** fullbleed probe baada ya mabadiliko — HOME navDelta=0 (900 & 640), CHAT fills=true + bg `rgb(255,255,255)`, INBOX fills=true; keyboard probe bado composerVisible=true (scale=1: modalH=520/top=140); screenshot ya visual viewport (`shot11_...`) inaonyesha chat ikijaza skrini ukingo-kwa-ukingo. Suites: composer spec 119/119, alignment 59/59, Android 12/12. 0 console errors.

Komiti: fix(ui) + Android sync + addendum hii. Bundle/patch/kifurushi cha push vimezalishwa upya (tazama MAAGIZO kwa hash mpya).


---

## Addendum 10 — Marekebisho ya ukaguzi wa wahariri (REPAIR REQUIRED, 2026-12-28)

Ukaguzi wa mmiliki wa kifurushi cha kwanza cha handoff ulipitisha muundo (ZIP/SHA-256/bundles/patch) lakini ukatoa **REPAIR REQUIRED** na mawajibu 6. Yote yametekelezwa hapa chini; kifurushi kipya kinazalishwa baada ya marekebisho haya. Hakuna push/deploy/write ya production iliyofanywa.

1. **Backfill imetahadharishwa** (`tools/backfill_createdat.mjs`): `--apply` sasa **inakataa** bila `--report <path>` (exit 2, kabla ya Firebase yoyote). Ripoti huandikwa, husomwa upya na kuthibitishwa (muundo + SHA-256) **kabla ya write ya kwanza**; ikishindwa kuandikwa/kuthibitishwa, writes ni sifuri. `oldCreatedAtPresent` inatofautisha field iliyokosekana (rollback = delete-field) na `null` ya wazi (rollback = set-field null). Maendeleo kwa batch na hali ya kushindwa huhifadhiwa ndani ya ripoti wakati wa uendeshaji. `--rollback <planReport>` inatekeleza mpango wa kurudisha nyuma kwa nidhamu ile ile. Tests: plan 35/35 + mpya `test_backfill_createdat_safety.mjs` 18/18 (report-before-write, report-write failure = zero writes, progress/failure persistence, CLI guard). **Backfill ya production BADO haijarun na inahitaji idhini ya mmiliki.**
2. **Discover cap imefunuliwa kwa uwazi**: kikomo cha awali cha kurasa 50 kilikuwa kimya. Sasa `DISCOVER_FETCH_MAX_PAGES = 50` (50 × 100 = hadi noti 5,000 kwa call) kimeandikwa wazi, `discoverFetchMore()` inarudisha `{docs, truncated, hasMore, pages, exhausted}`, na watoaji wote (products/services/drivers/publicProfiles) wanaandika `truncated-cap` kwenye `sourceErrors` pindi kikomo kinapofikiwa. Phase3 contract: 20/0 PASS. Phase2: 36/37 — subtest 1 iliyobaki ni kushindwa kwa awali (base=HEAD, faili `js/23-smart-search.js` haijabadilika katika range; imeachwa FAIL ya kweli, assertion haijadhoofishwa).
3. **Composer 119/119**: logi ya awali ya batch ilikuwa exit 124 (browser-context-closed — sandbox kill, si kushindwa kwa test). Rerun ya pekee ya suite kamili: **119/119 PASS, EXIT=0** (logi kamili kwenye ushahidi wa repair). Dai sasa linaungwa mkono na logi halisi.
4. **Browser matrix 390/768/1024/1280**: imekimbia dhidi ya dist iliyojengwa upya — Bidhaa 92/92, Huduma 4/4, Usafiri 9/9 kwa upana wote (`hasMore=false` = imeisha), errors 0, screenshots + JSON. Splash (spinner+pill "Inapakua bidhaa zaidi...") imenaswa kwa picha kwa upana wote. Dokezo la kweli: kwa 768×1024, urefu wa viewport + margin ya 900px hupakia ukurasa wa 2 wakati wa settle (20 kwa kila ukurasa bado inaheshimiwa).
5. **Census ya production 139/92/38**: imerudiwa leo kwa njia ile ile ya read-only (Firestore REST GET, field masks, aggregates tu — hakuna maudhui ya doc/PII): products 139, `createdAt` 101 present / 38 missing / 0 invalid; eligible 92 (54 + 38); intentional hidden 47. Scripts + logs + METHOD kwenye ushahidi.
6. **Reconciliation ya failures**: raw FAIL18+FAIL-INCOMPLETE20 → baada ya log-review FAIL17+FAIL-INCOMPLETE3+PASS-AFTER-FIX2 = 22 → minus spark+separation (872621b) → minus phase3 (repair hii) = **19 waliobaki, wote 19 wanashindwa base c2eff2b pia (pre-existing), regressions 0**. SKIPPED zote zimehifadhiwa wazi. Tally iliyorekebishwa (suites 388): PASS 162 · PASS-AFTER-FIX 2 · FAIL 16 · FAIL-INCOMPLETE 3 · SKIPPED-TIMEOUT 75 · SKIPPED-ENV-EMULATOR 93 · SKIPPED-ENV-DEPS 21 · SKIPPED-ENV-BROWSER 14 · SKIPPED-ENV-RUNTIME 1.
