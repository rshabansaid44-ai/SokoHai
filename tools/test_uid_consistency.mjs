#!/usr/bin/env node
/* [UID CONSISTENCY 2026-12-25] tools/test_uid_consistency.mjs
 *
 * SHERIA: document ya `users/{id}` inatumia Firebase Auth UID kama ID yake.
 * `currentUserData.docId` ni NAKALA ya UID (inasomwa kutoka `docSnap.id`),
 * na inaweza kuwa isiyo ya kawaida baada ya kubadilisha akaunti.
 *
 * TATIZO LILILOTHIBITISHWA: tovuti sita zilitumia `docId` kama ID ya KUANDIKA
 * (cart, following/followers, muktadha wa malipo, DP). Andiko lilikuwa
 * likipatikana kwa document ya MTU MWINGINE ikiwa kumbukumbu ilikuwa ya zamani.
 *
 *   A. mpangilio halisi (UID ya Auth ndiyo mtage; docId ni akiba)
 *   B. utambuzi wa kumbukumbu ya akaunti nyingine
 *   C. wiring — tovuti zote sita zimetumia mpangilio halisi
 *   D. linzi dhidi ya kuchanganya akaunti kwenye listener ya wasifu
 *   E. umiliki — rekodi haionekani kwa mmiliki mwingine
 *
 *   node tools/test_uid_consistency.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveUserDocId, canonicalUserDocId, profileBelongsToAuth,
  resolveOwnerId, ownerKeyOf, isOwnedBy, OWNER_KEYS
} from '../shared/identity-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ===================== A. mpangilio halisi ya ID ======================== */

{
  const r = resolveUserDocId({ uid: 'AUTH_UID' }, { docId: 'STALE_DOC' });
  ok('ID: UID ya Auth hushinda docId iliyohifadhiwa', r.id === 'AUTH_UID', r.id);
  ok('ID: chanzo ni authUid', r.source === 'authUid', r.source);
  ok('ID: kumbukumbu isiyolingana huitambuliwa', r.staleProfile === true);

  ok('ID: docId hutumiwa TU kama UID haipo',
    resolveUserDocId(null, { docId: 'CACHED' }).id === 'CACHED');
  ok('ID: chanzo ni cachedProfile kama UID haipo',
    resolveUserDocId({}, { docId: 'CACHED' }).source === 'cachedProfile');
  ok('ID: hakuna chochote => tupu, si "undefined"',
    resolveUserDocId(null, null).id === '' && resolveUserDocId({}, {}).source === 'none');
  ok('ID: canonicalUserDocId hurudisha ID tu',
    canonicalUserDocId({ uid: 'AUTH_UID' }, { docId: 'STALE' }) === 'AUTH_UID');
  ok('ID: user.id huruhusiwa kama mbadala wa user.uid',
    resolveUserDocId({ id: 'FROM_ID' }, null).id === 'FROM_ID');
  ok('ID: UID safi (nafasi ziliondolewa)',
    resolveUserDocId({ uid: '  AUTH_UID  ' }, null).id === 'AUTH_UID');
  ok('ID: profile.uid huruhusiwa kama nakala',
    resolveUserDocId(null, { uid: 'PROFILE_UID' }).id === 'PROFILE_UID');
  ok('ID: UID halisi haibadiliki kwa sababu ya docId',
    canonicalUserDocId({ uid: 'REAL' }, { docId: 'OTHER' }) === 'REAL');
  ok('ID: vigezo visivyotarajiwa havasababishi hitilafu',
    resolveUserDocId('sio-objekti', 'sio-objekti').id === '' &&
    resolveUserDocId(undefined, undefined).source === 'none');
}

/* ================= B. utambuzi wa akaunti nyingine ====================== */

{
  ok('linzi: wasifu wa UID sawa unakubaliwa', profileBelongsToAuth({ uid: 'A' }, { docId: 'A' }) === true);
  ok('linzi: wasifu wa UID tofauti HAkubaliwi', profileBelongsToAuth({ uid: 'A' }, { docId: 'B' }) === false);
  ok('linzi: wasifu bila docId unaendana (hakuna cha kukosea)',
    profileBelongsToAuth({ uid: 'A' }, { fullName: 'Amina' }) === true);
  ok('linzi: bila UID ya Auth, hakuna hukumu (hakuna cha kulinganisha)',
    profileBelongsToAuth(null, { docId: 'B' }) === false);
  ok('linzi: profile.uid pia hulinganishwa',
    profileBelongsToAuth({ uid: 'A' }, { uid: 'B' }) === false);
}

