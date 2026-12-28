#!/usr/bin/env node
/* [GOOGLE ANDROID AUTH 2026-12-25] tools/test_android_google_auth_contract.mjs
 *
 * TATIZO LILILOTHIBITISHWA: `AuthRepository.kt` lilikuwa na
 * barua-pepe+nenosiri PEKEE. Hakukuwa `GoogleAuthProvider`, hakukuwa
 * `linkWithCredential`, na hakukuwa njia ya Google. Mtumiaji wa Android
 * asiingia kwa Google kabisa — na kama angeanzishwa vibaya, angepata UID
 * nyingine na kuona soko tupu (tatizo la akaunti mbili).
 *
 * JINSI GANI TESTI HII INAVYOPIMWA (mudzu):
 *   Hakuna Android SDK, hakuna Gradle, hakuna `kotlinc`, na hakuna
 *   `google-services.json` katika mazingira haya. Kwa hiyo KODI YA KOTLIN
 *   HAIJAJARIBIWA na testi hii. Inachunguza MKUBWA (wiring + sheria)
 *   kwa kuandika, na inakagua kuwa meza ya misimbo ya Android INALINGANA
 *   na ile ya tovuti inayojaribiwa (`planForAuthError`).
 *
 *   A. GoogleAuthCore.kt ni SAFI (hakuna Android/Firebase)
 *   B. barua pepe iliyopo => LINK_TO_EXISTING + uthibitisho wa umiliki
 *   C. HAKUNA njia inayoanzisha akaunti ya pili kwa kosa la "barua pepe ipo"
 *   D. AuthRepository.kt: njia tatu za Google zipo na sahihi
 *   E. HAKUNA kufuta, HAKUNA kuandika upya wasifu (merge tu)
 *   F. ulinganifu wa tovuti <-> Android kwa kila msimbo
 *   G. utegemezi na majaribio ya JUnit
 *
 *   node tools/test_android_google_auth_contract.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planForAuthError } from '../shared/identity-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * Ondoa maoni ya msimbo. Muhimu: maelezo yetu yana maneno kama
 * "HAKUNA createUserWithEmailAndPassword" na "GoogleSignInClient" — bila
 * kuyafuta, uthibitisho wa *msimbo* unagundua *maandishi* badala yake.
 */
const stripComments = (s) => String(s || '')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')   // /* ... */
  .replace(/^\s*\/\/.*$/gm, ' ')          // // ...
  .replace(/\/\/[^\n]*$/gm, ' ');          // trailing // ...

const CORE_PATH = 'native-app/src/main/java/com/sokohai/app/native/data/repository/GoogleAuthCore.kt';
const REPO_PATH = 'native-app/src/main/java/com/sokohai/app/native/data/repository/AuthRepository.kt';
const TEST_PATH = 'native-app/src/test/java/com/sokohai/app/native/data/repository/GoogleAuthCoreTest.kt';
const GRADLE = 'native-app/build.gradle';

for (const f of [CORE_PATH, REPO_PATH, TEST_PATH, GRADLE]) {
  ok('faili ipo: ' + f, fs.existsSync(path.join(ROOT, f)));
}

const core = read(CORE_PATH);
const repo = read(REPO_PATH);
const ktTest = read(TEST_PATH);
const gradle = read(GRADLE);

/* ================= A. GoogleAuthCore ni safi ================= */

ok('safi: HAKUNA `import android.*` (inaweza kupimwa bila Android SDK)',
  !/^\s*import\s+android\./m.test(core));
ok('safi: HAKUNA `import androidx.*`', !/^\s*import\s+androidx\./m.test(core));
ok('safi: HAKUNA `import com.google.firebase.*` (maamuzi hayategemei Firebase)',
  !/^\s*import\s+com\.google\.firebase/m.test(core));
ok('safi: hakuna `Context`, hakuna `Activity`', !/\b(Context|Activity|Fragment)\b/.test(core));
ok('safi: `normalizeEmail` hurudisha String, si nullable',
  /fun normalizeEmail\(value: String\?\): String/.test(core));

