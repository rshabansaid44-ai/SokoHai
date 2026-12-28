/* [IDENTITY UNIFICATION 2026-12-25] shared/identity-core.mjs
 *
 * ONE ACCOUNT PER EMAIL — the rules, in one place, pure (no Firebase import,
 * no DOM, no side effects) so every surface (web, Android, tests) reasons about
 * identity identically.
 *
 * WHAT WAS WRONG
 *   `doGoogleLogin()` called `signInWithPopup()` and, when Firebase answered
 *   `auth/account-exists-with-different-credential`, it only showed an alert and
 *   stopped. `linkWithCredential` / `fetchSignInMethodsForEmail` /
 *   `signInWithCredential` were not even imported. Result: a person who
 *   registered with e-mail + password and later pressed "Continue with Google"
 *   could never be unified — and every listing they had published stayed owned
 *   by the *other* uid, which is exactly the "my data shows up somewhere else"
 *   symptom.
 *
 * WHAT THIS FILE DECIDES (and nothing else)
 *   1. e-mail normalisation (trim + NFKC + lower case) — one form, everywhere;
 *   2. what to DO about a Firebase auth error (link / sign in / fail);
 *   3. which field of a listing document is its owner — one resolver, so feed,
 *      profile, search and dashboard can never disagree about ownership;
 *   4. what may be written to a profile when two identities are unified.
 *
 * HARD RULES
 *   - never claim an account for an e-mail that was not proven (the proof is the
 *     provider credential Firebase hands back, or the password the user types);
 *   - never reassign, merge or delete a uid — that is a production migration and
 *     needs its own approved plan (see docs/IDENTITY-MIGRATION-PLAN.md);
 *   - never invent an e-mail, a uid or an owner id.
 */

export const PROVIDER_IDS = Object.freeze([
  'password', 'google.com', 'phone', 'facebook.com', 'apple.com', 'twitter.com', 'github.com', 'microsoft.com', 'yahoo.com'
]);

/* ------------------------------------------------------------------ e-mail -- */

/** trim + NFKC + lower case. Dots, plus-tags and domains are NEVER rewritten. */
export function normalizeEmail(value) {
  const raw = String(value == null ? '' : value);
  if (!raw) return '';
  try { return raw.normalize('NFKC').trim().toLowerCase(); }
  catch (e) { return raw.trim().toLowerCase(); }
}

export function isValidEmail(value) {
  return /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(normalizeEmail(value));
}

export function isSameEmail(a, b) {
  const x = normalizeEmail(a), y = normalizeEmail(b);
  return !!x && x === y;
}

/** A masked form for logs/UI — never the full address. */
export function maskEmail(value) {
  const e = normalizeEmail(value);
  const at = e.indexOf('@');
  if (at <= 0) return e ? '***' : '';
  return e[0] + '*'.repeat(Math.min(6, at - 1)) + e.slice(at);
}

/* ------------------------------------------------------- auth error -> plan -- */

/**
 * Turn a Firebase Auth error into an explicit instruction for the caller.
 *
 * @returns {{action: string, email?: string, pendingCredential?: object,
 *            providerId?: string, reason?: string}}
 *   action:
 *     'link'            the e-mail already has an account with ANOTHER provider;
 *                       the user must prove ownership (password, or a fresh
 *                       sign-in with that provider) and then we link the pending
 *                       credential Firebase returned. This is the ONLY path that
 *                       unifies two identities, and it never guesses.
 *     'existing'        a sign-UP was attempted for an e-mail that already has an
 *                       account (auth/email-already-in-use). Offer sign-in/link.
 *     'bad-credentials' the password/identity the user typed is wrong.
 *     'cancelled'       the user closed the popup — a choice, not an error.
 *     'fail'            anything else; show a friendly message.
 */
