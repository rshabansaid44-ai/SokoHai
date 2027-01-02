# Android APK build — alternatives (R7). Status: NOT BUILT in this session. CI NOT triggered.

## Host measurement (this sandbox)
- RAM 1,982 MB total, about 1.4 GB available; 2 CPUs; JDK 21 locally; Android SDK build-tools 35.0.0 and 36.0.0 installed under `/home/user/android-sdk`.
- `native-app/gradle.properties`: `org.gradle.jvmargs=-Xmx2048m`. This is larger than the machine can safely give Gradle, alongside the OS and the Kotlin compiler.

## Earlier attempts (from R3; not retried in R4–R7)
- Run 1: exhausted RAM at `compileDebugKotlin`.
- Run 2 (Xmx900m, workers 1): stalled about 25 minutes at `compileDebugJavaWithJavac`.
- Conclusion: this host cannot complete the Android build. Recorded as BLOCKED, not PASS.

## Dependency resolution (not a build)
- The Gradle cache on this host (`~/.gradle`) holds artifacts from old resolutions (for example `credentials 1.2.0-rc01`) that do NOT match `build.gradle` (`credentials 1.2.0`). It cannot prove what a build resolves.
- minSdk analysis uses the exact declared versions from the Google Maven repository (see `evidence/android/MINSDK_ANALYSIS_R7.md`).

## Alternatives (ranked)
1. **GitHub Actions, existing workflow** `.github/workflows/android-release.yml` (runs on `ubuntu-latest`, 60 min timeout, JDK 17, Node 22, Android setup). Triggers: tag `v*` (publishes only with signing secrets) and `workflow_dispatch` (compile-only when no signing key). Preferred. NOT triggered by this work.
   - Before first run, the Owner must confirm: the secrets exist (`SKH_RELEASE_KEYSTORE_B64`, `SKH_RELEASE_STORE_PASSWORD`, `SKH_RELEASE_KEY_ALIAS`, `SKH_RELEASE_KEY_PASSWORD`, `SKH_GOOGLE_SERVICES_JSON`), and the decision D6 on which build environment is accepted.
   - Note: `ci.yml` runs on every push to any branch and uses JDK 21 (android-release uses 17). Both are valid for AGP 8.9. Align later.
2. **A capable local machine** (8 GB+ RAM): `cd native-app && ./gradlew :app:assembleRelease` with `org.gradle.jvmargs` raised. Sign with the Owner's existing keystore (never generated here).
3. **Cloud build VM** (Owner-provisioned), same commands as option 2.

## What the CI must verify before a release is accepted
- `tools/test_android_minsdk_consistency.mjs` (build.gradle minSdk = 24, >= dependency floor 23, APK and metadata agree).
- `tools/test_android_ci_config.py` (release workflow triggers, signing gate, JDK).
- `tools/test_asset_backup_separation_guard.mjs` check 4 (Android assets byte-identical to web source).
- `native-app/build.gradle` gate for `google-services.json` (see D8 in `docs/OWNER_DECISIONS_BLOCKING_R7.md`).

## Owner decisions (D6)
- Choose the build environment (GitHub Actions, local, or cloud VM) and approve the first run. No CI run has been triggered.