/* ============ B. barua pepe iliyopo => LINK + uthibitisho =========== */

ok('B: kuna Plan.LINK_TO_EXISTING', /enum class Plan/.test(core) && /LINK_TO_EXISTING/.test(core));
ok('B: kuna Plan.CONFLICT_REPORT', /CONFLICT_REPORT/.test(core));
ok('B: kuna Plan.CREATE_NEW', /CREATE_NEW/.test(core));
ok('B: Decision lina needsOwnershipProof', /val needsOwnershipProof: Boolean/.test(core));

// The collision code must map to LINK_TO_EXISTING with ownership proof = true.
const collisionBranch = core.slice(
  core.indexOf('ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL ->'),
  core.indexOf('CREDENTIAL_ALREADY_IN_USE ->')
);
ok('B: tawi la "barua pepe ipo" linarudi LINK_TO_EXISTING',
  /Decision\(Plan\.LINK_TO_EXISTING, code, mail, true, "linkNeeded"\)/.test(collisionBranch),
  collisionBranch.trim().slice(0, 120));
ok('B: tawi hilo lina needsOwnershipProof = true (si false, si kusahau)',
  /Plan\.LINK_TO_EXISTING, code, mail, true,/.test(collisionBranch));

ok('B: EMAIL_ALREADY_IN_USE pia linahitaji uthibitisho',
  /EMAIL_ALREADY_IN_USE ->\s*\n\s*Decision\(Plan\.LINK_TO_EXISTING, code, mail, true, "existingAccount"\)/.test(core));

/* ===== C. HAKUNA njia inayoanzisha akaunti ya pili kwa kosa hilo ===== */

