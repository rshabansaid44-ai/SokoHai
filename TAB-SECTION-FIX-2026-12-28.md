# Tab & Section-Name Fix — 2026-12-28 (follow-up to forensic delivery 0de0e5e)

## Symptom (owner report)
Posts visible on **Home** only — on the **Bidhaa / Huduma / Usafiri** tabs there were
no posts, and section names had to match the real stored section names.

## Root causes found (all measured, read-only production census + real UI runs)

1. **Tab first page depended solely on a Firestore listener.**
   Home (`all`) loads with `getDocs`; tabs loaded their first page only from
   `onSnapshot(..., { includeMetadataChanges: true })`. Measured on the real
   build (headless Chromium, production Firebase): that listener subscribed
   and **never fired and never errored** (12–25 s windows, several variants),
   while `getDocs` on the identical query returned instantly. Result:
   Bidhaa showed only legacy (no-`createdAt`) rows, Huduma/Usafiri showed
   nothing (all their rows have `createdAt`), skeleton cleared after 9 s to a
   blank grid with stale Home rails on screen.

2. **Section/category names sent by the UI did not exist in the data.**
   - Usafiri chip sent `'Product'` — stored `supportedServices` values are
     `Passenger / Parcel / Parcels / Cargo` (form writes `Parcel`). The chip
     could never match (0 results always).
   - 86 of 92 eligible products carried `category` values with **no taxonomy
     mapping** (`Home` 27, `Electronics` 19, `Kielektroniki na Teknolojia` 8,
     …). Category chips resolved server-side to CAT ids whose `in` list never
     contained those stored values → empty category views.
   - 16 eligible products have **no `category` at all** → unreachable by any
     chip (`where category in [...]` never returns docs missing the field).

3. **Drivers composite index is not deployed.**
   `supportedServices + createdAt` exists in `firestore.indexes.json` but
   production returns `failed-precondition` for that query (verified with
   live `getDocs`). Every server-side drivers-section query (e.g. Cargo)
   failed. Other plan indexes (products `saleMode`/`category`, services
   `category`) **are** deployed and work.

## Fixes (code only — no production writes, no rules/index deployment, no backfill)

- **`js/app/00-bootstrap.js` (tab path in `loadMainFeed`):** first page is now
  also seeded with `getDocs` on the same query (race-guarded: skipped if the
  listener already delivered docs; listener kept for realtime). `applySnapshot`
  hoisted so seed and listener share one apply path. Seed/sweep failures paint
  the honest current state instead of leaving a blank grid.
- **`shared/feed-query-core.mjs`:** delivery-section alias groups
  (`Parcel = Parcels = Product(legacy)`, `Passenger` incl. category
  `"Usafiri wa Watu"`, `Cargo`, `Emergency = Express`) with
  `itemMatchesDeliverySection`. **All** drivers sections are now client-side
  filters (`clientSection`) over the plain ordered query — no composite index
  needed; loader's auto-more walks pages until the filtered count reaches the
  render limit. `CAT-44` (OTHER) is likewise client-filtered (`clientCategory`)
  so uncategorized products are reachable.
- **`shared/category-filter-core.mjs`:** empty `category` matches CAT-44.
- **`shared/taxonomy-legacy-mapping.js`** (+ regenerated projections via
  `tools/build_product_schema_bridge.mjs`): reviewed mappings for every
  category value actually stored in production (38 distinct values; orphans
  86 → 0 named values; verified chip-by-id counts == canonical counts).
- **`index.html`:** Usafiri chip now sends `'Parcel'` (label unchanged:
  "Kawaida (Parcels)"). `43-delivery-choice.js` accepts `parcel/parcels`.
- **Android assets** re-synced (658 files); verifier 12/12. No APK built
  (no Android SDK in this environment — run `tools/release_android.mjs` on
  the owner/CI machine as before).

## Verification (real UI, production data, read-only)

Headless Chromium against the rebuilt `dist`, clicking the real bottom-nav tabs:

| View | Before | After |
|---|---|---|
| Home | 104 rows (91p/4s/9d) | 104 ✓ |
| Bidhaa (Zote) | ordered docs 0 — newest 54 missing | seed docs 20, legacy 38, 20 cards, scroll pages to all 92 ✓ |
| Huduma (Zote) | blank (0) | 4 services ✓ |
| Usafiri (Zote) | blank (0) | 9 drivers ✓ |
| Usafiri chip Parcel | 0 (`Product`) | 5 (2× Parcel + 3× Parcels) ✓ |
| Usafiri chip Passenger | 0/index error | 3 (2× Passenger + 1× "Usafiri wa Watu") ✓ |
| Usafiri chip Cargo | 0 (index missing) | 2 ✓ |
| Usafiri chip Emergency | 0 | 0 with proper empty-state message (no such drivers in DB) ✓ |
| Bidhaa category CAT-09 | ~0–3 | 11 on first page, 28 total across pages ✓ |
| Bidhaa category CAT-44 | 1 | 17 (16 uncategorized + 1 mapped) ✓ |

## Tests

- `test_tab_section_alignment` (new): **46/46**
- `test_legacy_feed_visibility`: **94/94** (oracle updated to the new intended
  drivers rule, with rationale in-code; +6 assertions)
