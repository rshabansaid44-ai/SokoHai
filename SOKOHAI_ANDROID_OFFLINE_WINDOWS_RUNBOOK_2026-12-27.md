# SOKOHAI — Android Offline: Windows Build + Samsung A16 Verification Runbook

**Tarehe:** 2026-12-27 · **Toleo la runbook:** v7 (APK preservation fail-closed + E13 external-stub fidelity) · **Branch:** `integration/arena-repair-20261226` · **Offline changes zipo kwenye working tree (hazijacommit)**
**Kanuni:** Hakuna commit, hakuna push, hakuna deploy, hakuna uninstall/install otomatiki, hakuna kubadilisha production data. APK ya zamani `downloads\sokohai-1.0.1-2.apk` **haiguswi kamwe** (SHA-256 yake lazima ibaki `d57f11e908d248a3342145e296d10baa49f3b7b809d67362e793ef845a1b794c` — script inaithibitisha mwanzoni na mwishoni).

> Rekebisho: Sehemu ya §7 ya ripoti kuu imerekebishwa — mradi wa Android ni **root module yenyewe** (`native-app\` = app, hakuna `:app` subproject). Tasks: `:testDebugUnitTest`, `:assembleDebug`, `:assembleRelease`.

## Mkataba wa fail-fast wa script (soma kwanza)

`verify-android-offline.ps1` inatekeleza hatua hizi kwa utaratibu — **failure yoyote inasimamisha mara moja** (`STOP [...]`, exit **1**), na **FULL PASS inatolewa tu baada ya hatua zote zilizotangazwa kupita bila skips**:

| Step | Ni nini | Ukishindwa |
|---|---|---|
| 1 | Repo + baseline hash ya APK ya zamani (git exit codes checked) | STOP |
| 2 | Preflight: java 17+, node, npm, git, repo files, node_modules, sdkmanager + `platforms;android-36`, adb, aapt — **yote kabla ya build** | STOP |
| 3 | `npm run build:dist` | STOP |
| 4 | Asset sync (`tools\sync_android_web_assets.mjs`) | STOP |
| 5 | Expected asset set kutoka disk (case-sensitive/ordinal, `.gitkeep` imetengwa) | STOP |
| 6 | **`npm test`** — full JS suite (152 suites, incl. offline-persistence 32 checks; `--keep-going`, exit code gated) | STOP |
| 7 | **Kotlin TARGETED**: `MarketplaceOfflineStateTest` pekee | STOP |
| 8 | **Kotlin FULL suite**: `:testDebugUnitTest` (unit tests zote) | STOP |
| 9 | `:assembleDebug` (APK za zamani za debug dir zinafutwa kwanza) | STOP |
| 10 | APK moja tu kwenye debug output (0 au >1 = STOP) | STOP |
| 11 | Freshness: APK ni ya run hii (timestamp ≥ mwanzo wa build) | STOP |
| 12 | Assets: **ulinganisho kamili wa case-sensitive** — missing/extra/**duplicate ZIP entries** yoyote = STOP; `admin/`+`downloads/` = STOP | STOP |
| 13 | Aapt badging: package + **versionName + versionCode** dhidi ya matarajio | STOP |
| 14 | SHA-256 ya test APK (inachapishwa) + hash ya APK ya zamani tena | STOP |

Exit codes: `0` = FULL PASS · `1` = STOP · `2` = PARTIAL (skip imetumika — **si** PASS).
Skip semantics: `-SkipWebBuild` inaruka Steps 3, 4, 6; `-SkipGradle` inaruka 7, 8, 9. Skips zozote → PARTIAL. **Kumbuka hasa:** `-SkipGradle` **haithibitishi** kuwa APK ilijengwa kwenye run ya sasa (hakuna build iliyofanyika) — inaangalia tu kuwa APK ni mpya kuliko assets zilizo disk, na verdict **daima** ni PARTIAL. Freshness ya normal full run haidhoofishwi.

Ulinzi wa ndani wa script: `$ErrorActionPreference='Stop'` + `-ErrorAction Stop` kwenye cmdlets muhimu, kila external command inakaguliwa exit code mara moja, `Push-Location/Pop-Location` ndani ya `try/finally`. Script **hairudi kamwe wala haichapishi signing passwords** na haijengi release iliyosainiwa (debug tu; `SKH_RELEASE_*` haziguswi).

---

## 0. Kanuni za usalama

1. **APK mpya za test ni faili tofauti** — hudirisha kwenye `native-app\build\outputs\apk\debug\` (debug) au `\release\` (signed test). Kamwe usiandike juu ya `downloads\*.apk`. Script inafuta APK za **build-output dir tu** kabla ya build — kamwe `downloads\`. **Isipokuwa §6B:** signed-release flow HAIFUTI wala hawai-overwrite APK yoyote — ikikuta APK za zamani kwenye release dir inasimama **fail-closed** kabla ya build na kukuomba uzihifadhi mwenyewe kwenye backup location tofauti.
2. **`install -r` huhifadhi data lakini sahihi lazima ioane** — angalia §6. Kama signature haiwezi kuthibitishwa, mchakato **unasimama** — hakuna uninstall wala install ya kulazimisha.
3. **Uninstall = data yote inapotea** (login, cart, cache). Hairuhusiwi bila ruhusa yako.
4. **Credentials — uhalisia (soma vizuri):** SecureString huficha maandishi unapochapa na kulinda thamani kwenye kumbukumbu ya PowerShell — **hadi uipowageuza**. Ukiigeuza kuwa plaintext string au environment variable, ulinzi wa SecureString unaisha hapo: nywila itakuwepo kwenye kumbukumbu na environment block ya mchakato wa Gradle (pamoja na **daemon** inayoendelea kuishi — §6B inafunga daemon kwenye `finally`). Mchakato wowote unaoendeshwa na akaunti yako ya Windows unaweza kusoma environment variables zako. **Plaintext environment variable SI sawa na kuhifadhi password ndani ya SecureString**; usiitoe kama “salama”. Kanuni: session ya terminal tu, BSTR ya muda inafutwa kwa `ZeroFreeBSTR` na SecureString yenyewe inafanyiwa `Dispose()` baada ya conversion (§6B), kamwe usichapishe thamani, kamwe kuiweka kwenye faili/chat/screenshots, usafishe baada ya kazi (finally ya §6B inafanya kiotomatiki hata ukashindwa katikati).

---

## 1. Preflight kwa mkono (script inasimama kiotomatiki ukikosa chochote)

```powershell
java -version                  # lazima 17+ (Gradle 8.11.1 + AGP 8.9.1); $env:JAVA_HOME iangaliwe pia
node --version; npm --version  # lazima zipo
git --version                  # lazima ipo (script inasimama bila git)
Test-Path .\node_modules       # lazima True kwa npm test step; ukikosa: npm ci
```

```powershell
$env:ANDROID_HOME; $env:ANDROID_SDK_ROOT
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif (Test-Path "$env:LOCALAPPDATA\Android\Sdk") { "$env:LOCALAPPDATA\Android\Sdk" } else { "C:\Android\Sdk" }
& "$sdk\cmdline-tools\latest\bin\sdkmanager.bat" --list_installed | Select-String 'platforms;android-36|build-tools;|platform-tools'
& "$sdk\platform-tools\adb.exe" version
Get-ChildItem "$sdk\build-tools" -Directory | Sort-Object Name -Descending | Select-Object -First 1   # lazima kuwe na aapt.exe + apksigner.bat ndani
```

Ikiwa `android-36` haipo: `& "$sdk\cmdline-tools\latest\bin\sdkmanager.bat" "platforms;android-36" "build-tools;36.0.0" "platform-tools"` (jibu `y` kwa leseni).

> Kumbuka: `npm test` (Step 6) ina browser suites zinazohitaji Playwright Chromium. Ukikosa: `npx playwright install chromium` (bila hivyo suites hizo zinashindwa na script inasimama — tazama §9).

```powershell
cd <NJIA-YA-REPO>\SokoHai
git branch --show-current    # integration/arena-repair-20261226
git status --short           # mabadiliko ya offline yapo (hayajacommit) — USIYAONDOE
```

---

## 2. Web build + sync (Steps 3–4)

```powershell
npm run build:dist                        # STOP ikiwa exit != 0
node tools\sync_android_web_assets.mjs    # STOP ikiwa exit != 0; inatarajiwa: copied 652 files (19.69 MB) -> ...
```

---

## 3. Tabaka za majaribio — zimetenganishwa wazi (Steps 6–8)

| Tabaka | Amri | Kinachothibitishwa | Stop ikiwa |
|---|---|---|---|
| **npm test** (Step 6) | `npm test -- --keep-going` | Full JS suite (inventory ya `test:inventory`, 152 suites) incl. `test_offline_persistence.mjs` (32 checks: SW behaviour, Firestore persistence contracts, verifier contract) + browser suites | exit ≠ 0 |
| **Kotlin TARGETED** (Step 7) | `.\gradlew.bat :testDebugUnitTest --tests "com.sokohai.app.mobile.ui.screens.marketplace.MarketplaceOfflineStateTest"` | Offline interception logic pekee (bundled asset mapping, traversal/private rejection, MIME) | exit ≠ 0 |
| **Kotlin FULL** (Step 8) | `.\gradlew.bat :testDebugUnitTest` | Unit tests **zote** za mradi (targeted imejumuishwa) | exit ≠ 0 |

```powershell
npm test -- --keep-going
if ($LASTEXITCODE -ne 0) { throw 'STOP: npm test imeshindwa' }

cd .\native-app
.\gradlew.bat :testDebugUnitTest --tests "com.sokohai.app.mobile.ui.screens.marketplace.MarketplaceOfflineStateTest"
if ($LASTEXITCODE -ne 0) { throw 'STOP: targeted Kotlin tests zimeshindwa' }
.\gradlew.bat :testDebugUnitTest
if ($LASTEXITCODE -ne 0) { throw 'STOP: full Kotlin suite imeshindwa' }
cd ..
```

> Utaratibu wa script ni: build → sync → npm test → targeted → full → assembleDebug (Step 9). Ukifuata kwa mkono, fuata huo huo utaratibu. **-SkipGradle:** inaruka tabaka zote za Kotlin + build; APK iliyokuwepo inakaguliwa dhidi ya assets za sasa tu — **haithibitishi kuwa ilijengwa kwenye run hii**, na matokeo ni **PARTIAL daima** (script inachapisha WARN wazi kwenye Step 11).

---

## 4. Build ya debug APK (Step 9) + freshness (Steps 10–11)

```powershell
$debugDir = "native-app\build\outputs\apk\debug"
Get-ChildItem $debugDir -Filter *.apk -File -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item $_.FullName -Force }  # build output tu
$buildStart = Get-Date
cd .\native-app; .\gradlew.bat :assembleDebug; if ($LASTEXITCODE -ne 0) { throw 'STOP: assembleDebug imeshindwa' }; cd ..