export function planForAuthError(err, opts = {}) {
  const code = String((err && err.code) || '');
  const pending = (err && err.credential) || (opts && opts.pendingCredential) || null;
  const email = normalizeEmail((err && err.email) || (opts && opts.email) || '');
  const providerId = String((pending && pending.providerId) || (opts && opts.providerId) || '');
  const base = { reason: code || 'unknown', code, email, pendingCredential: pending, providerId };
  switch (code) {
    case 'auth/account-exists-with-different-credential':
      return Object.assign({}, base, { action: 'link' });
    case 'auth/email-already-in-use':
      return Object.assign({}, base, { action: 'existing' });
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-login-credentials':
      return Object.assign({}, base, { action: 'bad-credentials' });
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return Object.assign({}, base, { action: 'cancelled' });
    default:
      return Object.assign({}, base, { action: 'fail' });
  }
}

/**
 * Given the sign-in methods Firebase reports for an e-mail, what should the UI
 * offer? `fetchSignInMethodsForEmail` returns [] when enumeration protection is
 * on — that is NOT "no account", it is "unknown", and must never be treated as
 * permission to create a new one.
 */
export function planForMethods(methods, opts = {}) {
  const list = Array.isArray(methods) ? methods.map(String) : [];
  const hasPassword = list.indexOf('password') !== -1;
  const hasGoogle = list.indexOf('google.com') !== -1;
  const known = list.length > 0;
  return {
    methods: list,
    known: known,
    hasPassword: hasPassword,
    hasGoogle: hasGoogle,
    /** 'unknown' when the provider refuses to disclose (enumeration protection). */
    status: known ? 'known' : 'unknown',
    /** Can the user prove ownership with a password right now? */
    canLinkWithPassword: known && hasPassword,
    /** Is Google already linked to that account? */
    googleAlreadyLinked: known && hasGoogle
  };
}

/* ------------------------------------------------------- ownership resolver -- */

/**
 * Field names that carry OWNERSHIP of a listing/post, in precedence order.
 *
 * The order is NOT arbitrary: it follows `firestore.rules`, which is the
 * authority on who may edit a document —
 *   ownsProduct(data) / ownsService(data):  data.userId == request.auth.uid
 *   ownsByField(data):                      userId, then ownerId, then uid
 * so `userId` must win on the client too. Before this, each surface picked its
 * own order (`data.userId || data.sellerId` in the feed, `x.sellerId || x.userId
 * || x.ownerId` in the cart, `s.providerId || s.sellerId || s.userId` in chat).
 * When one document carried two different values, tapping the same seller opened
 * a DIFFERENT profile depending on which surface you came from — one listing,
 * several identities. That is the "my data shows up somewhere else" symptom.
 *
 * Deliberately excludes buyer-side keys (buyerId, customerId, senderId,
 * matchedProviderIds): a buyer id is not an owner id, and mixing the two is how
 * one user's dashboard ends up showing somebody else's listings.
 * `managedByAgentUid` is also excluded: the rules treat an agent's management
 * marker as a separate, approval-gated relationship — never as ownership.
 */
export const OWNER_KEYS = Object.freeze(['userId', 'ownerId', 'sellerId', 'providerId', 'driverId', 'uid', 'authorId', 'memberUid']);

const txt = v => String(v == null ? '' : v).trim();

/**
 * The owner id of a listing/post document, or '' when the document carries none.
 * ONE resolver for feed, profile, search, dashboard, chat and notifications.
 */
export function resolveOwnerId(doc) {
  if (!doc || typeof doc !== 'object') return '';
  for (let i = 0; i < OWNER_KEYS.length; i++) {
    const v = txt(doc[OWNER_KEYS[i]]);
    if (v) return v;
  }
  return '';
}

/** Which field supplied the owner id (for diagnostics / migration reports). */
export function ownerKeyOf(doc) {
  if (!doc || typeof doc !== 'object') return '';
  for (let i = 0; i < OWNER_KEYS.length; i++) if (txt(doc[OWNER_KEYS[i]])) return OWNER_KEYS[i];
  return '';
}

