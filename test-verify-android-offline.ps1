<#
.SYNOPSIS
    Regression tests for the SokoHai Android offline verifier hardening
    (verify-android-offline.ps1 + runbook Section 6B signed-release workflow).
.DESCRIPTION
    Logic-level tests with STUBBED adb/gradle/apksigner: they exercise the
    exact control-flow patterns the runbook v5 uses (try/finally credential
    cleanup, SecureString->BSTR conversion with ZeroFreeBSTR + Dispose,
    $nativeAppDir Push-Location/Pop-Location with absolute gradlew path,
    pulled-APK temp cleanup, adb install + daemon-stop exit-code gates, post-install
    dumpsys metadata verification, credential-leak detector) without
    touching any real device, APK, or production data.

    HONEST SCOPE: stubs replace the external tools, so these tests prove
    the cleanup/gating LOGIC (env vars removed on failure AND success,
    temp files deleted on every path, no success claim before metadata
    matches, BSTR zeroed/freed, SecureString disposed, working directory
    restored after build failure and success, credential values never
    sent to output streams). They do NOT prove real Gradle/adb/apksigner
    behaviour on Windows - that remains the manual device run (runbook
    Sections 3, 6B, 7). No real passwords exist in fixtures or output:
    only dummy placeholders are used.

    Compatible with Windows PowerShell 5.1 and PowerShell 7+ (no PS7-only syntax).
    Exit 0 = all tests passed, 1 = at least one failure.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\test-verify-android-offline.ps1
.NOTES
    Companion files (same folder): verify-android-offline.ps1,
    SOKOHAI_ANDROID_OFFLINE_WINDOWS_RUNBOOK_2026-12-27.md (v7)
#>
$ErrorActionPreference = 'Continue'
$script:Pass = 0
$script:Fail = 0

function Assert([string]$Name, [bool]$Cond) {
    if ($Cond) { $script:Pass = $script:Pass + 1; Write-Host "  ok   $Name" -ForegroundColor Green }
    else { $script:Fail = $script:Fail + 1; Write-Host "  FAIL $Name" -ForegroundColor Red }
}
function Section([string]$T) { Write-Host "`n=== $T ===" -ForegroundColor Cyan }

