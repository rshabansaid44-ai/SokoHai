<#
.SYNOPSIS
    SokoHai Android offline verification for Windows - FAIL-FAST edition (final hardening).
.DESCRIPTION
    Steps (each one must pass; the first failure stops the script immediately):
      1 Repo + old-APK baseline hash        8 Kotlin FULL unit suite (:testDebugUnitTest)
      2 Preflight: ALL required tools       9 Gradle :assembleDebug (stale APKs removed first)
      3 npm run build:dist                 10 Exactly one debug APK found
      4 Asset sync (tools/sync_...mjs)     11 Freshness: APK from THIS run only
      5 Expected asset set from disk       12 Exact assets/web comparison (case-sensitive,
      6 npm test (full JS suite)               duplicates, missing, extra, private surfaces)
      7 Kotlin TARGETED offline tests      13 aapt badging: package/versionName/versionCode
      (MarketplaceOfflineStateTest)        14 SHA-256 hashes (test APK + old APK re-check)

    FAIL-FAST CONTRACT (no false PASS):
      * $ErrorActionPreference = 'Stop' plus explicit -ErrorAction Stop on critical
        cmdlets, so important non-terminating errors cannot pass silently.
      * EVERY external command's exit code is checked immediately after it runs
        (java, node, npm, git, sdkmanager, adb, build:dist, sync, npm test, gradle,
        aapt). Push-Location/Pop-Location are protected by try/finally.
      * Stale APKs in the debug output folder are deleted BEFORE the Gradle build and
        the result's timestamp must be >= this run's build start: a leftover APK from
        an earlier build can never be verified as fresh. Exception: with -SkipGradle
        nothing is built in this run, so current-run provenance cannot be proven -
        only post-asset freshness is checked and the verdict stays PARTIAL.
      * assets/web inside the APK must equal the current sync output EXACTLY:
        case-sensitive (ordinal) keys, no missing, no extra, no duplicate ZIP
        entries, and no admin/ or downloads/ (blocked case-insensitively).
        The .gitkeep placeholder is excluded from both sets (dotfile packaging varies).
      * FULL PASS is printed only when every announced step passed in this run with
        no skips. -SkipWebBuild / -SkipGradle => PARTIAL (exit 2), never PASS.
      * Signing passwords are NEVER read or printed by this script. It builds the
        debug APK only and does not touch SKH_RELEASE_* variables at all.
      * Non-destructive: no install, no uninstall, no writes outside build outputs
        (dist/, native-app\build, native-app\src\main\assets\web) via the normal flow.
        The old release APK downloads\sokohai-1.0.1-2.apk is only ever read (hash).
.PARAMETER RepoPath
    SokoHai repo root. Default: <scriptdir>\SokoHai if present, else <scriptdir>.
.PARAMETER SdkPath
    Android SDK path. Default: $env:ANDROID_HOME, $env:ANDROID_SDK_ROOT,
    %LOCALAPPDATA%\Android\Sdk, or C:\Android\Sdk (first that exists).
.PARAMETER ExpectedVersionName
    Expected debug versionName (base + "-debug"). Default: $env:SKH_VERSION_NAME or
    1.0.0, plus "-debug" (mirrors native-app build.gradle defaults).
.PARAMETER ExpectedVersionCode
    Expected debug versionCode. Default: $env:SKH_VERSION_CODE or 1. 0 = auto.
.PARAMETER SkipWebBuild
    Skip build:dist + sync + npm test (verdict becomes PARTIAL).
.PARAMETER SkipGradle
    Skip targeted+full Kotlin tests and assembleDebug; verifies the single existing
    debug APK against the on-disk assets. IMPORTANT: this cannot prove the APK was
    built in the current run (nothing was built) - only post-asset freshness is
    checked, and the verdict is capped at PARTIAL (never FULL PASS).
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\verify-android-offline.ps1
.NOTES
    Exit codes: 0 = FULL PASS, 1 = STOP (a check failed), 2 = PARTIAL (skips used).
    Companion: SOKOHAI_ANDROID_OFFLINE_WINDOWS_RUNBOOK_2026-12-27.md.