/** Does this listing belong to `uid`? Case-sensitive: uids are opaque ids. */
export function isOwnedBy(doc, uid) {
  const u = txt(uid);
  return !!u && resolveOwnerId(doc) === u;
}

/** Two identities (uid or e-mail) refer to the same person? */
export function sameIdentity(a, b) {
  if (a == null || b == null) return false;
  const sa = txt(a), sb = txt(b);
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  return isSameEmail(sa, sb);
}

/* ------------------------------------------------------- profile unification -- */

/**
 * The fields a profile document may gain when a second provider is linked to an
 * EXISTING account. Additive only: it never changes `uid`, never clears fields,
 * never rewrites `createdAt`, and never claims the account for an unproven
 * e-mail (the caller must have completed the linking flow first).
 */
/* ---------------------------------------------------------------------------
   KANONI KATI YA UID YA AUTH NA `docId` YA WASIFU   [UID CONSISTENCY 2026-12-25]

   SHERIA: document ya `users/{id}` inatumia Firebase Auth UID kama ID yake
   (`doSignup` inaandika `users/{user.uid}`, na `04-orders-escrow.js` inasoma
   `users/{user.uid}` kisha kuongeza `docId: docSnap.id` — yaani `docId` ni
   NAKALA ya UID, si kitu tofauti).

   TATIZO LILILOTHIBITISHWA:
     Tovuti sita zilitumia `skh.currentUserData.docId` kama ID ya kuandika:
       00-bootstrap.js      smartCartSave      -> cart
       07-product.js        follow/unfollow    -> following / followers
       07-product.js        removeFromCart     -> cart
       09-feed-announcements kifurishi          -> muktadha wa malipo
       05-forms.js          DP                 -> photoURL
       04-orders-escrow.js  (chanzo cha `docId`)
     `currentUserData` ni kumbukumbu inayohifadhiwa. Baada ya kubadilisha
     akaunti (au kabla ya profile kupakia), `docId` inaweza kuwa ya MTU
     MWINGINE — hivyo andiko linaenda kwenye document ya mtu mwingine.
     Hii ndiyo "data ya akaunti moja inaenda kwa nyingine".

   SULUHISHO: chanzo cha mwishi daima ni UID HALISI ya Auth. `docId` ni
   nakala ya akiba tu, inayotumiwa TU ikiwa UID haipo kabisa.
   --------------------------------------------------------------------------- */

/**
 * Pata ID halisi ya document ya `users/{id}` kwa mtumiaji anayeingia.
 * @param {object|null} user    `skh.currentUser` (ana `uid` ya Firebase Auth).
 * @param {object|null} profile `skh.currentUserData` (inaweza kuwa `docId`).
 * @returns {{id:string, source:'authUid'|'cachedProfile'|'none', staleProfile:boolean}}
 *   `staleProfile: true` = kumbukumbu ya wasifu ni ya UID tofauti — dalili ya
 *   kubadilisha akaunti bila kusafisha. Inaripotiwa, HAIBADILISHI data.
 */
export function resolveUserDocId(user, profile) {
  const u = (user && typeof user === 'object') ? user : {};
  const p = (profile && typeof profile === 'object') ? profile : {};
  const uid = String(u.uid || u.id || '').trim();
  const cached = String(p.uid || p.docId || '').trim();

  if (uid) {
    return { id: uid, source: 'authUid', staleProfile: !!cached && cached !== uid };
  }
  if (cached) {
    // Hakuna UID ya Auth — tumia kilicho hifadhiwa (tunapo, lakini si kawaida).
    return { id: cached, source: 'cachedProfile', staleProfile: false };
  }
  return { id: '', source: 'none', staleProfile: false };
}

/**
 * Je, kumbukumbu ya wasifu inamhusu mtumiaji anayeingia SASA?
 * Inatumiwa kugundua "data ya akaunti nyingine" kabla ya kuandika.
 * @returns {boolean} true kama inaendana, au kama hakuna vya kulinganisha.
 */