/* ========================= C. wiring kwenye app ========================= */

{
  const bs = read('js/app/00-bootstrap.js');
  const prod = read('js/app/07-product.js');
  const forms = read('js/app/05-forms.js');
  const ann = read('js/app/09-feed-announcements.js');
  const escrow = read('js/app/04-orders-escrow.js');
  const pay = read('js/app/21-sokopay.js');
  const cart = read('js/app/23-smart-cart.js');
  const engage = read('js/app/28-buyer-engagement.js');

  ok('wiring: mpangilio umeingizwa kwenye skh',
    /skh\.resolveUserDocId = resolveUserDocId/.test(bs) &&
    /skh\.canonicalUserDocId = canonicalUserDocId/.test(bs) &&
    /skh\.profileBelongsToAuth = profileBelongsToAuth/.test(bs));

  // smartCartSave
  ok('wiring: smartCartSave hutumia mpangilio halisi',
    /skh\.smartCartSave = function smartCartSave\(\)\{[\s\S]{0,700}?skh\.resolveUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(bs));
  ok('wiring: smartCartSave haandiki kwa docId pekee',
    !/if\(skh\.currentUserData\?\.docId\) skh\.updateDoc\(skh\.doc\(skh\.db,'users',skh\.currentUserData\.docId\)/.test(bs));
  ok('wiring: smartCartSave hutoa onyo la kumbukumbu isiyolingana',
    /who\.staleProfile/.test(bs));

  // 07-product.js
  ok('wiring: toggleFollow hutumia UID ya lengwa (si docId ya kadi)',
    /const targetDocRef = skh\.doc\(skh\.db, "users", targetUid\);/.test(prod));
  ok('wiring: toggleFollow haandiki kwa docId ya lengwa',
    !/cardTarget\.data\(\) \|\| \{\}\)\.docId \|\| targetUid/.test(prod));
  ok('wiring: toggleFollow hutumia mpangilio halisi kwa nafsi yake',
    /skh\.resolveUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(prod));
  ok('wiring: toggleFollow huzuia andiko kama hakuna ID',
    /if \(!myDocRef\) \{/.test(prod));
  ok('wiring: removeFromCart hutumia mpangilio halisi',
    /_cartWho = \(typeof skh\.resolveUserDocId === 'function'\)[\s\S]{0,300}?skh\.resolveUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(prod));

  // [2026-12-25 FIX] Tatu zaidi za sita zilizokosewa kwenye ripoti ya kwanza.
  // 21-sokopay.js ilikuwa ikiandika akaunti ya malipo kwa `currentUserData.docId`
  // moja kwa moja — data ya mtumiaji mwingine ingeweza kupatikana.
  ok('wiring: sokopay haandiki akaunti ya malipo kwa docId pekee',
    !/skh\.updateDoc\(skh\.doc\(skh\.db, "users", skh\.currentUserData\.docId\)/.test(pay));
  ok('wiring: sokopay hutumia mpangilio halisi',
    /skh\.resolveUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(pay));
  ok('wiring: sokopay huzuia andiko bila ID',
    /if \(!_who\.id\) throw new Error/.test(pay));

  ok('wiring: smart-cart writeCart haandiki kwa docId pekee',
    !/if\(skh\.currentUserData\?\.docId\) skh\.updateDoc\(skh\.doc\(skh\.db,'users',skh\.currentUserData\.docId\)/.test(cart));
  ok('wiring: smart-cart writeCart hutumia mpangilio halisi',
    /skh\.resolveUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(cart));
  ok('wiring: smart-cart writeCart huzuia andiko bila ID',
    /if \(who\.id\) skh\.updateDoc\(skh\.doc\(skh\.db, 'users', who\.id\)/.test(cart));

  ok('wiring: buyer-engagement haandiki kwa docId pekee',
    !/skh\.doc\(skh\.db, "users", skh\.currentUserData && skh\.currentUserData\.docId \? skh\.currentUserData\.docId : skh\.currentUser\.uid\)/.test(engage));
  ok('wiring: buyer-engagement hutumia mpangilio halisi',
    /skh\.resolveUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(engage));
  ok('wiring: removeFromCart haandiki kwa docId pekee',
    !/if\(skh\.currentUserData && skh\.currentUserData\.docId\)/.test(prod));

  // 05-forms.js — the precedence flip is the whole point
  ok('wiring: DP hutumia mpangilio halisi', /skh\.canonicalUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(forms));
  ok('wiring: MPANGILIO UMEBADILIKA — UID kwanza, docId nyuma',
    !/const _userDocId = \(skh\.currentUserData && skh\.currentUserData\.docId\) \|\| \(skh\.currentUser && skh\.currentUser\.uid\)/.test(forms));
  ok('wiring: fallback ya DP pia ina UID kwanza',
    /\(skh\.currentUser && skh\.currentUser\.uid\) \|\| \(skh\.currentUserData && skh\.currentUserData\.docId\)/.test(forms));

  // 09-feed-announcements.js
  ok('wiring: muktadha wa malipo hutumia UID halisi',
    /skh\.canonicalUserDocId\(skh\.currentUser, skh\.currentUserData\)/.test(ann));
  ok('wiring: muktadha wa malipo hautumi docId pekee',
    !/docId: \(skh\.currentUserData && skh\.currentUserData\.docId\) \|\| null/.test(ann));
}

/* ============== D. linzi dhidi ya kuchanganya akaunti =================== */

{
  const escrow = read('js/app/04-orders-escrow.js');
  ok('linzi: listener ya wasifu hulinda dhidi ya akaunti iliyobadilika',
    /const _liveUid = \(skh\.auth && skh\.auth\.currentUser && skh\.auth\.currentUser\.uid\) \|\| ''/.test(escrow) &&
    /if \(_liveUid && docSnap\.id && _liveUid !== docSnap\.id\) return;/.test(escrow));
  ok('linzi: currentUserData hupata uid na docId kutoka ID halisi',
    /skh\.currentUserData = \{ \.\.\.docSnap\.data\(\), docId: docSnap\.id, uid: docSnap\.id \};/.test(escrow));
  ok('linzi: listener ya zamani hufungwa kabla ya mpya',
    /if \(skh\.userUnsubscribe\) \{[\s\S]{0,120}?skh\.userUnsubscribe\(\);[\s\S]{0,80}?skh\.userUnsubscribe = null;/.test(escrow));
  ok('linzi: listener husomwa kwa UID ya mtu anayeingia',
    /skh\.onSnapshot\(skh\.doc\(skh\.db, "users", user\.uid\)/.test(escrow));
}

/* ======================= E. umiliki halisi ============================== */

{
  // A listing owned by A must never resolve to B, whatever field order it uses.
  const doc = { userId: 'OWNER_A', sellerId: 'MIGRATION_A', ownerId: 'THIRD' };
  ok('umiliki: userId ndiyo mtage (sawa na firestore.rules)',
    resolveOwnerId(doc) === 'OWNER_A' && ownerKeyOf(doc) === 'userId');
  ok('umiliki: OWNER_KEYS huanza na userId', OWNER_KEYS[0] === 'userId');
  ok('umiliki: OWNER_KEYS haina ufunguo wa mmiliki wa mmteja',
    !OWNER_KEYS.some(k => /^(buyerId|customerId|managedByAgentUid)$/.test(k)));
  ok('umiliki: rekodi HAIfikii mtu asiye mmiliki',
    isOwnedBy(doc, 'OWNER_A') === true && isOwnedBy(doc, 'THIRD') === false && isOwnedBy(doc, 'MIGRATION_A') === false);
  ok('umiliki: rekodi bila ufunguo wa mmiliki haifiki mtu yeyote',
    isOwnedBy({ title: 'x' }, 'OWNER_A') === false);
  ok('umiliki: rekodi tupu haifiki mtu yeyote',
    isOwnedBy(null, 'OWNER_A') === false && isOwnedBy(undefined, 'OWNER_A') === false);

  // The four ownership shapes the app actually writes.
  const shapes = {
    products:  { userId: 'U', title: 'p' },
    services:  { providerId: 'U', title: 's' },
    transport: { driverId: 'U', title: 'd' },
    posts:     { authorId: 'U', text: 't' }
  };
  ok('umiliki: kila umbo la rekodi linapata mmiliki ule ule',
    Object.keys(shapes).every(k => resolveOwnerId(shapes[k]) === 'U'),
    JSON.stringify(Object.keys(shapes).map(k => k + '=' + resolveOwnerId(shapes[k]))));
  ok('umiliki: umbo moja haitajenga UID ngenge',
    Object.keys(shapes).every(k => resolveOwnerId(shapes[k]) === resolveUserDocId({ uid: 'U' }, null).id));
}

console.log(`\nUID CONSISTENCY: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