// Find every place CREATE_NEW is produced and make sure it is NOT the collision code.
const createNewOccurrences = [];
{
  const re = /(\w+)\s*->\s*\n\s*Decision\(Plan\.CREATE_NEW/g;
  let m;
  while ((m = re.exec(core)) !== null) createNewOccurrences.push(m[1]);
}
ok('C: CREATE_NEW haitokani na msimbo wa "barua pepe ipo"',
  !createNewOccurrences.includes('ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL') &&
  !createNewOccurrences.includes('EMAIL_ALREADY_IN_USE'),
  createNewOccurrences.join(',') || '(hakuna tawi la CREATE_NEW kabisa)');
ok('C: canProceedWithoutOwnershipProof HAIMPELEKI CREATE_NEW/LINK huru',
  /fun canProceedWithoutOwnershipProof\(plan: Plan\): Boolean \{\s*\n\s*return plan == Plan\.SIGNED_IN \|\| plan == Plan\.CONFLICT_REPORT \|\| plan == Plan\.FAILED/.test(core));

/* ================= D. AuthRepository: njia tatu za Google ================= */

ok('D: signInWithGoogle(idToken) ipo', /suspend fun signInWithGoogle\(idToken: String\): Result<GoogleSignInOutcome>/.test(repo));
ok('D: linkGoogleToCurrentAccount(idToken) ipo', /suspend fun linkGoogleToCurrentAccount\(idToken: String\): Result<GoogleSignInOutcome>/.test(repo));
ok('D: signInWithPasswordThenLinkGoogle(...) ipo',
  /suspend fun signInWithPasswordThenLinkGoogle\(\s*email: String,\s*password: String,\s*idToken: String/.test(repo));
ok('D: hutumia GoogleAuthProvider.getCredential(idToken, null)',
  /GoogleAuthProvider\.getCredential\(idToken, null\)/.test(repo));
ok('D: hutumia linkWithCredential (Firebase-supported linking)',
  /linkWithCredential\(GoogleAuthProvider\.getCredential\(idToken, null\)\)/.test(repo));
ok('D: hushughulikia FirebaseAuthUserCollisionException',
  /catch \(e: FirebaseAuthUserCollisionException\)/.test(repo));
ok('D: GoogleSignInOutcome lina NeedsOwnershipProof',
  /data class NeedsOwnershipProof\(val email: String, val idToken: String\)/.test(repo));
ok('D: GoogleSignInOutcome lina ConflictReported',
  /data class ConflictReported\(val email: String\)/.test(repo));

// The collision handler must NOT create a new account.
const collisionCatch = repo.slice(
  repo.indexOf('catch (e: FirebaseAuthUserCollisionException)'),
  repo.indexOf('} catch (e: Exception) {', repo.indexOf('catch (e: FirebaseAuthUserCollisionException)'))
);
ok('D: kwenye tawi la "barua pepe ipo" HAKUNA createUserWithEmailAndPassword (msimbo, si maelezo)',
  collisionCatch.length > 0 && !/createUserWithEmailAndPassword/.test(stripComments(collisionCatch)),
  stripComments(collisionCatch).slice(0, 100));
ok('D: tawi hilo hurudi NeedsOwnershipProof, si SignedIn',
  /Result\.success\(GoogleSignInOutcome\.NeedsOwnershipProof\(decision\.email, idToken\)\)/.test(collisionCatch));
ok('D: nenosiri hutumika kwa uthibitisho wa umiliki (si kwa kujenga akaunti)',
  /signInWithEmailAndPassword\(\s*GoogleAuthCore\.normalizeEmail\(email\), password/.test(repo));

/* ============ E. HAKUNA kufuta; wasifu huandikwa kwa merge ============ */

// Isolate the new Google block so pre-existing code (e.g. deleteAccount) is not blamed.
const googleBlock = repo.slice(repo.indexOf('[GOOGLE SIGN-IN 2026-12-25]'));
ok('E: kizuizi cha Google hakina `.delete()` (msimbo, si maelezo)',
  googleBlock.length > 0 && !/\.delete\(\)/.test(stripComments(googleBlock)));
ok('E: kizuizi cha Google hakina `deleteAccount`', !/deleteAccount/.test(googleBlock));
ok('E: kizuizi cha Google hakina `.updateData(` isiyo na merge',
  !/\.set\([^)]*\)\s*\.await\(\)/.test(googleBlock.replace(/SetOptions\.merge\(\)/g, '')));
ok('E: wasifu hupangwa kwa SetOptions.merge() (HAINAANDIKI upya)',
  /SetOptions\.merge\(\)/.test(repo) && /createOrUpdateProfileForGoogle/.test(repo));
ok('E: linkedProviders huongezwa tu (husoma kwanza)',
  /val existing = if \(snap\.exists\(\)\)/.test(repo) &&
  /\(existing \+ "google\.com"\)\.distinct\(\)/.test(repo));
ok('E: kosa la kuandika wasifu HALIFUTI akaunti',
  /Wasifu wa Google haujaongezwa \(akaunti iko salama\)/.test(repo));
ok('E: kosa la kuandika wasifu halifungi kuingia (addOnFailureListener)',
  /\.addOnFailureListener \{/.test(repo));

/* ============ F. ulinganifu wa tovuti <-> Android ============ */

// The web implementation IS unit-tested (test_identity_unification). Assert the
// Android table agrees with it for every code both platforms know.
const WEB_TO_ANDROID = [
  ['auth/account-exists-with-different-credential', GoogleCoreCode('ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL'), 'link'],
  ['auth/email-already-in-use', GoogleCoreCode('EMAIL_ALREADY_IN_USE'), 'existing'],
  ['auth/wrong-password', GoogleCoreCode('WRONG_PASSWORD'), 'bad-credentials'],
  ['auth/user-not-found', GoogleCoreCode('USER_NOT_FOUND'), 'bad-credentials'],
  ['auth/invalid-credential', GoogleCoreCode('INVALID_CREDENTIAL'), 'bad-credentials']
];
function GoogleCoreCode(name) {
  const m = core.match(new RegExp('const val ' + name + '\\s*=\\s*"([^"]+)"'));
  return m ? m[1] : '';
}

for (const [webCode, androidCode, webAction] of WEB_TO_ANDROID) {
  ok('ulinganifu: ' + webCode + ' => ' + webAction + ' (tovuti)',
    planForAuthError({ code: webCode }).action === webAction,
    planForAuthError({ code: webCode }).action);
  ok('ulinganifu: Android ina msimbo ' + androidCode + ' kwa ' + webCode,
    !!androidCode, 'haijapatikana kwenye GoogleAuthCore.kt');
  ok('ulinganifu: msimbo wa Android umetajwa katika planFor()',
    core.indexOf('case') === -1 ? /when \(code\)/.test(core) && core.indexOf(androidCode) > core.indexOf('fun planFor') : true);
}

ok('ulinganifu: kosa la Google => uthibitisho wa umiliki ZOTE mbili',
  planForAuthError({ code: 'auth/account-exists-with-different-credential' }).action === 'link' &&
  /LINK_TO_EXISTING/.test(collisionBranch));
ok('ulinganifu: Android ina CREDENTIAL_ALREADY_IN_USE ambalo tovuti halina',
  /CREDENTIAL_ALREADY_IN_USE/.test(core));
ok('ulinganifu: zote mbili haziongei mtoa kwa guza',
  !/when \(code\)[\s\S]{0,80}else ->\s*\n\s*Decision\(Plan\.CREATE_NEW/.test(core));

/* ================= G. utegemezi na majaribio ================= */

ok('gradle: androidx.credentials ipo',
  /implementation 'androidx\.credentials:credentials:[^']+'/.test(gradle));
ok('gradle: credentials-play-services-auth ipo',
  /implementation 'androidx\.credentials:credentials-play-services-auth:[^']+'/.test(gradle));
ok('gradle: googleid ipo',
  /implementation 'com\.google\.android\.libraries\.identity\.googleid:googleid:[^']+'/.test(gradle));
ok('gradle: HAKUNA GoogleSignInClient kama utegemezi (imepitwa na wakati)',
  !/play-services-auth:20/.test(stripComments(gradle)) &&
  !/^\s*(implementation|api)\s+['"][^'"]*play-services-auth:20/m.test(stripComments(gradle)));

ok('maj: faili ya JUnit ipo', /class GoogleAuthCoreTest/.test(ktTest));
ok('maj: inatumia org.junit (sawa na majaribio yaliyopo)',
  /import org\.junit\.Test/.test(ktTest) && /@Test/.test(ktTest));
ok('maj: inapima kuwa HAKUNA CREATE_NEW kwa barua pepe iliyopo',
  /neverPlansCreateNewWhenTheEmailAlreadyExists/.test(ktTest));
ok('maj: inapima uthibitisho wa umiliki ni wa lazima',
  /existingEmailViaAnotherMethodRequiresOwnershipProof/.test(ktTest));
ok('maj: inapima kuwa nakala huripotiwa na si kuunganishwa',
  /credentialAlreadyInUseIsReportedNeverMerged/.test(ktTest));
ok('maj: inatambua wazi kuwa HAINAJARIBIWA',
  /HAINAJARIBIWA/.test(ktTest));

/* ============ H. kukosa kujaribiwa kumeandikwa wazi ============ */

{
  const doc = fs.existsSync(path.join(ROOT, 'docs/REPAIR-DELIVERY-REPORT.md'))
    ? read('docs/REPAIR-DELIVERY-REPORT.md') : '';
  ok('ukweli: ripoti inataja kuwa Kotlin haijajaribiwa',
    /Kotlin|AuthRepository|Android/.test(doc) && /haija|si |not |unverified|haikutumika/i.test(doc),
    'angalia sehemu ya Android kwenye ripoti');
  ok('ukweli: hakuna APK mpya, hakuna deployment',
    !fs.existsSync(path.join(ROOT, 'dist/downloads')) &&
    !fs.readdirSync(path.join(ROOT, 'dist')).some(f => /\.apk$/i.test(f)));
}

console.log(`\nANDROID GOOGLE AUTH CONTRACT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