# --- verbatim pattern from runbook 6B v5: SecureString -> plaintext,
#     BSTR zeroed/freed in finally AND SecureString disposed afterwards
function Convert-SecureToPlainOnce([Security.SecureString]$sec) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringUni($bstr) }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        if ($null -ne $sec) { $sec.Dispose() }
    }
}
# --- replica of runbook 6B finally cleanup (daemon stop stubbed to a flag)
function Cleanup-SessionEnv {
    $script:DaemonStopCalled = $true
    foreach ($n in @('SKH_RELEASE_STORE_FILE', 'SKH_RELEASE_STORE_PASSWORD', 'SKH_RELEASE_KEY_ALIAS', 'SKH_RELEASE_KEY_PASSWORD', 'SKH_VERSION_NAME', 'SKH_VERSION_CODE')) {
        Remove-Item "Env:$n" -ErrorAction SilentlyContinue
    }
}
function Set-DummySkhEnv {
    # Dummy placeholders ONLY - never real credentials.
    $env:SKH_RELEASE_STORE_FILE = 'dummy-store'
    $env:SKH_RELEASE_STORE_PASSWORD = 'dummy'
    $env:SKH_RELEASE_KEY_ALIAS = 'dummy'
    $env:SKH_RELEASE_KEY_PASSWORD = 'dummy'
    $env:SKH_VERSION_NAME = '1.0.2'
    $env:SKH_VERSION_CODE = '3'
}
function Invoke-StubAdbInstall([int]$code) { return $code }
# --- replica of runbook 6B post-install metadata verification
function Test-PostInstallMetadata([string]$dumpText, [int]$expCode, [string]$expVer) {
    if ($dumpText -notmatch 'versionCode=(\d+)') { throw 'versionCode missing in dumpsys' }
    $c = [int]$Matches[1]
    if ($dumpText -notmatch 'versionName=(\S+)') { throw 'versionName missing in dumpsys' }
    $v = $Matches[1]
    if ($c -ne $expCode -or $v -ne $expVer) { throw "metadata mismatch code=$c ver=$v (expected code=$expCode ver=$expVer)" }
    return $true
}
# --- credential-leak detector: flags credential VALUES sent to output.
#     Returns 1-based line numbers only (never the line content/values).
#     Legitimate uses stay allowed: assigning the env var for the build,
#     [bool] casts (prints True/False only), Remove-Item Env:... cleanup.
function Find-CredentialLeak {
    param([string]$Content)
    $leaks = @()
    $lines = $Content -split "`r?`n"
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $stripped = $lines[$i] -replace '\[bool\]\s*\$env:SKH_RELEASE_(STORE|KEY)_PASSWORD', ''
        if ($stripped -notmatch '\$env:SKH_RELEASE_(STORE|KEY)_PASSWORD') { continue }
        $isAssignment = $stripped -match '^\s*\$env:SKH_RELEASE_(STORE|KEY)_PASSWORD\s*='
        $isOutput = $stripped -match 'Write-Host|Write-Output|Write-Verbose|Write-Debug|Write-Warning|Write-Error|Out-File|Add-Content|Set-Content|Set-Clipboard|Tee-Object|Export-Csv|Export-Clixml'
        $isFileRedirect = $stripped -match '>\s*\S+\.(log|txt)\b'
        $isBareExpr = $stripped -match '^\s*\$env:SKH_RELEASE_(STORE|KEY)_PASSWORD\s*$'
        if (-not $isAssignment -and ($isOutput -or $isFileRedirect -or $isBareExpr)) { $leaks += ($i + 1) }
    }
    return ,$leaks
}
# --- replica of runbook 6B v5 build + outer finally:
#     Push-Location $nativeAppDir / Pop-Location in try/finally around the
#     build, gradlew called via absolute path, daemon stop uses the same
#     absolute path regardless of cwd drift, env cleanup in nested finally.
function Invoke-SignedBuildReplica {
    param([string]$NativeAppDir, [int]$BuildExit, [bool]$StopFails)
    $gradlewBat = Join-Path $NativeAppDir 'gradlew.bat'
    $script:ReplicaStartLocation = (Get-Location).Path
    $script:StopAttempted = $false
    $script:StopPathUsed = $null
    $script:StopFailed = $false
    try {
        Push-Location $NativeAppDir -ErrorAction Stop
        try {
            if ($BuildExit -ne 0) {
                Set-Location ([IO.Path]::GetTempPath())  # simulate cwd drift before failure
                throw 'simulated assembleRelease failure'
            }
        } finally { Pop-Location }
    } finally {
        try {
            try {
                Push-Location $NativeAppDir -ErrorAction Stop
                try {
                    $script:StopAttempted = $true
                    $script:StopPathUsed = $gradlewBat
                    if ($StopFails) { throw 'simulated gradlew --stop failure' }
                } finally { Pop-Location }
            } catch { $script:StopFailed = $true }
        } finally {
            foreach ($n in @('SKH_RELEASE_STORE_FILE', 'SKH_RELEASE_STORE_PASSWORD', 'SKH_RELEASE_KEY_ALIAS', 'SKH_RELEASE_KEY_PASSWORD', 'SKH_VERSION_NAME', 'SKH_VERSION_CODE')) {
                Remove-Item "Env:$n" -ErrorAction SilentlyContinue
            }
        }
    }
}

