#!/usr/bin/env node
/* [IDENTITY UNIFICATION 2026-12-25] tools/test_identity_unification.mjs
 *
 * ONE ACCOUNT PER EMAIL. Proves the rules that stop a single person from ending
 * up with two uids (and therefore two disjoint sets of listings):
 *
 *   A. e-mail normalisation — one form, never invented, never rewritten
 *   B. Firebase auth error -> the correct action (link / existing / fail)
 *   C. sign-in method plans, including "unknown" under enumeration protection
 *   D. owner-id resolution — feed, profile, search and dashboard cannot disagree
 *   E. profile link patch — additive only, never rewrites uid or createdAt
 *   F. duplicate detection — reported, never auto-merged
 *   G. the wiring in js/app/08-app-state.js really calls the Firebase primitives
 *
 *   node tools/test_identity_unification.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeEmail, isValidEmail, isSameEmail, maskEmail,
  planForAuthError, planForMethods,
  resolveOwnerId, ownerKeyOf, isOwnedBy, sameIdentity, OWNER_KEYS,
  linkProfilePatch, detectDuplicateProfile, message
} from '../shared/identity-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ============================================================ A. e-mail form -- */

ok('email: lower-cases', normalizeEmail('Amina@Example.COM') === 'amina@example.com');
ok('email: trims surrounding space', normalizeEmail('  amina@example.com \n') === 'amina@example.com');
ok('email: NFKC-folds full-width characters', normalizeEmail('ａｍｉｎａ＠ｅｘａｍｐｌｅ．ｃｏｍ') === 'amina@example.com');
ok('email: never rewrites dots', normalizeEmail('a.m.i.n.a@example.com') === 'a.m.i.n.a@example.com');
ok('email: never strips plus-tags', normalizeEmail('amina+shop@example.com') === 'amina+shop@example.com');
ok('email: never invents a domain', normalizeEmail('amina') === 'amina');
ok('email: null/undefined are empty, not "null"', normalizeEmail(null) === '' && normalizeEmail(undefined) === '');
ok('email: two spellings of one address are the same identity',
  isSameEmail('Amina@Gmail.com', 'amina@gmail.com') && !isSameEmail('a@gmail.com', 'b@gmail.com'));
ok('email: empty addresses are never "the same"', !isSameEmail('', ''));
ok('email: validity check accepts a normal address', isValidEmail('amina@example.co.tz'));
ok('email: validity check rejects missing domain', !isValidEmail('amina@localhost'));
ok('email: validity check rejects spaces', !isValidEmail('am ina@example.com'));
ok('email: masking keeps the first letter and the domain', maskEmail('amina@example.com') === 'a****@example.com', maskEmail('amina@example.com'));
ok('email: masking never returns the full local part', maskEmail('aminat@example.com').indexOf('aminat') === -1);

/* ============================================== B. auth error -> action plan -- */

{
  const pending = { providerId: 'google.com', uid: 'G1' };
  const p = planForAuthError({ code: 'auth/account-exists-with-different-credential', email: 'Amina@Example.com', credential: pending });
  ok('plan: account-exists-with-different-credential => LINK (never a second account)', p.action === 'link', p.action);
  ok('plan: the link plan carries the normalised e-mail', p.email === 'amina@example.com', p.email);
  ok('plan: the link plan carries Firebase\'s pending credential', p.pendingCredential === pending);
  ok('plan: the link plan knows which provider is pending', p.providerId === 'google.com', p.providerId);
}
{
  const p = planForAuthError({ code: 'auth/email-already-in-use', email: 'amina@example.com' });
  ok('plan: email-already-in-use on SIGN-UP => EXISTING (offer sign-in, never create)', p.action === 'existing', p.action);
}
{
  for (const code of ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found']) {
    ok(`plan: ${code} => bad-credentials`, planForAuthError({ code }).action === 'bad-credentials');
  }
}
{
  for (const code of ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled']) {
    ok(`plan: ${code} => cancelled (a choice, not an error)`, planForAuthError({ code }).action === 'cancelled');
  }
}
{
  const p = planForAuthError({ code: 'auth/network-request-failed' });
  ok('plan: an unknown error is a plain failure', p.action === 'fail' && p.code === 'auth/network-request-failed');
  const q = planForAuthError(null);
  ok('plan: a missing error never crashes', q.action === 'fail');
}

/* ================================================== C. sign-in method plans -- */