export function profileBelongsToAuth(user, profile) {
  const r = resolveUserDocId(user, profile);
  return !r.staleProfile && !(r.source === 'cachedProfile' && !String((user || {}).uid || '').trim());
}

/**
 * Ref ya document ya `users/{id}` kwa mtumiaji anayeingia — safi, bila
 * kuhitaji Firebase (inairudisha tu ID; mteja huitumia `skh.doc`).
 * @returns {string} ID, au '' kama haipo.
 */
export function canonicalUserDocId(user, profile) {
  return resolveUserDocId(user, profile).id;
}

export function linkProfilePatch(profile, { providerId, email, now } = {}) {
  const p = profile && typeof profile === 'object' ? profile : {};
  const patch = {};
  const e = normalizeEmail(email || p.email);
  if (e && !isSameEmail(p.email, e)) patch.email = e;
  const providers = Array.isArray(p.linkedProviders) ? p.linkedProviders.map(txt).filter(Boolean) : [];
  const pid = txt(providerId);
  if (pid && providers.indexOf(pid) === -1) patch.linkedProviders = providers.concat(pid);
  patch.lastIdentityCheckAt = String(now || new Date().toISOString());
  return patch;
}

/**
 * Legacy duplicate detection: a profile whose e-mail already exists under a
 * DIFFERENT uid. Reported, never auto-merged — merging means moving listings
 * between owners and that is a production migration requiring approval.
 */
export function detectDuplicateProfile(candidate, existing) {
  const c = candidate || {}, e = existing || null;
  if (!e) return { duplicate: false, reason: 'no-existing-profile' };
  const cUid = txt(c.uid), eUid = txt(e.uid);
  if (!cUid || !eUid) return { duplicate: false, reason: 'missing-uid' };
  if (cUid === eUid) return { duplicate: false, reason: 'same-uid' };
  if (!isSameEmail(c.email, e.email)) return { duplicate: false, reason: 'different-email' };
  return { duplicate: true, reason: 'same-email-different-uid', primaryUid: eUid, duplicateUid: cUid, email: normalizeEmail(e.email) };
}

/* --------------------------------------------------------------- messages -- */

const MESSAGES = {
  sw: {
    linkNeeded: 'Akaunti yenye barua pepe hii tayari ipo. Ingia kwa nenosiri lako mara moja ili kuunganisha akaunti yako ya Google — data yako yote itabaki pale.',
    linkDone: 'Akaunti yako ya Google imeunganishwa. Data yako yote iko hapa.',
    linkBadPassword: 'Nenosiri si sahihi. Jaribu tena, au tumia "Umesahau nenosiri".',
    linkProviderOnly: 'Akaunti hii inatumia njia nyingine ya kuingia. Ingia kwa njia hiyo kwanza, kisha unganishe Google.',
    existingAccount: 'Barua pepe hii tayari imesajiliwa. Ingia badala ya kujisajili tena.',
    unknownMethods: 'Hatukuweza kuthibitisha njia ya kuingia kwa sasa. Jaribu tena baadaye.'
  },
  en: {
    linkNeeded: 'An account with this email already exists. Sign in with your password once to link your Google account — none of your data will be lost.',
    linkDone: 'Your Google account is linked. All of your data is here.',
    linkBadPassword: 'That password is not right. Try again, or use "Forgot password".',
    linkProviderOnly: 'This account uses a different sign-in method. Sign in with it first, then link Google.',
    existingAccount: 'This email is already registered. Sign in instead of creating a new account.',
    unknownMethods: 'We could not confirm the sign-in method right now. Please try again later.'
  }
};

/** Bilingual, friendly copy. Never leaks whether an e-mail exists. */
export function message(lang, key) {
  const l = String(lang || 'sw').toLowerCase() === 'en' ? 'en' : 'sw';
  return (MESSAGES[l] && MESSAGES[l][key]) || (MESSAGES.sw[key] || key);
}