# --- E13 uses a REAL temporary external stub executable (created inside
#     E13: .sh on Unix, .bat on Windows) invoked with & like gradlew.bat,
#     so $LASTEXITCODE comes from a real process exit (nonzero, no PowerShell
#     exception) - NOT from a PowerShell function setting a global variable.
#     E13 deletes the stub in its own finally on every path.
# --- replica of runbook 6B v6 outer finally: $LASTEXITCODE captured
#     IMMEDIATELY after the stop command; nonzero = warning, no success
#     claim; env cleanup in nested finally regardless.
function Invoke-OuterFinallyReplica {
    [CmdletBinding()]
    param([string]$NativeAppDir, [string]$StubPath, [int]$StopCode)
    $gradlewBat = Join-Path $NativeAppDir 'gradlew.bat'
    $script:StopExitSeen = $null
    $script:StubPathUsed = $null
    $script:StopConfirmed = $false
    $script:CleanupMessage = $null
    $stopExit = $null
    try {
        try {
            Push-Location $NativeAppDir -ErrorAction Stop
            try {
                $script:StubPathUsed = $StubPath
                & $StubPath $StopCode
                $stopExit = $LASTEXITCODE
            } finally { Pop-Location }
        } catch {
            Write-Warning "gradlew --stop imeshindwa (exception) - Gradle daemon HAIKUTHIBITISHWA kusimama; daemon inaweza bado kuwa na mazingira ya awali: $($_.Exception.Message)"
        }
        $script:StopExitSeen = $stopExit
        if ($null -ne $stopExit -and $stopExit -eq 0) { $script:StopConfirmed = $true }
        if ($null -ne $stopExit -and $stopExit -ne 0) {
            Write-Warning "gradlew --stop imerudi exit code $stopExit - Gradle daemon HAIKUTHIBITISHWA kusimama; daemon inaweza bado kuwa na mazingira ya awali. Usidai kuwa daemon imesimama."
        }
    } finally {
        foreach ($n in @('SKH_RELEASE_STORE_FILE', 'SKH_RELEASE_STORE_PASSWORD', 'SKH_RELEASE_KEY_ALIAS', 'SKH_RELEASE_KEY_PASSWORD', 'SKH_VERSION_NAME', 'SKH_VERSION_CODE')) {
            Remove-Item "Env:$n" -ErrorAction SilentlyContinue
        }
        $script:CleanupMessage = 'Cleanup: SKH_* env vars zimeondolewa kwenye session hii. (Hakuna madai kuwa daemon imesimama - angalia warning yoyote hapo juu.)'
    }
}

# =====================================================================
Section 'E1 ZeroFreeBSTR + SecureString.Dispose cleanup logic'
$fixtureValue = 'fixture-only-value'
$sec = ConvertTo-SecureString $fixtureValue -AsPlainText -Force
$plain = Convert-SecureToPlainOnce $sec
Assert 'BSTR round-trips plaintext correctly' ($plain -eq $fixtureValue)
$disposedObserved = $false
try { $null = Convert-SecureToPlainOnce $sec } catch { if ($_.Exception.Message -match 'disposed') { $disposedObserved = $true } }
Assert 'SecureString disposed after conversion (reuse throws disposed-object)' $disposedObserved
$secEmpty = New-Object Security.SecureString
Assert 'BSTR handles empty string' ((Convert-SecureToPlainOnce $secEmpty) -eq '')
$def = (Get-Command Convert-SecureToPlainOnce).Definition
Assert 'conversion releases buffer via ZeroFreeBSTR in finally' (($def -match 'ZeroFreeBSTR') -and ($def -match 'finally'))
Assert 'conversion disposes the SecureString itself' ($def -match '\$sec\.Dispose\(\)')

Section 'E2 Cleanup after simulated Gradle failure'
Set-DummySkhEnv
$script:DaemonStopCalled = $false
$threw = $false
try { throw 'simulated gradle failure' } catch { $threw = $true } finally { Cleanup-SessionEnv }
Assert 'throw observed' $threw
Assert 'daemon stop attempted in finally' $script:DaemonStopCalled
Assert 'all SKH_* env vars removed' ((-not $env:SKH_RELEASE_STORE_PASSWORD) -and (-not $env:SKH_RELEASE_KEY_PASSWORD) -and (-not $env:SKH_VERSION_CODE) -and (-not $env:SKH_VERSION_NAME))

Section 'E3 Cleanup after fingerprint mismatch + temp APK deleted'
$tmpApk = Join-Path ([IO.Path]::GetTempPath()) ('skh-selftest-' + [guid]::NewGuid().ToString('N') + '.apk')
Set-Content -Path $tmpApk -Value 'dummy'
Set-DummySkhEnv
$script:DaemonStopCalled = $false
$threw = $false
try {
    try {
        $fpInstalled = 'AAAA1111'
        $fpTest = 'BBBB2222'
        if ($fpTest -ne $fpInstalled) { throw 'STOP SIGNATURE MISMATCH' }
    } finally { Remove-Item $tmpApk -Force -ErrorAction SilentlyContinue }
} catch { $threw = $true } finally { Cleanup-SessionEnv }
Assert 'mismatch throw observed' $threw
Assert 'temp pulled APK deleted (inner finally)' (-not (Test-Path $tmpApk))
Assert 'env vars cleaned (outer finally)' $script:DaemonStopCalled