- `test_forensic_feed_persistence` 65/65 · `test_filter_pipeline` 67/67 ·
  `test_listing_visibility` 105/105 · `test_backfill_createdat_plan` 35/35 ·
  `test_home_ads_product_cards_contract` 45/45 ·
  `test_marketplace_stock_truth` 79/79 · `test_firebase_env` 34/34 ·
  Android assets verifier 12/12 · taxonomy bridge `--check` PASS ×3
- Pre-existing failures unchanged (verified against clean `0de0e5e`):
  `test_card_discovery` 56 pass / 11 fail; `test_chat_home_identity_contract`
  29 pass / 1 fail ("order group label rendered").

## Not done / owner notes

- **No push succeeded from this sandbox** (no GitHub credentials — same as the
  previous delivery; see transfer commands below). No deployment performed.
- Optional later: deploy `firestore:indexes` so the drivers composite index
  exists; the code no longer depends on it, so this is efficiency-only.
- Backfill of `createdAt` (38 legacy products) remains prepared-but-unrun,
  awaiting explicit owner approval (unchanged from forensic delivery).
- Bidhaa category/Zote first paint shows the first server page's eligible
  subset by design (20 docs/page); scrolling pages through all eligible rows.

---

## Addendum (same day, owner follow-up): cross-tab overlap (muingiliano) removed

Owner reported residual overlap: content from the previous tab bleeding into
the new tab. Measured on the fixed build (DOM audit per tab, incl. the
+0.4 s transition window):

- Settled states were already strict (grid + rails contained only the open
  tab's collection; Bidhaa scroll pagination reaches all 92 eligible).
- During the transition, Home/Bidhaa rails (`slider1`) and `_visibleFeedItems`
  still showed the previous tab's items on the new tab (e.g. 8 products
  visible on Huduma at +0.4 s), and `loadMarketSearchSignals().then(...)` could
  re-render the previous tab's items into the new tab's rails.

Fixes: `skh.clearMarketplaceSections()` clears/hides rails;
`updateApp`, `setServiceSection`, `setDeliverySection` and
`selectAdvancedCategory` clear `_visibleFeedItems` + rails **before** loading
the new feed; the signals callback refuses to render items whose collection
does not match the currently open tab. Re-audit: transition states now show
empty/hidden rails and empty visible-items; settled states unchanged.
Tests: alignment suite 51/51 (5 new muingiliano wiring assertions); all other
suites unchanged/green. Android assets re-synced (verifier 12/12).

**Deployment note (important):** all fixes (forensic + tab/section +
muingiliano) are committed locally (`bbeedc6` → addendum commits) and bundled,
but production still serves the old build until the owner pulls, pushes and
deploys. From an authenticated Windows clone at `c2eff2b`:
`git pull .\sokohai-forensic.bundle main` → `git push newgithub main` →
`firebase deploy --only hosting` (and rebuild the APK on a machine with the
Android SDK via `node tools/release_android.mjs`).

---

## Addendum 2 (same day): lazy-load buffer of 20 + visible "Inapakia" loading

Owner follow-up, verified on the local server (rebuilt `dist`, port 8080,
headless Chromium, production data):

Before this round, deep audit showed: (a) the "Inapakia bidhaa zaidi…"
spinner was removed ~420 ms after each lazy trigger regardless of whether
the page fetch had finished — in practice it was **never seen** on screen;
(b) on a fast jump to the bottom the viewport could sit over empty space
while the next page loaded, with the sentinel spinner below the fold.

Changes (`js/app/60-lazy-feed.js`, `js/app/00-bootstrap.js` sentinel paint):
- Pages remain **20 per fetch**; prefetch margin raised 900px → **1800px**, so
  the next page loads while ~20 posts are still ahead of the user (checked
  live: Bidhaa opens with 40 cards already loaded/buffered) and re-arms after
  every paint to keep the buffer filled.
- `is-loading` is now held **until the tab fetch actually finishes**
  (`checkLoading` polls `_tabFeed.loading`, up to ~15 s), instead of a fixed
  420 ms.
- A viewport-fixed pill (**"Inapakia bidhaa zaidi…"** + spinner, above the
  bottom nav) is shown whenever a tab page fetch is in flight — visible even
  after deep/fast scrolling where the grid-end sentinel is off-screen.
  Verified by screenshot mid-fetch on Bidhaa (fast jump + slow scroll);
  pill hides when the page lands.

Also re-verified this round on the local server: Mnada mode chip opens the
rules modal and filters after "NIMEELEWA, ENDELEA" (exactly 1 eligible auction
listing exists in DB); Huduma chips physical=2 / online=1; category strip
CAT-12 = 3; zero console errors. Tests: alignment 56/56, forensic 65/65,
legacy 94/94, filter 67/67, listing-visibility 105/105, home-ads 45/45,
stock-truth 79/79; Android verifier 12/12. Deployment note unchanged: fixes
are committed + bundled locally; production updates only after owner
pull → push → `firebase deploy --only hosting`.

## Addendum 3 — Owner: "loading state bado siion" (2026-12-28, follow-up)