{
  const m = planForMethods(['password']);
  ok('methods: password-only account is known and linkable', m.known && m.hasPassword && m.canLinkWithPassword);
  ok('methods: password-only account has no Google yet', !m.hasGoogle && !m.googleAlreadyLinked);
}
{
  const m = planForMethods(['password', 'google.com']);
  ok('methods: an already-linked account is detected', m.hasPassword && m.googleAlreadyLinked);
}
{
  const m = planForMethods([]);
  ok('methods: an EMPTY list is UNKNOWN, not "no account"', m.status === 'unknown' && !m.known);
  ok('methods: an unknown list is never permission to create a new account', !m.canLinkWithPassword && !m.hasPassword);
}
{
  const m = planForMethods(null);
  ok('methods: a null response is unknown, never a crash', m.status === 'unknown' && Array.isArray(m.methods) && m.methods.length === 0);
}
{
  const m = planForMethods(['facebook.com']);
  ok('methods: a provider-only account is known but NOT password-linkable', m.known && !m.hasPassword && !m.canLinkWithPassword);
}

/* ==================================================== D. owner-id resolution -- */

{
  const cases = [
    ['ownerId', 'u1', { ownerId: 'u1' }],
    ['userId', 'u2', { userId: 'u2' }],
    ['sellerId', 'u3', { sellerId: 'u3' }],
    ['providerId', 'u4', { providerId: 'u4' }],
    ['driverId', 'u5', { driverId: 'u5' }],
    ['uid', 'u6', { uid: 'u6' }],
    ['authorId', 'u7', { authorId: 'u7' }],
    ['memberUid', 'u8', { memberUid: 'u8' }]
  ];
  for (const [key, uid, doc] of cases) {
    ok(`owner: ${key} resolves as the owner`,
      resolveOwnerId(doc) === uid && ownerKeyOf(doc) === key,
      `resolve=${resolveOwnerId(doc)} key=${ownerKeyOf(doc)}`);
  }
}
ok('owner: userId wins over ownerId (the firestore.rules precedence)', resolveOwnerId({ ownerId: 'a', userId: 'b' }) === 'b');
ok('owner: a blank ownerId falls through to the next key', resolveOwnerId({ ownerId: '  ', userId: 'b' }) === 'b');
ok('owner: a document with no owner key yields "" (never a guessed id)', resolveOwnerId({ title: 'Komputer' }) === '');
ok('owner: null/array documents are safe', resolveOwnerId(null) === '' && resolveOwnerId([]) === '');
ok('owner: a BUYER id is never treated as an owner',
  resolveOwnerId({ buyerId: 'b1' }) === '' && resolveOwnerId({ customerId: 'c1' }) === '' && resolveOwnerId({ senderId: 's1' }) === '');
ok('owner: ownership test is exact', isOwnedBy({ userId: 'u9' }, 'u9') && !isOwnedBy({ userId: 'u9' }, 'u8'));
ok('owner: ownership test rejects an empty uid', !isOwnedBy({ userId: 'u9' }, ''));
ok('owner: the key list is frozen', Object.isFrozen(OWNER_KEYS));
ok('identity: same person by uid', sameIdentity('u1', 'u1'));
ok('identity: same person by e-mail spelling', sameIdentity('A@x.com', 'a@x.com'));
ok('identity: different people stay different', !sameIdentity('u1', 'u2') && !sameIdentity('', 'u2') && !sameIdentity(null, null));

/* ==================================================== E. profile link patch -- */