Section 'E4 Temp APK cleanup when apksigner step fails'
$tmpApk2 = Join-Path ([IO.Path]::GetTempPath()) ('skh-selftest2-' + [guid]::NewGuid().ToString('N') + '.apk')
Set-Content -Path $tmpApk2 -Value 'dummy'
$threw = $false
try {
    try { throw 'simulated apksigner failure' }
    finally { Remove-Item $tmpApk2 -Force -ErrorAction SilentlyContinue }
} catch { $threw = $true }
Assert 'apksigner-failure throw observed' $threw
Assert 'temp APK deleted on apksigner failure' (-not (Test-Path $tmpApk2))

Section 'E5 Cleanup after ADB install failure (no success claim)'
Set-DummySkhEnv
$script:DaemonStopCalled = $false
$script:InstallClaimed = $false
$threw = $false
try {
    $rc = Invoke-StubAdbInstall 1
    if ($rc -ne 0) { throw 'STOP adb install -r failed' }
    $script:InstallClaimed = $true
} catch { $threw = $true } finally { Cleanup-SessionEnv }
Assert 'install failure throw observed' $threw
Assert 'success NOT claimed' (-not $script:InstallClaimed)
Assert 'cleanup ran (daemon stop + env removal)' ($script:DaemonStopCalled -and (-not $env:SKH_RELEASE_STORE_PASSWORD))

Section 'E6 Successful install + metadata MISMATCH (must not claim success)'
$dumpBad = "    versionCode=2 minSdk=24 targetSdk=36`n    versionName=1.0.1"
Set-DummySkhEnv
$script:DaemonStopCalled = $false
$script:InstallClaimed = $false
$threw = $false
try {
    $rc = Invoke-StubAdbInstall 0
    if ($rc -ne 0) { throw 'STOP adb install -r failed' }
    $null = Test-PostInstallMetadata $dumpBad 3 '1.0.2'
    $script:InstallClaimed = $true
} catch { $threw = $true } finally { Cleanup-SessionEnv }
Assert 'metadata mismatch throw observed' $threw
Assert 'success NOT claimed on metadata mismatch' (-not $script:InstallClaimed)
Assert 'cleanup ran' ($script:DaemonStopCalled -and (-not $env:SKH_RELEASE_STORE_PASSWORD))

Section 'E7 Successful install + MATCHING metadata (verified, cleanup still runs)'
$dumpGood = "    versionCode=3 minSdk=24 targetSdk=36`n    versionName=1.0.2"
Set-DummySkhEnv
$script:DaemonStopCalled = $false
$verified = $false
try {
    $rc = Invoke-StubAdbInstall 0
    if ($rc -ne 0) { throw 'STOP adb install -r failed' }
    $verified = Test-PostInstallMetadata $dumpGood 3 '1.0.2'
} finally { Cleanup-SessionEnv }
Assert 'install + metadata verified' ($verified -eq $true)
Assert 'cleanup still ran on success (envs removed)' ($script:DaemonStopCalled -and (-not $env:SKH_RELEASE_STORE_PASSWORD) -and (-not $env:SKH_VERSION_CODE))