**Sababu mbili zilizopatikana na kurekebishwa:**
1. **Local server haikuwa na cache headers** — `serve-dist.mjs` ilihudumia faili bila `Cache-Control`, hivyo browser ya mmiliki ingeweza kubakiza JS ya zamani (bila pill?) milele. Sasa server inatuma `Cache-Control: no-store, no-cache, must-revalidate` + `Pragma: no-cache` + `Expires: 0` kwa kila faili (imehakikishwa kwa curl: 200 + headers). Server ya kupima iliyokuwa ikitumika (PID ya zamani) ilisimamishwa na kuanzishwa upya — sasa inahudumia build ya sasa (`forcePill` ipo kwenye faili inayohudumiwa).
2. **Pill ilichelewa** — awali pill ilionekana tu baada ya check ya kwanza (420ms) — fetch ikimalizika haraka kuliko hapo, pill haikuonekana kabisa. Sasa kwenye trigger ya lazy-load ya tab, `markLoading(true, forcePill)` inaonyesha pill **mara moja** starti ya scroll-trigger, na inaficha pale fetch inapomalizika. Home haijabakiwi (pill ni ya tab feeds pekee).

**Uthibitisho (local dist :8080, browser mpya bila cache):** `tab_pill_immediate.mjs` — pill ilionekana `display:flex` wakati `tabLoading=true` (docs 40), screenshot `shot7_pill_immediate.png` inaonyesha "Inapakia bidhaa zaidi..." + spinner juu ya grid; baada ya settle pill imeficha (`display:none`), docs 60. Suites: alignment 57/57 (+1 mpya ya forcePill wiring), forensic 65/65, legacy-visibility 94/94, filter 67/67, listing 105/105, home-ads 45/45, Android 12/12 (assets synced).

**Komiti:** `27befd0` (fix + test), `d3c91f4` (Android sync). Bado haijatumwa GitHub/deploy — mmiliki: `git pull <bundle> main` → push → `firebase deploy --only hosting`. Kwenye Netlify/production, badilisha mara moja (hard refresh) mara moja baada ya deploy.

## Addendum 4 — 20 za juu kwanza + loading splash + posts zote kwenye UI (2026-12-28)

**Ombi la mmiliki:** posts 20 ziwe juu kwanza kisha lazy-load iendelee mtumiaji anapovuta (balance ya idadi); loading state ionekane na icon ya splash — si nafasi tupu — ili mtumiaji asidhani hakuna bidhaa zaidi; na posts zote zilizokuwa zimekosekana zionekane mbele kwenye UI.

**Marekebisho:**
1. **Margin 1800px → 900px** (`60-lazy-feed.js`): awali ukurasa wa pili ulipakiwa kupitia prefetch mara tu Bidhaa inapofunguka (40 badala ya 20). Sasa posts 20 za juu ndizo za kwanza; mtumiaji anapovuta, ukurasa unaofuata wa 20 unapakuliwa akiwa bado na ~900px ya maudhui mbele; MutationObserver hufyatuka upya baada ya kila paint — mzunguko unaendelea hadi posts zote.
2. **Loading splash mwisho wa grid** (`css/56-lazy-feed.css`): sentinel inapopakia inaonyesha block wazi (min-height 118px): spinner kubwa 44px inayozunguka na halo ya kijani inayopanuka (icon ya splash) + "Inapakia bidhaa zaidi…" kijani iliyokolea. Pill ya viewport inaendelea kubaki mtumiaji aliyeruka chini haraka. Spinner ya pill sasa pia inazunguka.
3. **Encoding:** maandishi ya sentinel yalikuwa na mojibake `zaidiâ€¦` — imebadilishwa kuwa `\u2026` (`00-bootstrap.js`).

**Uthibitisho wa browser (`tab_audit12.mjs` + `tab_audit12b.mjs`, dist :8080, viewport 420×900, 0 console errors):**
- Bidhaa mwanzo: kadi **20/20** (docs=20, hasMore=true) — si 40 tena. Ukurasa wa juu: `shot8_initial20.png`.
- Kuruka chini haraka wakati ukurasa unapakuliwa (mtandao ulipunguzwa kwa CDP throttle): sentinelLoading=true, spinner=44px ikiwa kwenye viewport, block height 123px, pill=flex — screenshot `shot8_loading_splash.png` inaonyesha splash + maandishi mwisho wa grid, si nafasi tupu. Baada ya settle: kadi 40, pill imeficha.
- Scroll polepole hadi mwisho: Bidhaa **92/92 unique** (docs 101, hasMore=false, sentinel imeondolewa); Huduma **4/4**; Usafiri **9/9** — posts zote zinazostahili zinaonekana kwenye UI, hakuna dupes.
- Suites: alignment 59/59 (+2 mpya za splash), forensic 65/65, legacy-visibility 94/94, filter 67/67, listing 105/105, home-ads 45/45, Android 12/12.

**Komiti:** (tazama git log) fix + test, Android sync, ripoti hii. Bado haijatumwa GitHub/deploy — mmiliki: `git pull <bundle> main` → push → `firebase deploy --only hosting`.