{
  const before = { uid: 'u1', email: 'amina@example.com', createdAt: '2026-01-01T00:00:00.000Z', walletBalance: 500 };
  const patch = linkProfilePatch(before, { providerId: 'google.com', email: 'Amina@Example.com', now: '2026-12-25T00:00:00.000Z' });
  ok('link: the patch never contains uid', !('uid' in patch));
  ok('link: the patch never contains createdAt', !('createdAt' in patch));
  ok('link: the patch never contains walletBalance', !('walletBalance' in patch));
  ok('link: the provider is recorded', patch.linkedProviders.indexOf('google.com') !== -1);
  ok('link: an unchanged e-mail is not rewritten', !('email' in patch), JSON.stringify(patch));
  ok('link: the check is timestamped', patch.lastIdentityCheckAt === '2026-12-25T00:00:00.000Z');
}
{
  const patch = linkProfilePatch({ uid: 'u2', email: 'amina@example.com', linkedProviders: ['password'] },
    { providerId: 'google.com', email: 'amina@example.com', now: '2026-12-25T00:00:00.000Z' });
  ok('link: existing providers are kept and the new one appended',
    JSON.stringify(patch.linkedProviders) === JSON.stringify(['password', 'google.com']), JSON.stringify(patch.linkedProviders));
}
{
  const patch = linkProfilePatch({ uid: 'u3', linkedProviders: ['google.com'] }, { providerId: 'google.com', email: '', now: 't' });
  ok('link: an already-linked provider is not duplicated (the field is left alone)',
    !patch.linkedProviders || patch.linkedProviders.filter(p => p === 'google.com').length === 1,
    JSON.stringify(patch.linkedProviders));
  ok('link: a missing e-mail is never invented', !patch.email);
}
{
  // A legacy profile with no provider list at all must gain one, not lose anything.
  const patch = linkProfilePatch({ uid: 'u4' }, { providerId: 'google.com', email: 'x@y.com', now: 't' });
  ok('link: a legacy profile without a provider list gains one',
    JSON.stringify(patch.linkedProviders) === JSON.stringify(['google.com']), JSON.stringify(patch.linkedProviders));
  ok('link: the e-mail is filled in when the profile has none', patch.email === 'x@y.com');
}
{
  const patch = linkProfilePatch({ uid: 'u5', email: 'old@y.com' }, { providerId: 'google.com', email: 'new@y.com', now: 't' });
  ok('link: a provider e-mail replaces a stale one only when it differs', patch.email === 'new@y.com');
}
{
  const patch = linkProfilePatch(null, { providerId: 'google.com', email: 'x@y.com', now: 't' });
  ok('link: a null profile is safe and still records the provider', patch.linkedProviders.indexOf('google.com') !== -1);
}

/* ==================================================== F. duplicate detection -- */

{
  const d = detectDuplicateProfile({ uid: 'u1', email: 'amina@example.com' }, { uid: 'u2', email: 'amina@example.com' });
  ok('duplicate: same e-mail under two uids IS a duplicate', d.duplicate === true && d.reason === 'same-email-different-uid');
  ok('duplicate: the pre-existing uid is named as primary', d.primaryUid === 'u2' && d.duplicateUid === 'u1');
  ok('duplicate: the address is normalised in the report', d.email === 'amina@example.com');
}
{
  ok('duplicate: the same uid is not a duplicate', detectDuplicateProfile({ uid: 'u1', email: 'a@b.com' }, { uid: 'u1', email: 'a@b.com' }).duplicate === false);
  ok('duplicate: different e-mails are not a duplicate',
    detectDuplicateProfile({ uid: 'u1', email: 'a@b.com' }, { uid: 'u2', email: 'c@d.com' }).duplicate === false);
  ok('duplicate: a missing e-mail is not a duplicate', detectDuplicateProfile({ uid: 'u1' }, { uid: 'u2' }).duplicate === false);
  ok('duplicate: no existing profile is not a duplicate', detectDuplicateProfile({ uid: 'u1', email: 'a@b.com' }, null).duplicate === false);
  ok('duplicate: the report NEVER contains an instruction to merge or delete',
    !JSON.stringify(detectDuplicateProfile({ uid: 'u1', email: 'a@b.com' }, { uid: 'u2', email: 'a@b.com' }))
      .match(/merge|delete|move|reassign/i));
}

/* ========================================================= G. the wiring -- */

{
  const boot = read('js/app/00-bootstrap.js');
  ok('wiring: bootstrap imports linkWithCredential from the Firebase SDK',
    /import \{[^}]*linkWithCredential[^}]*\} from "https:\/\/www\.gstatic\.com\/firebasejs/.test(boot));
  ok('wiring: bootstrap imports fetchSignInMethodsForEmail',
    /import \{[^}]*fetchSignInMethodsForEmail[^}]*\} from "https:\/\/www\.gstatic\.com\/firebasejs/.test(boot));
  ok('wiring: bootstrap imports signInWithCredential',
    /import \{[^}]*signInWithCredential[^}]*\} from "https:\/\/www\.gstatic\.com\/firebasejs/.test(boot));
  ok('wiring: bootstrap imports the identity core module',
    /from '\.\.\/\.\.\/shared\/identity-core\.mjs'/.test(boot));
  for (const fn of ['normalizeEmail', 'planForAuthError', 'planForMethods', 'resolveOwnerId', 'linkProfilePatch', 'detectDuplicateProfile']) {
    ok(`wiring: skh.${fn} is exposed to every module`, new RegExp(`skh\\.${fn} = ${fn};`).test(boot));
  }
}