Section 'E8 Static contracts: verifier script + runbook'
$tokens = $null; $errs = $null
$ps1Path = Join-Path $PSScriptRoot 'verify-android-offline.ps1'
Assert 'verifier script exists beside test file' (Test-Path $ps1Path)
[void][System.Management.Automation.Language.Parser]::ParseFile($ps1Path, [ref]$tokens, [ref]$errs)
Assert 'verifier script parses with 0 errors (PS 5.1+ syntax)' (($null -eq $errs) -or ($errs.Count -eq 0))
if (Test-Path $ps1Path) {
    $ps1 = Get-Content $ps1Path -Raw
    Assert 'SkipGradle provenance limit stated explicitly' ($ps1 -match 'cannot prove the APK was built in the current run')
    Assert 'PARTIAL (exit 2) verdict present' ($ps1 -match 'PARTIAL \(exit 2\)')
    Assert 'Push/Pop-Location with finally present' (($ps1 -match 'Push-Location') -and ($ps1 -match 'finally') -and ($ps1 -match 'Pop-Location'))
    Assert 'verifier sends no credential values to output (leak detector)' ((Find-CredentialLeak $ps1).Count -eq 0)
    Assert 'verifier never echoes credential env values' ($ps1 -notmatch 'Write-Host[^\n]*\$env:SKH_RELEASE')
}
$rbPath = Join-Path $PSScriptRoot 'SOKOHAI_ANDROID_OFFLINE_WINDOWS_RUNBOOK_2026-12-27.md'
Assert 'runbook exists beside test file' (Test-Path $rbPath)
if (Test-Path $rbPath) {
    $rb = Get-Content $rbPath -Raw
    Assert 'runbook is v7' ($rb.Contains('v7 (APK preservation'))
    Assert 'runbook 6B uses ZeroFreeBSTR in finally' (($rb -match 'ZeroFreeBSTR') -and ($rb -match 'finally'))
    Assert 'runbook 6B disposes SecureString after conversion' ($rb.Contains('$sec.Dispose()'))
    Assert 'runbook 6B stops Gradle daemon (--stop invocation present)' ($rb -match '& \$gradlewBat --stop')
    Assert 'runbook 6B removes SKH_* env vars in cleanup' (($rb.Contains('Remove-Item Env:SKH_')) -and $rb.Contains('Env:SKH_RELEASE_STORE_PASSWORD') -and $rb.Contains('Env:SKH_VERSION_CODE'))
    Assert 'runbook 6B checks adb install exit code' ($rb -match 'LASTEXITCODE' -and $rb -match 'adb.*install -r')
    Assert 'runbook 6B re-verifies dumpsys metadata after install' ($rb -match 'baada ya install')
    $fpIdx = $rb.IndexOf('$fpTest -ne $fpInstalled')
    $instIdx = $rb.IndexOf('install -r $rel.FullName')
    Assert 'runbook fingerprint gate precedes install -r' (($fpIdx -ge 0) -and ($instIdx -gt $fpIdx))
    Assert 'runbook pulled base.apk wrapped in try/finally delete' (($rb -match 'sokohai-installed-base\.apk') -and ($rb -match 'Remove-Item \$pulled'))
    Assert 'runbook 6B derives absolute nativeAppDir from repo root' ($rb.Contains('$nativeAppDir = Join-Path $repoRoot'))
    Assert 'runbook 6B Push-Location uses absolute nativeAppDir' ($rb.Contains('Push-Location $nativeAppDir'))
    Assert 'runbook 6B signed build uses absolute gradlew path' ($rb.Contains('& $gradlewBat :assembleRelease'))
    Assert 'runbook 6B daemon stop uses absolute gradlew path' ($rb.Contains('& $gradlewBat --stop'))
    Assert 'runbook 6B has NO cd-based signed build' ($rb -notmatch 'cd \.\\native-app;\s*\.\\gradlew\.bat :assembleRelease')
    Assert 'runbook sends no credential values to output (leak detector)' ((Find-CredentialLeak $rb).Count -eq 0)
    $stopCallIdx = $rb.IndexOf('& $gradlewBat --stop')
    $stopCapIdx = $rb.IndexOf('$stopExit = $LASTEXITCODE')
    Assert 'runbook 6B captures daemon-stop LASTEXITCODE immediately after --stop' (($stopCallIdx -ge 0) -and ($stopCapIdx -gt $stopCallIdx))
    Assert 'runbook warns daemon NOT confirmed stopped on nonzero stop' ($rb.Contains('HAIKUTHIBITISHWA kusimama'))
    $rb6bStart = $rb.IndexOf('6B. Signed test release')
    $rb6bEnd = $rb.IndexOf('Amri za simu')
    $rb6b = if (($rb6bStart -ge 0) -and ($rb6bEnd -gt $rb6bStart)) { $rb.Substring($rb6bStart, $rb6bEnd - $rb6bStart) } else { '' }
    Assert 'runbook 6B slice located for APK-preservation checks' ($rb6b.Length -gt 0)
    Assert 'runbook 6B NEVER deletes APKs (no Remove-Item *.apk in 6B)' ($rb6b -notmatch 'Remove-Item[^\n]*\.apk')
    Assert 'runbook 6B fail-closed stop on existing release APKs' (($rb6b.Contains('fail-closed')) -and ($rb6b.Contains('Zihifadhi KWA MKONO')) -and ($rb6b.Contains('$existingReleaseApks')))
    $apkCheckIdx = $rb6b.IndexOf('$existingReleaseApks.Count -gt 0')
    $buildIdx = $rb6b.IndexOf(':assembleRelease')
    Assert 'runbook 6B APK-preservation check precedes signed build' (($apkCheckIdx -ge 0) -and ($buildIdx -gt $apkCheckIdx))
    Assert 'runbook cleanup message claims no daemon-stopped success' (($rb.Contains('Hakuna madai kuwa daemon imesimama')) -and ($rb -notmatch 'Gradle daemon imesimamishwa \(ikiwezekana\)'))
}

