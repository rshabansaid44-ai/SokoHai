# SOKOHAI — FULL FORENSIC INVESTIGATION, REPAIR, TESTING & DELIVERY REPORT
**Tarehe:** 2026-12-28 · **Repo:** `rshabansaid44-ai/SokoHai` · **Branch:** `main`
**Base iliyochunguzwa:** `c2eff2bcfb853387868eb5ee041c2580d02e5f92` (= GitHub `main` wakati wa kazi, imethibitishwa na `git ls-remote`)

---

## 1) Root causes zilizothibitishwa (code + production census)

Mfumo ulikuwa **ukificha rekodi, si kuzifuta**:

1. **Realtime replace:** tab feed `state.docs = snapshot.docs.slice()` — ukurasa wa kwanza (20) pekee; kurasa 2–5 zilizopakiwa zilifutwa UI na tukio lolote la snapshot.
2. **`skhFeedShowMore` imevunjika kimya:** `__normalizeFeedCollection` haikufafanuliwa popote (ReferenceError iliyomezwa) + clamp `Math.min(cur+20, have)`.
3. **Legacy sweep kikomo:** `orderBy("createdAt")` huwafuta wasio na `createdAt`; sweep ya awali = 5×20 = hati 100 za kwanza kwa jina (Home: `limit(20)` moja).
4. **Single-shot limits kila uso:** Home 100/30/30, seller 120, Discover 30/50, admin 50 (+fedha `limit 200` kama idadi), chat discovery 100/30/30, rails 60/40, route-match drivers 400, group products 100, search-token 60.
5. **Persistent cache `maxItems:120`** ilikuwa inakata baada ya restart.

**Uthibitisho wa production (read-only census, aggregate tu — `/home/user/forensic-2026-12-28/prod_*_census.output.txt`):**

| Collection | Jumla DB | Zenye createdAt | Bila createdAt |
|---|---|---|---|
| products | 139 | 101 | **38** |
| services | 4 | 4 | 0 |
| drivers | 9 | 9 | 0 |

Mgawanyo wa pamoja wa bidhaa 139 kwa `productEligible` (39-product-core.js): **47 intentional-hidden** (archived/draft-family — nia ya mwenyewe), **54 eligible+createdAt** (ndizo zilizokuwa zinaonekana kwa uhakika), **38 eligible-bila-createdAt** (ndizo zilizopotea — zote 38 hazina `status` pia; histogram: status absent=38). 54+38+47=139 ✓. Kumbuka: `publicationStatus` absent (89) **hupita** — `publicationStatus()` inarudisha `'published'` default; channels absent+online → marketplace ✓. Hivyo uhakika wa UI kabla ya fix: 54/92 za kustahili; baada ya fix (sweep ya kina): **92/92 zinazostahili zinafikiwa**, na baada ya backfill (kifungu 8): 92/92 hata kwa njia ya `orderBy` pekee.

## 2) Faili zilizorekebishwa (commits 3 za delivery)

| Commit | Faili |
|---|---|
| `d5cb693` Fix disappearing products/posts | `shared/feed-query-core.mjs`, `js/app/00-bootstrap.js`, `29-seller-store.js`, `75-discover-engine.js`, `106-chat-discovery-feed.js`, `123-home-layout.js`, `27-route-dispatch.js`, `122-group-soko-ui.js`, `js/admin/portal.js`, tests 2 |
| `9c6e594` Android assets sync | `native-app/src/main/assets/web/**` (faili 8 zimebadilika + shared modules 3 mpya: feed-query-core, assist-session-core, identity-core) |
| `ccbcf6c` Backfill tooling + verifier + test repair | `tools/audit_createdat.mjs`, `tools/backfill_createdat.mjs`, `tools/test_backfill_createdat_plan.mjs`, `tools/verify_android_assets.mjs`, `tools/test_listing_visibility.mjs` |

## 3) Kila fix → tatizo lililotatua