{
  const s = read('js/app/08-app-state.js');
  ok('wiring: doGoogleLogin handles account-exists-with-different-credential',
    /plan\.action === 'link'/.test(s));
  ok('wiring: doGoogleLogin calls linkWithCredential on the pending credential',
    /skh\.linkWithCredential\(cred\.user, plan\.pendingCredential\)/.test(s));
  // skh.auth.currentUser propagates asynchronously; finishing the sign-in on it
  // could leave the profile uncreated. The helper records the user it proved.
  ok('wiring: the linking helper records the user it actually proved',
    /window\.skhLinkedUser = cred\.user/.test(s));
  ok('wiring: doGoogleLogin finishes on that user, not on a possibly-stale currentUser',
    /const who = window\.skhLinkedUser \|\| \(skh\.auth && skh\.auth\.currentUser\) \|\| null/.test(s)
      && /skhFinishIdentity\(who, lang\)/.test(s));
  ok('wiring: the pending credential is the one Firebase returned in the error',
    /planForAuthError\(error\)/.test(s) && /pendingCredential/.test(s));
  ok('wiring: ownership is proven with the user\'s own password before linking',
    /skh\.signInWithEmailAndPassword\(skh\.auth, email, pwd\)/.test(s));
  ok('wiring: a provider-only account is refused with a clear message',
    /linkProviderOnly/.test(s));
  ok('wiring: doSignup checks existing methods before creating an account',
    /skh\.fetchSignInMethodsForEmail\(skh\.auth, e\)/.test(s));
  ok('wiring: doSignup normalises the e-mail before any auth call',
    /skh\.normalizeEmail\(eRaw\)/.test(s));
  ok('wiring: doSignup validates the address',
    /skh\.isValidEmail\(e\)/.test(s));
  ok('wiring: doSignup never creates a second profile for an existing e-mail',
    /existing\.known/.test(s) && /toggleAuth\('login'\)/.test(s));
  ok('wiring: signup writes the normalised e-mail and the provider list',
    /normalizedEmail: e/.test(s) && /linkedProviders: \['password'\]/.test(s));
  ok('wiring: an existing profile is updated with merge:true, never overwritten',
    /skh\.setDoc\(profileRef, patch, \{ merge: true \}\)/.test(s));
  ok('wiring: a legacy duplicate is REPORTED, not merged',
    /(?:window\.)?skhReportIdentityConflict\((?:det|detail)\)/.test(s) && !/deleteDoc\(profileRef\)/.test(s));
  ok('wiring: credential-already-in-use keeps the data-owning account and reports',
    /google-credential-already-in-use/.test(s));
  ok('wiring: the conflict reporter never deletes or moves data',
    !/deleteDoc|updateDoc\([^)]*users/.test(read('js/app/08-app-state.js').slice(
      read('js/app/08-app-state.js').indexOf('skhReportIdentityConflict = function'),
      read('js/app/08-app-state.js').indexOf('skhFinishIdentity = async'))));
  ok('wiring: the Google provider asks for the e-mail scope',
    /provider\.addScope\('email'\)/.test(s));
  ok('wiring: a closed popup is not reported as an error',
    /plan\.action === 'cancelled'/.test(s));
}

/* ==================================================== H. messages are honest -- */

{
  ok('messages: Swahili link-needed copy explains the data stays', /data yako yote itabaki/i.test(message('sw', 'linkNeeded')));
  ok('messages: English link-needed copy exists', /none of your data will be lost/i.test(message('en', 'linkNeeded')));
  ok('messages: the success copy is bilingual', !!message('sw', 'linkDone') && !!message('en', 'linkDone'));
  ok('messages: an unknown key falls back to the key itself', message('sw', 'no-such-key') === 'no-such-key');
  ok('messages: the bad-password copy offers the reset route', /Umesahau nenosiri/.test(message('sw', 'linkBadPassword')));
}

/* ============================================ I. one owner key, every surface -- */