#>
param(
    [string]$RepoPath,
    [string]$SdkPath,
    [string]$ExpectedVersionName,
    [int]$ExpectedVersionCode = 0,
    [switch]$SkipWebBuild,
    [switch]$SkipGradle
)

# Stop on first error by default; probes below explicitly opt out with
# -ErrorAction SilentlyContinue where a miss is handled by design.
$ErrorActionPreference = 'Stop'
$script:StepNum = 0
$script:OldApk = $null
$script:ExpectedOldHash = 'd57f11e908d248a3342145e296d10baa49f3b7b809d67362e793ef845a1b794c'

function Step([string]$Title) {
    $script:StepNum = $script:StepNum + 1
    Write-Host "`n=== Step $script:StepNum : $Title ===" -ForegroundColor Cyan
}
function Info([string]$Msg) { Write-Host "  ..   $Msg" }
function Ok([string]$Msg) { Write-Host "  OK   $Msg" -ForegroundColor Green }
function Stop-With([string]$Where, [string]$Msg) {
    Write-Host "`nSTOP [$Where] $Msg" -ForegroundColor Red
    Write-Host 'Fail-fast: script stopped. NO PASS issued. Fix the cause above and rerun.' -ForegroundColor Red
    exit 1
}
function Test-OldApk([string]$Phase) {
    if (-not $script:OldApk -or -not (Test-Path $script:OldApk)) {
        Stop-With $Phase "old release APK missing: $($script:OldApk)"
    }
    $h = (Get-FileHash $script:OldApk -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    if ($h -ne $script:ExpectedOldHash) {
        Stop-With $Phase "OLD APK HASH CHANGED: $h (expected $($script:ExpectedOldHash))"
    }
    Ok "old APK unchanged ($h)"
}

try {

# ---------------------------------------------------------------- Step 1: repo + baseline
if (-not $RepoPath) {
    $cand = Join-Path $PSScriptRoot 'SokoHai'
    if (Test-Path (Join-Path $cand 'package.json')) { $RepoPath = $cand } else { $RepoPath = $PSScriptRoot }
}
if (-not (Test-Path (Join-Path $RepoPath 'package.json'))) {
    Write-Host "STOP [repo] SokoHai repo not found at '$RepoPath' (pass -RepoPath <repo root>)" -ForegroundColor Red
    exit 1
}
Set-Location $RepoPath -ErrorAction Stop
$script:OldApk = Join-Path $RepoPath 'downloads\sokohai-1.0.1-2.apk'
$assetsRoot = Join-Path $RepoPath 'native-app\src\main\assets\web'
$debugDir = Join-Path $RepoPath 'native-app\build\outputs\apk\debug'

Step 'Repo + old APK baseline'
Info "repo: $RepoPath"
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-With 'repo' "'git' not found in PATH" }
$branch = (git branch --show-current 2>$null)
if ($LASTEXITCODE -ne 0) { Stop-With 'repo' 'git branch failed (not a git checkout?)' }
Info "branch: $branch (expected integration/arena-repair-20261226; offline changes are uncommitted on purpose)"
$statusLines = @(git status --short 2>$null)
if ($LASTEXITCODE -ne 0) { Stop-With 'repo' 'git status failed' }
$statusLines | Select-Object -First 50 | ForEach-Object { Info "  $_" }
if ($statusLines.Count -gt 50) { Info "  ... ($($statusLines.Count - 50) more lines)" }
Test-OldApk 'preflight'

# ---------------------------------------------------------------- Step 2: preflight tools
Step 'Preflight: required tools (stop if any missing)'
foreach ($t in @('java', 'node', 'npm')) {
    if (-not (Get-Command $t -ErrorAction SilentlyContinue)) { Stop-With 'preflight' "'$t' not found in PATH" }
    Ok "'$t' found"
}
$javaLine = (cmd /c "java -version 2>&1" | Select-Object -First 1)
if ($LASTEXITCODE -ne 0) { Stop-With 'preflight' "java -version failed (exit $LASTEXITCODE): $javaLine" }
if ($javaLine -notmatch '"(\d+)') { Stop-With 'preflight' "cannot parse java version from '$javaLine'" }
$javaMajor = [int]$Matches[1]
if ($javaMajor -lt 17) { Stop-With 'preflight' "Java major $javaMajor < 17 (Gradle 8.11.1 / AGP 8.9.1 need JDK 17+): $javaLine" }
Ok "Java major $javaMajor ($javaLine)"
$nodeV = (node --version 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $nodeV) { Stop-With 'preflight' 'node --version failed' }
$npmV = (npm --version 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $npmV) { Stop-With 'preflight' 'npm --version failed' }
Ok "node $nodeV / npm $npmV"

foreach ($f in @('native-app\gradlew.bat', 'tools\sync_android_web_assets.mjs', 'tools\build_dist.mjs')) {
    $p = Join-Path $RepoPath $f
    if (-not (Test-Path $p)) { Stop-With 'preflight' "required repo file missing: $f" }
}
Ok 'repo build files present (gradlew.bat, sync script, build_dist)'
if (-not $SkipWebBuild -and -not (Test-Path (Join-Path $RepoPath 'node_modules'))) {
    Stop-With 'preflight' 'node_modules missing - run: npm ci (needed for npm test step)'
}
Ok 'node_modules present (npm test step)'

if (-not $SdkPath) {
    if ($env:ANDROID_HOME -and (Test-Path $env:ANDROID_HOME)) { $SdkPath = $env:ANDROID_HOME }
    elseif ($env:ANDROID_SDK_ROOT -and (Test-Path $env:ANDROID_SDK_ROOT)) { $SdkPath = $env:ANDROID_SDK_ROOT }
    elseif (Test-Path "$env:LOCALAPPDATA\Android\Sdk") { $SdkPath = "$env:LOCALAPPDATA\Android\Sdk" }
    elseif (Test-Path 'C:\Android\Sdk') { $SdkPath = 'C:\Android\Sdk' }
}
if (-not $SdkPath -or -not (Test-Path $SdkPath)) { Stop-With 'preflight' 'Android SDK not found (set ANDROID_HOME or pass -SdkPath)' }
Ok "SDK at $SdkPath"

$sdkmanager = Join-Path $SdkPath 'cmdline-tools\latest\bin\sdkmanager.bat'
if (-not (Test-Path $sdkmanager)) { Stop-With 'preflight' "sdkmanager.bat not found: $sdkmanager" }
$installed = ((& $sdkmanager --list_installed 2>$null) -join "`n")
if ($LASTEXITCODE -ne 0) { Stop-With 'preflight' "sdkmanager --list_installed failed (exit $LASTEXITCODE)" }
if ($installed -notmatch 'platforms;android-36') {
    Stop-With 'preflight' 'platforms;android-36 not installed. Run: sdkmanager "platforms;android-36" "build-tools;36.0.0" "platform-tools"'
}
Ok 'platforms;android-36 installed'

$adb = Join-Path $SdkPath 'platform-tools\adb.exe'
if (-not (Test-Path $adb)) { Stop-With 'preflight' "adb.exe not found: $adb (install platform-tools)" }
$adbVer = (& $adb version 2>$null | Select-Object -First 1)
if ($LASTEXITCODE -ne 0 -or -not $adbVer) { Stop-With 'preflight' 'adb version failed' }
Ok "adb: $adbVer"

if (-not (Test-Path (Join-Path $SdkPath 'build-tools'))) { Stop-With 'preflight' "build-tools folder missing under $SdkPath - run: sdkmanager `"build-tools;36.0.0`"" }
$btDirs = @(Get-ChildItem (Join-Path $SdkPath 'build-tools') -Directory -ErrorAction Stop |
    Where-Object { $_.Name -match '^\d+(\.\d+){1,3}$' -and (Test-Path (Join-Path $_.FullName 'aapt.exe')) })
if ($btDirs.Count -eq 0) { Stop-With 'preflight' 'no build-tools with aapt.exe found. Run: sdkmanager "build-tools;36.0.0"' }
$bt = $btDirs | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
$aapt = Join-Path $bt.FullName 'aapt.exe'
Ok "aapt: $aapt"

# expected debug version (mirrors build.gradle: env override else defaults, debug suffix)
$expName = $ExpectedVersionName
if (-not $expName) {
    $baseName = if ($env:SKH_VERSION_NAME) { $env:SKH_VERSION_NAME } else { '1.0.0' }
    $expName = "$baseName-debug"
}
$expCode = $ExpectedVersionCode
if ($expCode -le 0) { $expCode = if ($env:SKH_VERSION_CODE) { [int]$env:SKH_VERSION_CODE } else { 1 } }
Info "expected debug APK: versionName=$expName versionCode=$expCode (override: -ExpectedVersionName / -ExpectedVersionCode)"
Info 'signing credentials: never read or printed by this script (debug build only; SKH_RELEASE_* untouched)'

$buildStartedAt = Get-Date

# ---------------------------------------------------------------- Steps 3-4: web build + sync
if (-not $SkipWebBuild) {
    Step 'Web build: npm run build:dist (stop on failure)'
    npm run build:dist
    if ($LASTEXITCODE -ne 0) { Stop-With 'build:dist' "npm run build:dist exited $LASTEXITCODE" }
    Ok 'dist built'

    Step 'Asset sync: node tools\sync_android_web_assets.mjs (stop on failure)'
    $syncOut = @(node tools\sync_android_web_assets.mjs)
    $syncExit = $LASTEXITCODE
    $syncOut | ForEach-Object { Info "$_" }
    if ($syncExit -ne 0) { Stop-With 'sync' "asset sync exited $syncExit" }
    $joined = ($syncOut -join "`n")
    if ($joined -notmatch 'copied (\d+) files') { Stop-With 'sync' 'could not parse sync file count from output' }
    Ok "sync copied $($Matches[1]) files"
} else {
    Info 'Skipped web build + sync + npm test (-SkipWebBuild) - verdict will be PARTIAL'
}

# ---------------------------------------------------------------- Step 5: expected asset set (case-sensitive)
Step 'Expected asset set from disk (case-sensitive, .gitkeep excluded)'
if (-not (Test-Path $assetsRoot)) { Stop-With 'assets' "assets folder missing: $assetsRoot (run without -SkipWebBuild)" }
$expected = New-Object 'System.Collections.Generic.Dictionary[string,bool]' ([System.StringComparer]::Ordinal)
Get-ChildItem $assetsRoot -Recurse -File -Force -ErrorAction Stop | ForEach-Object {
    $rel = $_.FullName.Substring($assetsRoot.Length).TrimStart('\', '/') -replace '\\', '/'
    if ($rel -ne '.gitkeep') { $expected["assets/web/$rel"] = $true }
}
if ($expected.Count -eq 0) { Stop-With 'assets' 'assets/web is empty on disk - sync produced nothing' }
Ok "expected assets/web entries on disk: $($expected.Count)"

# ---------------------------------------------------------------- Step 6: npm test (full JS suite)
if (-not $SkipWebBuild) {
    Step 'npm test: full JS suite (tools/test_offline_persistence.mjs included; stop on failure)'
    Info 'This runs the whole inventory (incl. browser suites - Playwright chromium must be installed). Several minutes is normal.'
    npm test -- --keep-going
    if ($LASTEXITCODE -ne 0) { Stop-With 'npm-test' "npm test FAILED (exit $LASTEXITCODE) - see output above (browser suites need: npx playwright install chromium)" }
    Ok 'npm test passed'
} else {
    Info 'Skipped npm test (tied to -SkipWebBuild) - verdict will be PARTIAL'
}

# ---------------------------------------------------------------- Steps 7-9: Kotlin tests + assembleDebug
$apk = $null
if (-not $SkipGradle) {
    Step 'Kotlin TARGETED tests: MarketplaceOfflineStateTest (stop on failure)'
    Push-Location native-app -ErrorAction Stop
    try {
        .\gradlew.bat :testDebugUnitTest --tests "com.sokohai.app.mobile.ui.screens.marketplace.MarketplaceOfflineStateTest"
        $exitTargeted = $LASTEXITCODE
        if ($exitTargeted -ne 0) { Stop-With 'unit-tests-targeted' "MarketplaceOfflineStateTest FAILED (gradle exit $exitTargeted)" }
        Ok 'targeted offline tests passed'

        Step 'Kotlin FULL unit suite: :testDebugUnitTest (stop on failure)'
        .\gradlew.bat :testDebugUnitTest
        $exitFull = $LASTEXITCODE
        if ($exitFull -ne 0) { Stop-With 'unit-tests-full' "full unit suite FAILED (gradle exit $exitFull)" }
        Ok 'full unit suite passed'

        Step 'Gradle build: :assembleDebug (stale APKs removed first; stop on failure)'
        if (Test-Path $debugDir) {
            Get-ChildItem $debugDir -Filter *.apk -File -ErrorAction Stop | ForEach-Object {
                Info "removing stale APK from earlier build: $($_.Name)"
                Remove-Item $_.FullName -Force -ErrorAction Stop
            }
        }
        .\gradlew.bat :assembleDebug
        $exitBuild = $LASTEXITCODE
        if ($exitBuild -ne 0) { Stop-With 'gradle-build' "assembleDebug FAILED (gradle exit $exitBuild)" }
        Ok 'assembleDebug done'
    } finally {
        Pop-Location
    }
} else {
    Info 'Skipped Kotlin tests + assembleDebug (-SkipGradle) - verdict will be PARTIAL'
}

# ---------------------------------------------------------------- Step 10: exactly one APK
Step 'APK locate: exactly one debug APK (stop if 0 or ambiguous)'
if (-not (Test-Path $debugDir)) { Stop-With 'apk-locate' "debug output folder missing: $debugDir (build did not produce it)" }
$apks = @(Get-ChildItem (Join-Path $debugDir '*.apk') -File -ErrorAction Stop)
if ($apks.Count -eq 0) { Stop-With 'apk-locate' "no APK in $debugDir after build" }
if ($apks.Count -gt 1) { Stop-With 'apk-locate' "$($apks.Count) APKs in $debugDir - ambiguous, refusing to guess: $($apks.Name -join ', ')" }
$apk = $apks[0]
Ok "APK: $($apk.FullName) ($($apk.Length) bytes)"

# ---------------------------------------------------------------- Step 11: freshness
Step 'Freshness: APK must come from THIS run (stop if leftover)'
$refTime = $buildStartedAt
if ($SkipGradle) {
    # EXPLICIT LIMIT: with -SkipGradle nothing in this run built the APK, so
    # current-run provenance CANNOT be proven. The only check possible is
    # "APK is newer than the assets on disk". The verdict stays PARTIAL.
    Write-Host '  WARN -SkipGradle: cannot prove the APK was built in the current run (no build happened in this run). Only post-asset freshness is checked; verdict is capped at PARTIAL.' -ForegroundColor Yellow
    $newest = Get-ChildItem $assetsRoot -Recurse -File -Force -ErrorAction Stop | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($newest) { $refTime = $newest.LastWriteTime }
}
if ($apk.LastWriteTime -lt $refTime.AddSeconds(-2)) {
    Stop-With 'freshness' "APK timestamp $($apk.LastWriteTime) predates this run's build reference ($refTime) - refusing to verify a leftover APK. Rerun without -SkipGradle."
}
if ($SkipGradle) {
    Ok "freshness-vs-assets only (current-run provenance NOT proven): APK $($apk.LastWriteTime) >= newest asset $refTime"
} else {
    Ok "freshness: APK $($apk.LastWriteTime) >= build reference $refTime (built in this run)"
}

# ---------------------------------------------------------------- Step 12: exact asset comparison
Step 'APK assets: EXACT case-sensitive set equality (stop on any mismatch)'
Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction Stop
try {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($apk.FullName)
} catch {
    Stop-With 'assets' "cannot open APK as zip: $($_.Exception.Message)"
}
try {
    $actual = New-Object 'System.Collections.Generic.Dictionary[string,bool]' ([System.StringComparer]::Ordinal)
    $dups = @()
    foreach ($e in $zip.Entries) {
        $n = $e.FullName
        if ($n.EndsWith('/')) { continue }
        if ($n -eq 'assets/web/.gitkeep') { continue }
        if ($actual.ContainsKey($n)) { $dups += $n } else { $actual[$n] = $true }
    }
    if ($dups.Count -gt 0) { Stop-With 'assets' "duplicate ZIP entries in APK ($($dups.Count)); first: $($dups[0])" }
    $priv = @($actual.Keys | Where-Object {
        $_.StartsWith('assets/web/admin/', [System.StringComparison]::OrdinalIgnoreCase) -or
        $_.StartsWith('assets/web/downloads/', [System.StringComparison]::OrdinalIgnoreCase)
    })
    if ($priv.Count -gt 0) { Stop-With 'assets' "private surface bundled in APK: $($priv[0])" }
    $missing = @($expected.Keys | Where-Object { -not $actual.ContainsKey($_) } | Sort-Object)
    if ($missing.Count -gt 0) { Stop-With 'assets' "APK missing $($missing.Count) asset(s) from current sync (case-sensitive); first: $($missing[0])" }
    $extra = @($actual.Keys | Where-Object { $_.StartsWith('assets/web/', [System.StringComparison]::Ordinal) -and -not $expected.ContainsKey($_) } | Sort-Object)
    if ($extra.Count -gt 0) { Stop-With 'assets' "APK has $($extra.Count) unexpected assets/web entr(ies) not in current sync (stale bundle or case mismatch?); first: $($extra[0])" }
    Ok "assets/web in APK == assets on disk ($($expected.Count) files, exact case-sensitive match, no duplicates)"
} finally {
    $zip.Dispose()
}

# ---------------------------------------------------------------- Step 13: badging identity
Step 'APK identity: package / versionName / versionCode via aapt (stop on mismatch)'
$badgeText = ((& $aapt dump badging $apk.FullName 2>$null) -join "`n")
if ($LASTEXITCODE -ne 0) { Stop-With 'badging' "aapt dump badging failed (exit $LASTEXITCODE)" }
$m = [regex]::Match($badgeText, "package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'")
if (-not $m.Success) { Stop-With 'badging' 'could not parse package line from aapt output' }
$actName = $m.Groups[1].Value
$actCode = [int]$m.Groups[2].Value
$actVer = $m.Groups[3].Value
if ($actName -ne 'com.sokohai.app') { Stop-With 'badging' "package mismatch: got '$actName', expected 'com.sokohai.app'" }
if ($actCode -ne $expCode) { Stop-With 'badging' "versionCode mismatch: got $actCode, expected $expCode" }
if ($actVer -ne $expName) { Stop-With 'badging' "versionName mismatch: got '$actVer', expected '$expName'" }
Ok "package=com.sokohai.app versionCode=$actCode versionName=$actVer (matches expected)"

# ---------------------------------------------------------------- Step 14: hashes
Step 'Hashes (test APK printed; old APK re-verified)'
$h = (Get-FileHash $apk.FullName -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
Ok "test APK SHA-256: $h"
Test-OldApk 'final'

# ---------------------------------------------------------------- verdict
$partial = ($SkipWebBuild -or $SkipGradle)
if ($partial) {
    Write-Host "`nPARTIAL (exit 2): all executed checks passed, but skip switch(es) were used - a full run (no skips) is required for FULL PASS." -ForegroundColor Yellow
    exit 2
}
Write-Host "`nFULL PASS: preflight, web build, sync, npm test, targeted + full Kotlin tests, Gradle build, freshness, exact case-sensitive asset set, package/version identity and old-APK hash all verified in this run." -ForegroundColor Green
exit 0

} catch {
    Write-Host "`nSTOP [unexpected] $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Fail-fast: script stopped. NO PASS issued.' -ForegroundColor Red
    exit 1
}