$apks = @(Get-ChildItem $debugDir -Filter *.apk -File)
if ($apks.Count -ne 1) { throw "STOP: expected exactly 1 APK, found $($apks.Count): $($apks.Name -join ', ')" }
$apk = $apks[0]
if ($apk.LastWriteTime -lt $buildStart.AddSeconds(-2)) { throw 'STOP: APK ni ya zamani (stale) - si ya build hii' }
$apk.FullName; $apk.Length; $apk.LastWriteTime
```

---

## 5. Assets kamili + identity (Steps 12–14)

Ulinganisho wa mkono (script ni mamlaka — inafanya yote haya na inasimama kwenye tofauti yoyote):

```powershell
# Expected kutoka disk (case-sensitive/ordinal; .gitkeep imetengwa pande zote)
$assetsRoot = (Resolve-Path "native-app\src\main\assets\web").Path
$expected = New-Object 'System.Collections.Generic.Dictionary[string,bool]' ([System.StringComparer]::Ordinal)
Get-ChildItem $assetsRoot -Recurse -File -Force | ForEach-Object {
    $rel = $_.FullName.Substring($assetsRoot.Length).TrimStart('\','/') -replace '\\','/'
    if ($rel -ne '.gitkeep') { $expected["assets/web/$rel"] = $true }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($apk.FullName)
$actual = New-Object 'System.Collections.Generic.Dictionary[string,bool]' ([System.StringComparer]::Ordinal)
$dups = @()
foreach ($e in $zip.Entries) {
    $n = $e.FullName
    if ($n.EndsWith('/')) { continue }
    if ($n -eq 'assets/web/.gitkeep') { continue }
    if ($actual.ContainsKey($n)) { $dups += $n } else { $actual[$n] = $true }
}
$zip.Dispose()

"duplicates: $($dups.Count)"   # lazima 0
"missing:    $(@($expected.Keys | Where-Object { -not $actual.ContainsKey($_) }).Count)"   # lazima 0 (case-sensitive)
"extra:      $(@($actual.Keys | Where-Object { $_.StartsWith('assets/web/', [System.StringComparison]::Ordinal) -and -not $expected.ContainsKey($_) }).Count)"   # lazima 0
"private:    $(@($actual.Keys | Where-Object { $_.StartsWith('assets/web/admin/', [System.StringComparison]::OrdinalIgnoreCase) -or $_.StartsWith('assets/web/downloads/', [System.StringComparison]::OrdinalIgnoreCase) }).Count)"   # lazima 0
```

```powershell
$btDir = (Get-ChildItem "$sdk\build-tools" -Directory | Where-Object { $_.Name -match '^\d+(\.\d+){1,3}$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
$badge = & "$btDir\aapt.exe" dump badging $apk.FullName | Select-String '^package:'
$badge.Line -match "name='([^']+)' versionCode='(\d+)' versionName='([^']+)'" | Out-Null
$pkgName = $Matches[1]; $pkgCode = [int]$Matches[2]; $pkgVer = $Matches[3]
"package=$pkgName versionCode=$pkgCode versionName=$pkgVer"
# Debug inatarajiwa: com.sokohai.app / 1 / 1.0.0-debug (au env SKH_VERSION_* + "-debug")
Get-FileHash $apk.FullName -Algorithm SHA256
Get-FileHash .\downloads\sokohai-1.0.1-2.apk -Algorithm SHA256   # lazima: d57f11e908d248a3342145e296d10baa49f3b7b809d67362e793ef845a1b794c
```

---

## 6. Debug APK vs Signed Test Release APK — zimetenganishwa wazi

| Kipengele | **A. Debug APK** | **B. Signed test release APK** |
|---|---|---|
| Lengo | build + verification (script) | kipimo kwenye A16 na **data ya sasa** imehifadhiwa |
| Amri | `.\gradlew.bat :assembleDebug` | env vars (§6B) + `.\gradlew.bat :assembleRelease` |
| Output | `build\outputs\apk\debug\*.apk` | `build\outputs\apk\release\*.apk` (iliyosainiwa; epuka `*unsigned*`) |
| Sahihi | debug key ya PC | keystore ya mmiliki (session env vars — angalia §0.4) |
| versionName/Code | `1.0.0-debug` / `1` | kutoka env, mf. `1.0.2` / `3` |
| Install juu ya iliyopo | **Haifanyiki** (signature tofauti) → uninstall kwanza (data inapotea) | `adb install -r` **baada ya fingerprint + metadata kuthibitishwa** (§6B) |
| `verify-android-offline.ps1` | **Inajenga na kuithibitisha** | **Hajengi hii kamwe** na haigusi credentials — utaratibu wote wa mkono §6B |

**6A. Debug:** tumia script (§2–§5 hapo juu). Install ya debug inahitaji uninstall kwanza — **data inapotea, ruhusa yako kwanza**: `adb uninstall com.sokohai.app` kisha `adb install $apk.FullName`.

**6B. Signed test release — utaratibu wa mkono wenye walinzi (`try/finally` mzima; kila ukaguzi ukishindwa = STOP, hakuna install):**

Mahitaji ya awali: app **imesakinishwa tayari** kwenye A16 (vinginevyo fingerprint haiwezi kuthibitishwa → STOP), USB debugging imewashwa, na `$sdk` + `$btDir` vimewekwa kutoka §1/§5.

```powershell
# Ugeuzi wa SecureString: BSTR ya muda inafutwa (zero + free) kwenye finally ya function,
# na SecureString yenyewe inafanyiwa Dispose() mara baada ya conversion.
# Hii inalinda buffer ya muda TU — thamani ya plaintext kwenye env var bado ni plaintext (angalia §0.4).
function Convert-SecureToPlainOnce([Security.SecureString]$sec) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringUni($bstr) }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        if ($null -ne $sec) { $sec.Dispose() }
    }
}

# $nativeAppDir inatokana na repo root (endhesha block hii ukiwa kwenye repo root - angalia §1).
# Kamwe usitumie 'cd .\native-app' hapa: Push-Location/Pop-Location ndani ya try/finally hurudisha
# location hata build ikishindwa, na gradlew inaitwa kwa absolute path ($gradlewBat).
$repoRoot = (Resolve-Path -LiteralPath .).Path
$nativeAppDir = Join-Path $repoRoot 'native-app'
$gradlewBat = Join-Path $nativeAppDir 'gradlew.bat'
if (-not (Test-Path -LiteralPath $gradlewBat)) { throw "STOP: gradlew.bat haikupatikana: $gradlewBat" }

$buildStartB = Get-Date
$installedVerified = $false
try {
    # 1) Env vars za session TU. Nywila: Read-Host -AsSecureString -> Convert-SecureToPlainOnce.
    #    Kamwe usichapishe/faili/chat thamani zake (angalia §0.4).
    $env:SKH_VERSION_NAME = "1.0.2"
    $env:SKH_VERSION_CODE = "3"
    $env:SKH_RELEASE_STORE_FILE = "<NJIA-KAMILI-YA-KEYSTORE>"
    $env:SKH_RELEASE_KEY_ALIAS = "<ALIAS>"
    $env:SKH_RELEASE_STORE_PASSWORD = Convert-SecureToPlainOnce (Read-Host 'Keystore password (hidden)' -AsSecureString)
    $env:SKH_RELEASE_KEY_PASSWORD = Convert-SecureToPlainOnce (Read-Host 'Key password (hidden)' -AsSecureString)
    @{ STORE_FILE=[bool]$env:SKH_RELEASE_STORE_FILE; STORE_PASSWORD=[bool]$env:SKH_RELEASE_STORE_PASSWORD; KEY_ALIAS=[bool]$env:SKH_RELEASE_KEY_ALIAS; KEY_PASSWORD=[bool]$env:SKH_RELEASE_KEY_PASSWORD }  # booleans tu

    # 2) FAIL-CLOSED APK preservation check + build. HAKUNA APK inayotakiwa kufutwa au kuandikwa juu
    #    na utaratibu huu: ukikuta APK yoyote ya zamani kwenye release dir, signed build inasimamishwa
    #    KABLA haijaanza. Zihifadhi mwenyewe (kwa mkono) kwenye backup location tofauti, kisha endesha tena.
    #    Push-Location/Pop-Location ndani ya try/finally: location inarudishwa HATA kama build imeshindwa
    #    au cwd imebadilika katikati. Gradlew inaitwa kwa absolute path ($gradlewBat).
    $releaseDir = Join-Path $nativeAppDir 'build\outputs\apk\release'
    $existingReleaseApks = @(Get-ChildItem $releaseDir -Filter *.apk -File -ErrorAction SilentlyContinue)
    if ($existingReleaseApks.Count -gt 0) {
        throw "STOP: APK za zamani zipo kwenye $releaseDir - signed build imesimamishwa (fail-closed). Zihifadhi KWA MKONO kwenye backup location tofauti (usizifute, usizi-overwrite), kisha endesha tena. Zilizopo: $($existingReleaseApks.Name -join ', ')"
    }
    Push-Location $nativeAppDir
    try {
        & $gradlewBat :assembleRelease
        if ($LASTEXITCODE -ne 0) { throw 'STOP: assembleRelease imeshindwa' }
    } finally {
        Pop-Location
    }

    # 3) APK moja tu iliyosainiwa (si unsigned, si nyingi) + mpya ya build hii
    $all = @(Get-ChildItem $releaseDir -Filter *.apk -File)
    $signed = @($all | Where-Object { $_.Name -notlike '*unsigned*' })
    if ($signed.Count -ne 1) { throw "STOP: expected exactly 1 signed APK, found $($signed.Count) (all: $($all.Name -join ', '))" }
    $rel = $signed[0]
    if ($rel.LastWriteTime -lt $buildStartB.AddSeconds(-2)) { throw 'STOP: release APK ni stale (si ya build hii)' }

    # 4) Sahihi + identity dhidi ya env vars
    & "$btDir\apksigner.bat" verify $rel.FullName; if ($LASTEXITCODE -ne 0) { throw 'STOP: apksigner verify imeshindwa (unsigned/corrupt)' }
    $badgeR = & "$btDir\aapt.exe" dump badging $rel.FullName | Select-String '^package:'
    $badgeR.Line -match "name='([^']+)' versionCode='(\d+)' versionName='([^']+)'" | Out-Null
    $relPkg = $Matches[1]; $relCode = [int]$Matches[2]; $relVer = $Matches[3]
    if ($relPkg -ne 'com.sokohai.app') { throw "STOP: package mismatch: $relPkg" }
    if (-not $env:SKH_VERSION_CODE -or $relCode -ne [int]$env:SKH_VERSION_CODE) { throw "STOP: versionCode $relCode != SKH_VERSION_CODE '$env:SKH_VERSION_CODE'" }
    if (-not $env:SKH_VERSION_NAME -or $relVer -ne $env:SKH_VERSION_NAME) { throw "STOP: versionName $relVer != SKH_VERSION_NAME '$env:SKH_VERSION_NAME'" }

    # 5) Kubwa kuliko versionCode iliyopo kwenye simu
    $dumpLine = (& "$sdk\platform-tools\adb.exe" shell dumpsys package com.sokohai.app | Select-String 'versionCode=' | Select-Object -First 1).Line
    if ($dumpLine -notmatch 'versionCode=(\d+)') { throw 'STOP: com.sokohai.app haipatikani kwenye simu - haiwezi kuthibitishwa, hakuna install' }
    $installedCode = [int]$Matches[1]
    if ($relCode -le $installedCode) { throw "STOP: versionCode $relCode lazima iwe kubwa kuliko ya simuni ($installedCode)" }

    # 6) Fingerprint: test APK dhidi ya iliyopo simuni. Pulled base.apk iko ndani ya try/finally —
    #    inafutwa DAIMA (hata apksigner ikishindwa au mlinganisho ukashindwa).
    $fpLine = & "$btDir\apksigner.bat" verify --print-certs $rel.FullName | Select-String 'SHA-256 digest' | Select-Object -First 1
    if (-not $fpLine) { throw 'STOP: SHA-256 digest ya test APK haikupatikana' }
    $fpTest = (($fpLine.Line -replace '.*digest:\s*','') -replace ':','').Trim().ToUpper()

    $pmPath = ((& "$sdk\platform-tools\adb.exe" shell pm path com.sokohai.app | Select-Object -First 1) -join '').Trim()
    if ($pmPath -notmatch '^package:(/.+/base\.apk)$') { throw 'STOP: base.apk ya simu haikupatikana - signature haiwezi kuthibitishwa' }
    $installedBase = $Matches[1]
    $pulled = Join-Path $env:TEMP 'sokohai-installed-base.apk'
    try {
        & "$sdk\platform-tools\adb.exe" pull $installedBase $pulled | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'STOP: adb pull imeshindwa' }
        $fpLine2 = & "$btDir\apksigner.bat" verify --print-certs $pulled | Select-String 'SHA-256 digest' | Select-Object -First 1
        if ($LASTEXITCODE -ne 0) { throw 'STOP: apksigner ya base.apk ya simu imeshindwa' }
        if (-not $fpLine2) { throw 'STOP: SHA-256 digest ya simu haikupatikana' }
        $fpInstalled = (($fpLine2.Line -replace '.*digest:\s*','') -replace ':','').Trim().ToUpper()
    } finally {
        Remove-Item $pulled -Force -ErrorAction SilentlyContinue
    }
    if ($fpTest -ne $fpInstalled) { throw "STOP: SIGNATURE MISMATCH`n test APK: $fpTest`n installed: $fpInstalled`nHakuna install. Angalia SKH_RELEASE_* env vars." }

    # 7) Install — exit code inakaguliwa mara moja
    & "$sdk\platform-tools\adb.exe" install -r $rel.FullName
    if ($LASTEXITCODE -ne 0) { throw 'STOP: adb install -r imeshindwa (angalia output hapo juu)' }

    # 8) Baada ya install: hakiki metadata ya simu tena dhidi ya test APK kabla ya kudai mafanikio
    $dumpAfter = ((& "$sdk\platform-tools\adb.exe" shell dumpsys package com.sokohai.app 2>$null) -join "`n")
    if ($LASTEXITCODE -ne 0) { throw 'STOP: dumpsys baada ya install imeshindwa' }
    if ($dumpAfter -notmatch 'versionCode=(\d+)') { throw 'STOP: versionCode haikupatikana kwenye dumpsys baada ya install' }
    $afterCode = [int]$Matches[1]
    if ($dumpAfter -notmatch 'versionName=(\S+)') { throw 'STOP: versionName haikupatikana kwenye dumpsys baada ya install' }
    $afterVer = $Matches[1]
    if ($afterCode -ne $relCode -or $afterVer -ne $relVer) { throw "STOP: metadata ya simu hailingani na test APK (simu versionCode=$afterCode versionName=$afterVer; APK versionCode=$relCode versionName=$relVer). Usidai mafanikio." }
    $installedVerified = $true
    "INSTALL VERIFIED: $relPkg versionCode=$afterCode versionName=$afterVer (sasa iko kwenye simu)"
}
finally {
    # Usafi wa lazima — unafanya kazi hata kama hatua yoyote hapo juu imeshindwa, na HATA kama
    # build imeshindwa baada ya kuingia native-app na cwd imebadilika katikati:
    # 1) simamisha Gradle daemon (inabeba env ya build, pamoja na nywila) kwa absolute path.
    #    Push-Location $nativeAppDir inahakikisha location sahihi bila kujali tuliko sasa.
    #    MUHIMU: external command inayorudi nonzero HAITOI PowerShell exception (PS 5.1 na PS 7
    #    kwa default) — kwa hiyo $LASTEXITCODE inakaguliwa MARA MOJA baada ya --stop. Nonzero =
    #    daemon HAIKUTHIBITISHWA kusimama: warning inatolewa, hakuna madai ya mafanikio, na
    #    uwezekano kwamba daemon bado inabeba mazingira ya awali hauficheki.
    # 2) env cleanup iko kwenye NESTED finally yake, hivyo inaendelea HATA kama daemon stop imeshindwa.
    $stopExit = $null
    try {
        try {
            Push-Location $nativeAppDir -ErrorAction Stop
            try {
                & $gradlewBat --stop
                $stopExit = $LASTEXITCODE
            } finally { Pop-Location }
        } catch {
            Write-Warning "gradlew --stop imeshindwa (exception) - Gradle daemon HAIKUTHIBITISHWA kusimama; daemon inaweza bado kuwa na mazingira ya awali (ikiwemo SKH_RELEASE_* ya build hii): $($_.Exception.Message)"
        }
        if ($null -ne $stopExit -and $stopExit -ne 0) {
            Write-Warning "gradlew --stop imerudi exit code $stopExit - Gradle daemon HAIKUTHIBITISHWA kusimama; daemon inaweza bado kuwa na mazingira ya awali (ikiwemo SKH_RELEASE_* ya build hii). Ikiwa ni lazima iangalie/isimamishe mwenyewe (angalia §9). Usidai kuwa daemon imesimama."
        }
    } finally {
        Remove-Item Env:SKH_RELEASE_STORE_PASSWORD, Env:SKH_RELEASE_KEY_PASSWORD, Env:SKH_RELEASE_STORE_FILE, Env:SKH_RELEASE_KEY_ALIAS, Env:SKH_VERSION_NAME, Env:SKH_VERSION_CODE -ErrorAction SilentlyContinue
        Write-Host 'Cleanup: SKH_* env vars zimeondolewa kwenye session hii. (Hakuna madai kuwa daemon imesimama - angalia warning yoyote hapo juu.)'
    }
}
if (-not $installedVerified) { Write-Host 'INSTALL HAIJATHIBITISHWA (hatua imeshindwa) - angalia STOP hapo juu. Usidai mafanikio.' -ForegroundColor Yellow }
```

> Vidokezo: fingerprints ni public certificate hashes — salama kuchapisha. Ambiguous APK (>1 signed), unsigned, stale, version mismatch, signature mismatch, install failure, au post-install metadata mismatch yote = **STOP bila kudai mafanikio**. Hakuna `uninstall` wala force katika utaratibu huu. Kumbuka: `Ctrl+C` wakati wa prompt ya nywila inaweza kukwepa `finally` — ukikatiza, safisha mwenyewe: `& $gradlewBat --stop` (absolute path kutoka `$nativeAppDir` — hakuna `cd` inayohitajika) + `Remove-Item Env:SKH_RELEASE_STORE_PASSWORD, Env:SKH_RELEASE_KEY_PASSWORD, Env:SKH_RELEASE_STORE_FILE, Env:SKH_RELEASE_KEY_ALIAS, Env:SKH_VERSION_NAME, Env:SKH_VERSION_CODE -ErrorAction SilentlyContinue`.

**Amri za simu (kwa njia zote mbili):**
```powershell
& "$sdk\platform-tools\adb.exe" devices
& "$sdk\platform-tools\adb.exe" shell monkey -p com.sokohai.app -c android.intent.category.LAUNCHER 1
& "$sdk\platform-tools\adb.exe" shell cmd connectivity airplane-mode enable     # ON (fallback: tile)
& "$sdk\platform-tools\adb.exe" shell cmd connectivity airplane-mode disable    # OFF
& "$sdk\platform-tools\adb.exe" shell am force-stop com.sokohai.app             # = Settings > Force stop
```

---

## 7. Checklist ya Airplane Mode (Samsung A16)

Andika matokeo ya kila hatua. “Ikishindwa” peleka pamoja na toleo la APK (§5/§6B badging), screenshot, na hatua iliyoshindwa.

- [ ] **1. Online kwanza:** Fungua app, subiri sync ikamilike. Tembelea bidhaa 2–3 (details + picha), duka la muuzaji, profile yako, posts zilizohifadhiwa.
- [ ] **2. Online pia:** Ongeza bidhaa 1 kwenye cart. Anzisha draft (usiimalize). Tuma ujumbe 1 wa chat.
- [ ] **3. Zima mtandao:** Airplane Mode ON (§6 commands au tile).
- [ ] **4. Funga app kabisa:** Ondoa kwenye Recents. Fungua tena. **Inatarajiwa:** app inafunguka hadi marketplace yenye maudhui ya awali; banner ndogo ya “Nje ya mtandao” inawezekana — kurasa/buttons/navigation lazima zifanye kazi.
- [ ] **5. Maudhui ya offline:** Categories, bidhaa ulizozifungua online (details + picha zilizopakuliwa), profile, posts zilizohifadhiwa, duka ulilotembelea. *(Visivyowahi kupakiwa online haviwezi kuonekana offline — si faili.)*
- [ ] **6. Vitendo vya offline:** Hariri cart, hariri draft, tuma ujumbe wa chat, jaribu kuchapisha bidhaa. **Inatarajiwa:** vyote vinahifadhiwa kwenye kifaa (queue) — hakuna kupotea.
- [ ] **7. Force-stop:** `adb shell am force-stop com.sokohai.app`, fungua tena. **Inatarajiwa:** bado umeingia, cart/draft/queued vipo, cache bado.
- [ ] **8. Cold launch:** Ondoa kwenye Recents tena, fungua — sawa na 7.
- [ ] **9. Rudisha mtandao:** Airplane Mode OFF, subiri sync. **Inatarajiwa:** ujumbe na bidhaa vinaonekana **mara moja tu** (hakuna duplicates — hakikisha kwenye chat thread na dukani), cart/order sawa.
- [ ] **10. Marudio:** Zima/washa mtandao mara moja tena — hakuna data iliyopotea.

---

## 8. Uthibitisho wa ndani — points 7 na 8 + final security hardening (matokeo halisi)

### Pointi 7 (ripoti): Firestore persistence — init mara moja, fallback haifichi makosa
- `initializeFirestore(...)` call site **moja tu** (`js/` yote, 00-bootstrap.js:758); bootstrap module inapakuliwa mara moja; `lazy-firebase.js` ni adapter inayorejesha `skh.db`.
- Guard `if (!skh.db)`; `skh.firestoreCacheMode` inaonyesha hali; catch inalogi SDK error code + error kizima.
- Majaribio: node offline suite (32 checks, incl. verifier contract) **32/32**; `npm test` **152/152**.

### Pointi 8 (ripoti): WebView interception — traversal/private/unrelated yamezuiwa
- Helpers za Kotlin zimecompilea JVM (Kotlin 2.2.20) kutoka source halisi: vectors **43/43**.
- Ulinzi: GET tu · offline tu · trusted origin tu · traversal (plain/encoded/double-encoded/backslash/homoglyph) imekataliwa · private surfaces (case-insensitive) kamwe hazitumikwi · extension allowlist · `assets.open` ikishindwa → network fallback.

### Final security hardening v7 — majaribio (`test-verify-android-offline.ps1`, E1–E13)
Majaribio ya regression yenye **adb/gradle/apksigner zime-stub** (logic replicas za §6B; hakuna simu/APK halisi iliyoguswa):
- **E1** ZeroFreeBSTR + SecureString.Dispose(): round-trip sahihi, empty-string edge, `finally` yenye ZeroFreeBSTR ipo, na SecureString inafanyiwa Dispose baada ya conversion (kujaribu kuitumia tena kunatupa disposed-object error).
- **E2** Cleanup baada ya simulated Gradle failure: throw → daemon-stop + env vars zote zimeondolewa.
- **E3** Cleanup baada ya fingerprint mismatch: temp pulled APK imefutwa (inner finally) + env cleanup (outer finally).
- **E4** Temp APK cleanup wakati apksigner inashindwa: faili imefutwa.
- **E5** ADB install failure (stub exit 1): hakuna success claim + cleanup imefanya kazi.
- **E6** Install success + metadata mismatch (simu bado versionCode 2/1.0.1 vs APK 3/1.0.2): throw, hakuna claim, cleanup imefanya kazi.
- **E7** Install success + metadata matching: verified = true, na **cleanup bado inafanya kazi hata kwenye mafanikio**.
- **E8** Static contracts: script inaparswa bila makosa (Language.Parser), `-SkipGradle` provenance limit imesemwa wazi, PARTIAL (exit 2) ipo, Push/Pop + finally ipo, hakuna credential echo; runbook ina ZeroFreeBSTR+finally, `gradlew --stop`, `Remove-Item Env:SKH_...`, LASTEXITCODE baada ya install, fingerprint gate **kabla** ya `install -r`, pulled APK cleanup.
- **E9** Gradle build inashindwa BAADA ya kuingia native-app (na cwd kubadilika katikati): daemon stop inajaribiwa kwa absolute path sahihi (`$gradlewBat` kutoka `$nativeAppDir`), location inarudishwa, env vars zimeondolewa.
- **E10** Gradle `--stop` yenyewe inashindwa: env cleanup BADO inafanya kazi (nested finally) — daemon failure haizuii usafi wa credentials.
- **E11** Credential-leak detector: `Write-Output`/`Write-Host`/`Add-Content`/`Set-Clipboard`/`Tee-Object`/`Export-Csv` ya password env var inakataliwa (linarudisha namba za mistari, si thamani); matumizi halali yanaruhusiwa — uhamisho wa env var kwa build, `[bool]` casts, `Remove-Item Env:...`. Hakuna password halisi kwenye fixtures/output — dummy placeholders tu. (Hii inabadilisha assertion ya v4 iliyokuwa na `-or $true` — tautology imeondolewa.)
- **APK preservation (§6B, v7):** hakuna APK inayotakiwa kufutwa kwenye release dir. Zikikuta APK za zamani, signed build inasimamishwa **fail-closed** kabla ya build na mtumiaji anaombwa kuzihifadhi mwenyewe kwenye backup location tofauti. APK ya zamani `downloads\sokohai-1.0.1-2.apk` haiguswi kamwe (hash yake inathibitishwa na script mwanzoni na mwishoni).
- **E12** Build iliyofanikiwa: location inarudishwa kwenye mahali pa mwanzo, stop inaitwa kwa absolute path sahihi, na cleanup inafanya kazi pia.
- **E13** Daemon-stop exit code (path ya v6 iliyokuwa kimya): stub **executable halisi ya muda** (`.sh` Unix / `.bat` Windows, inaitwa kwa `&` kama external command, inafutwa kwenye finally ya E13) inarudi nonzero **bila** PowerShell exception — failure inatambuliwa kupitia `$LASTEXITCODE` kilichokaguliwa mara moja baada ya `--stop`, warning ya “HAIKUTHIBITISHWA kusimama” inatolewa, env cleanup bado inatekelezwa kwenye nested finally, na **hakuna false success claim** (ujumbe wa cleanup ni neutral; hauchani daemon imesimama).
- **Limitation ya majaribio haya:** stubs zinathibitisha control flow (cleanup/gating), si tabia halisi ya Gradle/adb/apksigner kwenye Windows — hiyo ni kipimo cha mkono §6B/§7. Script yenyewe (debug) imepitishwa pia kwa parser + smoke run ya awali (fail-fast, PASS sufuri).

---

## 9. Troubleshooting (maana ya kila STOP)

| STOP / dalili | Maana / suluhisho |
|---|---|
| `[preflight]` | Tool/file kinakosekana (Java/Node/npm/git/node_modules/SDK/platform/adb/aapt). Ujumbe una amri ya sdkmanager pale inapohitajika. Kwa npm test browser suites: `npx playwright install chromium`. |
| `[build:dist]` / `[sync]` | Web build au sync imeshindwa — angalia output, rekebisha, endesha tena. |
| `[npm-test]` | Full JS suite imeshindwa (angalia FAIL lines). Mara nyingi: node_modules missing (`npm ci`) au Playwright chromium missing. |
| `[unit-tests-targeted]` | `MarketplaceOfflineStateTest` imeshindwa — offline logic imebadilika vibaya; usiendelee ku-build. |
| `[unit-tests-full]` | Suite kamili ya Gradle imeshindwa (si tu offline tests). |
| `[gradle-build]` | assembleDebug imeshindwa (SDK/Java/dependencies — angalia Gradle output). |
| `[apk-locate]` | 0 au >1 APK kwenye debug dir — script inasimama badala ya kubahatisha. (Debug dir ni build output; safisha na uendelee.) |
| `[freshness]` | APK ni ya zamani iliyobaki. Endesha bila `-SkipGradle` (script inafuta za zamani kabla ya build). **-SkipGradle** yenyewe haiwezi kuthibitisha provenance ya run ya sasa — matokeo yake ni PARTIAL daima. |
| `[assets] duplicate` | APK ina duplicate ZIP entries — build/output yenye kasoro; jenga upya. |
| `[assets] missing/extra` | Bundle haioani na sync ya sasa (pamoja na **case mismatch**). Rudia §2 kisha build upya. |
| `[assets] private surface` | `admin/` au `downloads/` ndani ya APK — usitumie APK hiyo. |
| `[badging] mismatch` | package/versionName/versionCode haiendani na matarajio. Angalia `$env:SKH_VERSION_NAME/CODE` au tumia `-ExpectedVersionName`/`-ExpectedVersionCode`. |
| Exit **2** (PARTIAL) | Skip imetumika — si PASS. Endesha bila skips kwa uthibitisho kamili. |
| §6B `STOP: SIGNATURE MISMATCH` | Fingerprint ya test APK ≠ iliyopo simuni. Hakuna install iliyofanyika. Angalia `SKH_RELEASE_*` env vars (keystore/alias sahihi?) — usilazimishe. |
| §6B `STOP: ...haipatikani kwenye simu` | App haijasakinishwa kwenye simu — fingerprint haiwezi kuthibitishwa; utaratibu unasimama (hakuna install ya kubahatisha). |
| §6B `STOP: APK za zamani zipo kwenye ... (fail-closed)` | APK preservation: §6B inasimama **bila kufuta chochote**. Zihifadhi APK hizo kwa mkono kwenye backup location tofauti (nje ya build dir), thibitisha release dir haina `*.apk`, kisha endesha §6B tena. Kamwe usizifute/kuzi-overwrite kiotomatiki. |
| §6B `STOP: versionCode ... lazima iwe kubwa` | Ongeza `SKH_VERSION_CODE`. |
| §6B `STOP: adb install -r imeshindwa` | adb yenyewe imeshindwa (angalia output yake: USB/signature/version). Hakuna claim ya mafanikio; `finally` imesafisha env vars + daemon. |
| §6B `STOP: metadata ya simu hailingani...` | Install inaweza kuwa imetokea lakini simu inaonyesha versionCode/versionName tofauti na test APK — **usidai mafanikio**; angalia dumpsys + badging, usirudie bila sababu. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` (6A) | Debug signature ≠ release iliyopo — tarajiwa; tumia §6B au uninstall kwa ruhusa. |
| `adb devices` haioni simu | USB debugging, cable/port, ruhusa ya RSA simuni. |
| Gradle inapakua kwa muda mrefu mara ya kwanza | Kawaida (Gradle 8.11.1 + dependencies + wrapper). |
| Namba ya assets si 652 | Linganisha na namba ya sync §2 kwenye build yako. |

---

## 10. Baada ya kipimo — niletee

1. Mwisho wa output ya `verify-android-offline.ps1` (steps zote + FULL PASS/PARTIAL/STOP).
2. §6B: fingers prints zilizolingana (public data, salama) + versionCode ya simu → test, kama umetumia njia hiyo; na ujumbe wa `INSTALL VERIFIED` kama umeonekana.
3. Matokeo ya §7 hatua kwa hatua (PASS/FAIL + maelezo mafupi).
4. Ikishindwa popote: screenshot + hatua iliyoshindwa + (ikiwezekana) `adb logcat -d | Select-String 'Firestore persistent cache'`.

*Faili zinazohusiana: `verify-android-offline.ps1` (fail-fast verifier, Steps 1–14), `test-verify-android-offline.ps1` (regression tests za hardening, E1–E13), ripoti kuu `SOKOHAI_ANDROID_OFFLINE_RESTORE_REPORT_2026-12-27.md`.*