- **Tab feed rebuild** (`rebuildLoadedRange`, queued snapshots): realtime haiui kurasa zilizopakiwa; dirisha hujengwa upya kwa cursor, `hasMore` sahihi.
- **`state.more()` loop** hadi `renderLimit`: hakuna kurasa zilizorukwa wakati render-limit inaruka >20.
- **`skhFeedShowMore` → `nextRenderLimit` + `normalizeFeedCollectionName`**: hakuna ReferenceError/clamp; scroll huongeza kweli.
- **Sweep ya kina** (page 100, `Infinity` kurasa, matokeo ya sesheni kwa funguo ya tab): rekodi za zamani zote zinafikiwa; kurudi kwenye tab kusipotezi.
- **Home pagination** (`_homeFeedState` + `_homeLoadMore`): zaidi ya 100/30/30 za kwanzoni zinavutwa kwa cursor.
- **Cursor-exhaustive reads** (`collectAllPages` / local equivalents) kwenye search-augment, `getOwnedDocs` legacy, seller-store, Discover (+legacy sweep), chat discovery, home rails, route dispatch (drivers), group products (products), admin records (+ `getCountFromServer` aggregate counts): hakuna uso unaojikata kimya; vikomo vya usalama vinajulikana wazi (`truncated`/cap).
- **Persistent cache caps** 120/900k → 1000/4M.
- **Android assets sync** (njia rasmi ya release): bundle sasa ina modules zote — APK ya moja kwa moja kutoka assets za committed haivunjiki tena.
- **Backfill tooling** (dry-run default, patch-only, idempotent) — angalia §7.

Hakuna rules zilizobadilishwa; semantics za uandikaji (`addDoc`, `setDoc(clientId)` retry-only, `updateDoc` patch) zilikuwa sahihi na hazikuguswa.

## 4) Test results PASS/FAIL

| Suite | Matokeo | Maelezo |
|---|---|---|
| `test_forensic_feed_persistence` | **65/65 PASS** | T1–T12 (100→150, edit, mpya, kururu, kategoria, search, offline, realtime, restart, consistency, isolation) + wiring |
| `test_legacy_feed_visibility` | **88/88 PASS** | Mipaka ilisasishwa makusudi (20/5 → 100/Infinity) yenye sababu iliyorekodiwa |
| `test_filter_pipeline` | **67/67 PASS** | — |
| `test_listing_visibility` | **105/105 PASS** | Failures 2 za awali (zimehakikishwa c2eff2b safi: 103/2) — regexes zilisahihishwa kwa umbo halisi, dhamira ile ile |
| `test_backfill_createdat_plan` | **35/35 PASS** | Idempotency: round2 = 0 changes; seed 150 → ordered path 150/150 |
| `test_home_ads_product_cards_contract` | **45/45 PASS** | — |
| `test_marketplace_stock_truth` | **79/79 PASS** | — |
| `test_card_discovery` (jsdom) | 56 pass / **11 FAIL (pre-existing)** | Fails ziko **sawa kabisa kwenye c2eff2b** (56/11, imethibitishwa worktree safi): product-detail card rail/hero + comments-evidence UI/server. Hazihusiani na pagination fix; hazikufichwa |
| `verify_android_assets` | **12/12 PASS** | Static imports+re-exports zote zinapatikana (files 222); modules 11 muhimu byte-identical web↔assets |

**Jumla zinazohusiana na kazi hii: PASS zote. Failures pekee: 11 za card-discovery za awali (pre-existing).**

## 5) Build na APK

- `node tools/build_dist.mjs --minify --check` → **OK** (672 files; CSS skeleton verified).
- `node tools/build_seo.mjs --out dist` → **OK** (source=firestore, rawListings=143 — inaendana na census 139+4; publicListings=60 baada ya vichujio vya SEO).
- `node tools/build_dist.mjs` (canonical ya Android) + `sync_android_web_assets.mjs` → **OK** (658 files, 19.81MB; backup ya assets za awali: `native-app/build/sync-web-assets-backups/web-1798429320307-2113`).
- **APK build: haiwezekani kwenye sandbox** — hakuna Android SDK (`ANDROID_HOME` unset, hakuna SDK dir). Assets zimehakikishwa badala yake (12/12). Endesha `node tools/release_android.mjs` kwenye mashine yenye SDK kuthibitisha APK.

## 6) Production data audit status

- **Census read-only imefanyika** (njia ya umma ya repo — REST field-masked, aggregate tu, bila mikataba ya ndani): products 139 (101/38), services 4/4, drivers 9/9; joint buckets 47/54/38. Faili: `forensic-2026-12-28/prod_createdat_census.output.txt`, `prod_eligibility_census.output.txt`, `prod_joint_census.output.txt`.
- Audit script rasmi (`tools/audit_createdat.mjs`, Admin SDK + ADC, write-guarded) ipo tayari — guards zake zimejaribiwa (exit 2 bila flags/ADC, kabla ya client). Endesha na mmiliki baada ya `npm i` ya functions/.