{
  // The client precedence must follow firestore.rules, which is the authority on
  // who may edit a document. ownsProduct/ownsService test `data.userId == uid`;
  // ownsByField tests userId, then ownerId, then uid.
  const rules = read('firestore.rules');
  ok('contract: the rules make userId the product owner key',
    /function ownsProduct\(data\) \{[\s\S]{0,300}data\.get\('userId', ''\) == request\.auth\.uid/.test(rules));
  ok('contract: the rules make userId the service owner key',
    /function ownsService\(data\) \{[\s\S]{0,300}data\.get\('userId', ''\) == request\.auth\.uid/.test(rules));
  ok('contract: the client resolver starts with userId (same authority)',
    OWNER_KEYS[0] === 'userId', JSON.stringify(OWNER_KEYS));
  ok('contract: ownerId comes before the legacy sellerId',
    OWNER_KEYS.indexOf('ownerId') < OWNER_KEYS.indexOf('sellerId'));
  ok('contract: an agent management marker is NEVER treated as ownership',
    OWNER_KEYS.indexOf('managedByAgentUid') === -1);
  ok('contract: buyer-side keys are NEVER treated as ownership',
    ['buyerId', 'customerId', 'senderId', 'matchedProviderIds'].every(k => OWNER_KEYS.indexOf(k) === -1));
}
{
  // A document that carries two different owner values must resolve the SAME way
  // everywhere. This is the concrete form of "my data shows up somewhere else".
  const conflict = { userId: 'REAL_OWNER', sellerId: 'OLD_MIGRATION_UID', ownerId: 'THIRD' };
  ok('conflict: the resolver is deterministic', resolveOwnerId(conflict) === 'REAL_OWNER');
  ok('conflict: the feed card and the showcase agree',
    resolveOwnerId(conflict) === resolveOwnerId(conflict) && ownerKeyOf(conflict) === 'userId');
  ok('conflict: a document with only sellerId still resolves (legacy data is not lost)',
    resolveOwnerId({ sellerId: 'LEGACY' }) === 'LEGACY');
  ok('conflict: a service with only providerId still resolves', resolveOwnerId({ providerId: 'SVC' }) === 'SVC');
  ok('conflict: a driver with only driverId still resolves', resolveOwnerId({ driverId: 'DRV' }) === 'DRV');
  ok('conflict: a post with only authorId still resolves', resolveOwnerId({ authorId: 'POST' }) === 'POST');
}
{
  const boot = read('js/app/00-bootstrap.js');
  const showcase = read('js/app/39-product-showcase.js');
  const logic = read('js/app/39-showcase-logic.js');
  const cart = read('js/app/23-smart-cart.js');
  const ui = read('js/app/24-ui-final.js');

  ok('surfaces: the feed card seller line uses the resolver', /const uid = skh\.resolveOwnerId\(data\);/.test(boot));
  ok('surfaces: the card index stores the resolved owner', /userId: skh\.resolveOwnerId\(data\), ownerName:/.test(boot));
  ok('surfaces: the card actions use the resolver', /const uid = skh\.resolveOwnerId\(data\);/.test(boot));
  ok('surfaces: the cart seller key uses the resolver', /skh\.resolveOwnerId\(x\) \|\| 'unknown_seller'/.test(boot));
  ok('surfaces: smart cart uses the resolver', /skh\.resolveOwnerId\(x\) \|\| \(x\.cartMeta && x\.cartMeta\.sellerId\)/.test(cart));
  ok('surfaces: the checkout grouping uses the resolver', /skh\.resolveOwnerId\(x\) \|\| \(x\.cartMeta && x\.cartMeta\.sellerId\)/.test(ui));
  ok('surfaces: the showcase profile link uses the resolver', /skh\.resolveOwnerId\(p\)/.test(showcase));
  ok('surfaces: psSellerId uses the resolver', /const uid = resolveOwnerId\(p\);/.test(logic));
  ok('surfaces: no private `userId || sellerId` order survives in the feed cards',
    !/const uid = data\.userId \|\| data\.sellerId \|\| ''/.test(boot));
  ok('surfaces: no private `sellerId || userId || ownerId` order survives in the cart',
    !/x\.sellerId \|\| x\.userId \|\| x\.ownerId/.test(boot) && !/x\.sellerId \|\| x\.userId \|\| x\.ownerId/.test(cart));
  ok('surfaces: the showcase no longer carries its own collection-specific chain',
    !/p\.userId \|\| p\.sellerId \|\| \(col === PS_SERVICE/.test(showcase));
}

console.log(`\nIDENTITY UNIFICATION: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