Section 'E9 Build fails after entering native-app: absolute stop path + location restored'
$fakeNative = Join-Path ([IO.Path]::GetTempPath()) ('skh-fake-native-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fakeNative | Out-Null
Set-Content -Path (Join-Path $fakeNative 'gradlew.bat') -Value '@echo off'
$expectedGradlew = Join-Path $fakeNative 'gradlew.bat'
$startLoc = (Get-Location).Path
Set-DummySkhEnv
$threw = $false
try { Invoke-SignedBuildReplica -NativeAppDir $fakeNative -BuildExit 1 -StopFails $false } catch { $threw = $true }
Assert 'build failure throw observed' $threw
Assert 'daemon stop attempted with correct absolute path' ($script:StopAttempted -and ($script:StopPathUsed -eq $expectedGradlew) -and [IO.Path]::IsPathRooted($script:StopPathUsed))
Assert 'working directory restored after build failure + cwd drift' ((Get-Location).Path -eq $startLoc)
Assert 'env vars cleaned after build failure' ((-not $env:SKH_RELEASE_STORE_PASSWORD) -and (-not $env:SKH_VERSION_CODE))

Section 'E10 Gradle stop failure does NOT block env cleanup'
Set-DummySkhEnv
$threw = $false
try { Invoke-SignedBuildReplica -NativeAppDir $fakeNative -BuildExit 0 -StopFails $true } catch { $threw = $true }
Assert 'no throw escapes replica (stop failure caught in finally)' (-not $threw)
Assert 'daemon stop was attempted (and failed)' ($script:StopAttempted -and $script:StopFailed)
Assert 'env cleanup still ran despite stop failure' ((-not $env:SKH_RELEASE_STORE_PASSWORD) -and (-not $env:SKH_RELEASE_KEY_PASSWORD) -and (-not $env:SKH_VERSION_NAME))
Assert 'working directory restored after stop failure' ((Get-Location).Path -eq $startLoc)

Section 'E11 Credential-leak detector (values to output rejected, legit env use allowed)'
$bad1 = 'Write-Output $env:SKH_RELEASE_STORE_PASSWORD'
Assert 'detector flags Write-Output of password env var' ((Find-CredentialLeak $bad1).Count -ge 1)
$bad2 = 'Write-Host "$($env:SKH_RELEASE_KEY_PASSWORD)"'
Assert 'detector flags Write-Host interpolation of password env var' ((Find-CredentialLeak $bad2).Count -ge 1)
$bad3 = 'Add-Content -Path run.log -Value $env:SKH_RELEASE_STORE_PASSWORD'
Assert 'detector flags Add-Content of password env var to log file' ((Find-CredentialLeak $bad3).Count -ge 1)
$bad4 = 'Write-Output $env:SKH_RELEASE_STORE_PASSWORD > leak.txt'
Assert 'detector flags file redirect of password env var' ((Find-CredentialLeak $bad4).Count -ge 1)
$bad5 = 'Set-Clipboard -Value $env:SKH_RELEASE_STORE_PASSWORD'
Assert 'detector flags Set-Clipboard of password env var' ((Find-CredentialLeak $bad5).Count -ge 1)
$bad6 = '$env:SKH_RELEASE_KEY_PASSWORD | Tee-Object -FilePath leak.txt'
Assert 'detector flags Tee-Object of password env var' ((Find-CredentialLeak $bad6).Count -ge 1)
$bad7 = 'Export-Csv -Path leak.csv -InputObject $env:SKH_RELEASE_STORE_PASSWORD'
Assert 'detector flags Export-Csv of password env var' ((Find-CredentialLeak $bad7).Count -ge 1)
$good1 = '$env:SKH_RELEASE_STORE_PASSWORD = Convert-SecureToPlainOnce $secItem'
Assert 'detector allows env-var assignment for the build' ((Find-CredentialLeak $good1).Count -eq 0)
$good2 = 'Remove-Item Env:SKH_RELEASE_STORE_PASSWORD, Env:SKH_RELEASE_KEY_PASSWORD -ErrorAction SilentlyContinue'
Assert 'detector allows env cleanup lines' ((Find-CredentialLeak $good2).Count -eq 0)
$good3 = '@{ STORE_PASSWORD=[bool]$env:SKH_RELEASE_STORE_PASSWORD }'
Assert 'detector allows [bool] presence cast (no value printed)' ((Find-CredentialLeak $good3).Count -eq 0)

Section 'E12 Successful build: location restored + absolute stop path + cleanup runs'
Set-DummySkhEnv
$threw = $false
try { Invoke-SignedBuildReplica -NativeAppDir $fakeNative -BuildExit 0 -StopFails $false } catch { $threw = $true }
Assert 'successful build does not throw' (-not $threw)
Assert 'daemon stop attempted with correct absolute path' ($script:StopAttempted -and ($script:StopPathUsed -eq $expectedGradlew))
Assert 'working directory restored after successful build' ((Get-Location).Path -eq $startLoc)
Assert 'env vars cleaned after successful build' ((-not $env:SKH_RELEASE_STORE_PASSWORD) -and (-not $env:SKH_VERSION_CODE))
Section 'E13 Daemon-stop nonzero exit WITHOUT exception (REAL external stub executable)'
# Create a REAL temporary external stub executable and invoke it with &,
# exactly like gradlew.bat: Unix = #!/bin/sh script (exit <arg>),
# Windows = .bat (exit /b <arg>). Exit code comes from a real process.
# The stub is deleted in the finally below on every path.
$stubPath = $null
$stubDeleted = $false
try {
    $isWinPlatform = ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT)
    $stubExt = if ($isWinPlatform) { '.bat' } else { '.sh' }
    $stubPath = Join-Path ([IO.Path]::GetTempPath()) ('skh-stop-stub-' + [guid]::NewGuid().ToString('N') + $stubExt)
    if ($isWinPlatform) {
        Set-Content -Path $stubPath -Value "@echo off`r`nexit /b %~1`r`n" -NoNewline
    } else {
        Set-Content -Path $stubPath -Value "#!/bin/sh`nexit `${1:-0}`n" -NoNewline
        try { & chmod +x $stubPath } catch { }
    }
    # Probe: real external process via &, exit code 3, NO PowerShell exception.
    $probeThrew = $false; $probeCode = $null
    try { & $stubPath 3; $probeCode = $LASTEXITCODE } catch { $probeThrew = $true }
    Assert 'REAL external stub executable runs via & and returns exit 3 without exception' ((-not $probeThrew) -and ($probeCode -eq 3))
    Set-DummySkhEnv
    $warns = @()
    $threw = $false
    try { Invoke-OuterFinallyReplica -NativeAppDir $fakeNative -StubPath $stubPath -StopCode 3 -WarningVariable warns } catch { $threw = $true }
    Assert 'no PowerShell exception escapes (failure is exit-code only)' (-not $threw)
    Assert 'real external stub was the command invoked' ($script:StubPathUsed -eq $stubPath)
    Assert 'nonzero exit code recognized via $LASTEXITCODE capture' ($script:StopExitSeen -eq 3)
    Assert 'warning issued: daemon NOT confirmed stopped' (($warns.Count -ge 1) -and (($warns[0].Message) -match 'HAIKUTHIBITISHWA kusimama'))
    Assert 'environment cleanup still executed (nested finally)' ((-not $env:SKH_RELEASE_STORE_PASSWORD) -and (-not $env:SKH_VERSION_CODE))
    Assert 'no false success claim (not confirmed + neutral cleanup message)' ((-not $script:StopConfirmed) -and ($script:CleanupMessage -notmatch 'daemon imesimamishwa') -and ($script:CleanupMessage -match 'Hakuna madai'))
    Assert 'working directory restored after nonzero stop' ((Get-Location).Path -eq $startLoc)
    Set-DummySkhEnv
    $warns0 = @()
    Invoke-OuterFinallyReplica -NativeAppDir $fakeNative -StubPath $stubPath -StopCode 0 -WarningVariable warns0
    Assert 'exit 0: stop confirmed with no warning' ($script:StopConfirmed -and ($warns0.Count -eq 0))
    Assert 'exit 0: environment cleanup still executed' (-not $env:SKH_RELEASE_STORE_PASSWORD)
} finally {
    if ($stubPath) { Remove-Item $stubPath -Force -ErrorAction SilentlyContinue }
    $stubDeleted = ($null -ne $stubPath -and -not (Test-Path $stubPath))
}
Assert 'temporary external stub deleted in finally' $stubDeleted

Remove-Item $fakeNative -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "`n[hardening-tests] $($script:Pass) passed, $($script:Fail) failed"
if ($script:Fail -gt 0) { exit 1 } else { exit 0 }