## 7) Backfill status

- **Scripts zimeandaliwa na kupimwa; HAZIJAENDESHWA kwenye production** (kama ilivyoagizwa). Dry-run ndiyo default (writes zinakatazwa kwa monkey-patch); apply inahitaji `--apply --allow-production-write --project` + backup kwanza (mpango kamili wa backup/rollback kwenye header ya `tools/audit_createdat.mjs`).
- Thamani: `updatedAt` (38 legacy products kwa census hazina `updatedAt` wala `status` — kwa hivyo chanzo kitakuwa Firestore `createTime` kupitia Admin SDK; plan logic inashughulikia hilo, na skip-unfixable bila kutunga tarehe).
- Baada ya idhini yako: (1) `npm i` functions/, (2) dry-run na `--report plan.json`, (3) export backup, (4) `--apply`, (5) re-audit + re-plan (lazima 0).

## 8) Commit hashes, remote, push verification

- Base: `c2eff2bc` → **`d5cb693`** (pagination/realtime/cache fix) → **`9c6e594`** (Android assets) → **`ccbcf6c`** (backfill tooling/tests) → ripoti hii (HEAD, angalia `git log`).
- Remote: **`newgithub`** = `https://github.com/rshabansaid44-ai/SokoHai.git` (imewekwa na kuthibitishwa `git remote -v`).
- **Push ilijaribiwa na IKASHINDWA:** `fatal: could not read Username for 'https://github.com': terminal prompts disabled` (sandbox haina GitHub credentials, SSH keys, wala credential helper). **Si madai ya mafanikio.**
- Uhakiki wa remote: `git ls-remote` → bado `c2eff2bcfb853387868eb5ee041c2580d02e5f92` (HEAD ya GitHub haijabadilika).
- Kwa mmiliki: `git push newgithub main` kutoka clone hii baada ya kuweka credentials, **au** tumia bundle/patch: `forensic-2026-12-28/sokohai-forensic.bundle` (incremental `^c2eff2b main`) / `fix.patch`. Hakuna force push iliyotumika.

## 9) Kazi iliyobaki na sababu

1. **Push (wewe/credentials)** — sandbox haina auth; angalia §8.
2. **Backfill ya production** — inahitaji idhini yako ya wazi + backup (scripts tayari, §7). Census inaonyesha hati 38 za bidhaa zitakazoguswa.
3. **APK build kamili** — inahitaji Android SDK (release_android.mjs).
4. **Emulator/browser suites zilizosalia** (playwright/Firebase emulators hazikupatikana hapa): `test_search_index_emulator`, `*_browser` (feed_tabs_rating, waterfall, search_seo, nk.) — endesha baada ya push au kwenye CI.
5. **Failures 11 za `test_card_discovery`** — pre-existing kwenye c2eff2b (product-detail UI), nje ya upeo wa tatizo hili; zinahitaji kazi tofauti.
6. **Group money tables** (`capital` 100, `proposals/purchases` 60 kwenye 122-group-soko-ui) bado zina mipaka ya mara moja — uamuzi wa bidhaa unahitajika (ledger kubwa), bidhaa za group zimesharekebishwa.
7. **`product-schema-pilots/refinements.mjs`** — optional overlays ambazo hazijawahi ku-commitwa (degraded mode kwa makusudi kwenye bridge); bado ni blocker wa taxonomy uliojitangaza wenyewe.
8. **Gharama ya reads:** sweep ya kina husoma vichujio mara moja kwa sesheni (na kuhifadhi kwenye kumbukumbu). Backfill (2) itapunguza hitaji hilo.

## 10) Usalama

Hakuna credentials/API keys/service-account JSON/passwords/tokens kwenye code, ripoti hii, au commits (tools zote zinatumia ADC ya mmiliki au emulator; census ilitumia config ya umma iliyopo kwenye repo na haikuchapisha ufunguo wowote). Hakuna production writes, hakuna backfill iliyoendeshwa, hakuna rules/deployment changes, hakuna force push/reset/clean. Uncommitted/untracked nyingine hazijafutwa (node_modules ya majaribio ya jsdom ni gitignored; dist ni gitignored; evidence yote iko `forensic-2026-12-28/`).
