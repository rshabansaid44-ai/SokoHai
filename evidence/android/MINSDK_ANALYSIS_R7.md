# D5 — minSdk from actual Android dependencies (R7)

Method: each directly declared AAR (exact version in native-app/build.gradle; Firebase versions from firebase-bom 33.7.0) was downloaded from dl.google.com / repo1.maven.org and its AndroidManifest.xml `uses-sdk/@minSdkVersion` read (`evidence/android/minsdk2.py`).

| group | artifact | version | minSdkVersion |
|---|---|---|---|
| androidx.core | core-ktx | 1.13.1 | 19 |
| androidx.webkit | webkit | 1.12.1 | 21 |
| androidx.activity | activity-compose | 1.9.3 | 21 |
| androidx.activity | activity-ktx | 1.9.3 | 19 |
| androidx.appcompat | appcompat | 1.7.0 | 21 |
| androidx.compose.material3 | material3 | 1.3.1 | 21 |
| androidx.compose.material | material-icons-extended | 1.7.6 | 21 |
| androidx.compose.material3 | material3-window-size-class | 1.3.1 | 21 |
| androidx.compose.ui | ui | 1.7.2 | 21 |
| androidx.compose.foundation | foundation | 1.7.2 | 21 |
| androidx.compose.runtime | runtime | 1.7.2 | 21 |
| androidx.navigation | navigation-compose | 2.8.5 | 21 |
| androidx.navigation | navigation-fragment-ktx | 2.8.5 | 21 |
| androidx.lifecycle | lifecycle-runtime-ktx | 2.8.7 | 19 |
| androidx.lifecycle | lifecycle-process | 2.8.7 | 19 |
| androidx.lifecycle | lifecycle-viewmodel-compose | 2.8.7 | 21 |
| androidx.lifecycle | lifecycle-livedata-ktx | 2.8.7 | 19 |
| com.google.dagger | hilt-android | 2.58 | 14 |
| androidx.hilt | hilt-navigation-compose | 1.2.0 | 21 |
| com.google.firebase | firebase-functions-ktx | 20.4.0 | 16 |
| androidx.credentials | credentials | 1.2.0 | 19 |
| androidx.credentials | credentials-play-services-auth | 1.2.0 | 19 |
| com.google.android.libraries.identity.googleid | googleid | 1.1.1 | 21 |
| io.coil-kt | coil-compose | 2.7.0 | 21 |
| io.coil-kt | coil-svg | 2.7.0 | 21 |
| com.google.accompanist | accompanist-permissions | 0.32.0 | 21 |
| com.google.accompanist | accompanist-systemuicontroller | 0.32.0 | 21 |
| androidx.datastore | datastore-preferences | 1.1.1 | 19 |
| androidx.work | work-runtime-ktx | 2.9.1 | 14 |
| androidx.biometric | biometric | 1.2.0-alpha05 | 14 |
| androidx.security | security-crypto | 1.1.0-alpha06 | 21 |
| com.google.firebase | firebase-auth-ktx | 23.1.0 | 23 |
| com.google.firebase | firebase-firestore-ktx | 25.1.1 | 21 |
| com.google.firebase | firebase-messaging-ktx | 24.1.0 | 21 |
| com.google.firebase | firebase-storage-ktx | 21.0.1 | 21 |
| com.google.firebase | firebase-crashlytics-ktx | 19.3.0 | 21 |
| com.google.firebase | firebase-analytics-ktx | 22.1.2 | 21 |
| com.google.firebase | firebase-config-ktx | 22.0.1 | 21 |
| com.google.firebase | firebase-perf-ktx | 21.0.3 | 21 |
| com.google.firebase | firebase-appcheck-ktx | 18.0.0 | 21 |
| com.google.firebase | firebase-appcheck-playintegrity | 18.0.0 | 21 |

**Direct-dependency floor: minSdk 23** (set by firebase-auth-ktx 23.1.0).

Facts:
- minSdk 21 is NOT possible: firebase-auth-ktx 23.1.0 declares minSdk 23.
- Configured minSdk 24 (native-app/build.gradle) is above the direct floor (23). Tracked APK downloads/sokohai-1.0.1-2.apk also reports minSdkVersion 24 (aapt2 dump badging).
- downloads/sokohai-android.json had minSdk null and targetSdk null; corrected to 24 / 36 from the APK (aapt2).

Limits (not verified here):
- Transitive AARs (Play Services, Firebase internals, AndroidX transitive) were NOT resolved. A transitive minSdk above 23 could raise the floor. Verify with `./gradlew :app:dependencies` / `:app:checkDebugAarMetadata` on a capable machine or CI.
- jar-only artifacts (kotlinx, okhttp, desugar_jdk_libs) have no manifest and are not counted.

Owner decision D5 (release policy, not changed by this work): keep minSdk 24 (current, consistent across build.gradle, APK, docs) or lower to 23 (the direct-dependency floor; widens device support but needs device testing on Android 6.0 and a new release build).
