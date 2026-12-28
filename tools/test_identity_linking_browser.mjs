#!/usr/bin/env node
/* [IDENTITY UNIFICATION 2026-12-25] tools/test_identity_linking_browser.mjs
 *
 * Drives the REAL Google-login and sign-up handlers in a real browser, with the
 * Firebase Auth primitives replaced by stubs, to prove the ONE-ACCOUNT-PER-EMAIL
 * behaviour end to end:
 *
 *   1. Google sign-in colliding with an existing e-mail/password account =>
 *      the pending credential is LINKED to that account (linkWithCredential),
 *      the user stays on the uid that owns the data, and the modal closes;
 *   2. a wrong password during linking => clear message, NO link, NO new account;
 *   3. cancelling the password dialog => nothing happens at all;
 *   4. `auth/credential-already-in-use` (a legacy duplicate) => the conflict is
 *      REPORTED, the data-owning account is kept, nothing is merged or deleted;
 *   5. a first-time Google sign-in => one profile, e-mail normalised, provider
 *      recorded in linkedProviders;
 *   6. signing up with an e-mail that already has an account => NO account is
 *      created, the user is sent to sign in;
 *   7. sign-up normalises the address (Amina@Example.COM => amina@example.com).
 *
 * Needs only a static server (no emulator): the Firebase boundary is stubbed.
 *   SKH_URL=http://sokohai.com:8000/ node tools/test_identity_linking_browser.mjs
 * Skipped loudly (exit 0) when no browser or no server is available.
 */
import { chromium } from 'playwright';

const URL_ = process.env.SKH_URL || 'http://sokohai.com:8000/';
let pass = 0, fail = 0, skipped = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const skip = (n, why) => { skipped++; console.log(`SKIP  ${n}  — ${why}`); };

const HOST = (() => { try { return new URL(URL_).hostname; } catch (e) { return 'sokohai.com'; } })();

let browser;
try {
  browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', `--host-resolver-rules=MAP ${HOST} 127.0.0.1`] });
} catch (e) {
  skip('browser launch', String(e.message || e).slice(0, 160));
  console.log(`\nIDENTITY LINKING (browser): ${pass} passed, ${fail} failed, ${skipped} skipped`);
  process.exit(0);
}

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
ctx.on('page', (pg) => { pg.on('dialog', (d) => d.dismiss().catch(() => {})); });
const pageErrors = [];

let booted = false;
async function newPage() {
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 200)));
  pg.on('crash', () => pageErrors.push('RENDERER CRASHED'));
  await blockExternal(pg);
  await pg.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pg.waitForFunction(() => window.skh && window.skh.auth && typeof window.doGoogleLogin === 'function'
    && typeof window.skhLinkGoogleToExisting === 'function' && typeof window.skhFinishIdentity === 'function',
    null, { timeout: 45000 });
  return pg;
}
// Prove the app boots at all before running the scenarios.
try { const probe = await newPage(); await probe.close(); booted = true; }
catch (e) { skip('page boot', String(e.message || e).slice(0, 160)); }

/** Install a fresh set of Firebase Auth stubs and record every call. */
async function stub(pg, s) {
  await pg.evaluate((cfg) => {
    const skh = window.skh;
    const rec = window.__rec = {
      popup: 0, signIn: 0, link: [], methods: 0, create: [], getDoc: 0, setDoc: [], getDocs: 0,
      alerts: [], closed: 0, conflicts: [],
    };
    window.alert = (m) => { rec.alerts.push(String(m)); };
    window.closeAuthModal = () => { rec.closed++; };
    document.addEventListener('skh:identity-conflict', (e) => rec.conflicts.push(e.detail), { once: false });

    skh.signInWithPopup = async () => {
      rec.popup++;
      if (cfg.popupReject) {
        const err = new Error('auth/account-exists-with-different-credential');
        err.code = cfg.popupReject;
        err.email = cfg.email;
        err.credential = cfg.pendingCredential || null;
        throw err;
      }
      return { user: cfg.googleUser };
    };
    skh.signInWithEmailAndPassword = async (auth, email, pwd) => {
      rec.signIn++;
      if (cfg.signInReject) { const e = new Error(cfg.signInReject); e.code = cfg.signInReject; throw e; }
      // The real SDK sets auth.currentUser on success; the handlers depend on it.
      try { if (skh.auth) skh.auth.currentUser = cfg.existingUser; } catch (e) {}
      return { user: cfg.existingUser };
    };
    skh.createUserWithEmailAndPassword = async (auth, email, pwd) => {
      rec.create.push({ email, pwd });
      if (cfg.createReject) { const e = new Error(cfg.createReject); e.code = cfg.createReject; throw e; }
      return { user: { uid: cfg.existingUser.uid, email, displayName: cfg.name || 'Mteja' } };
    };
    skh.linkWithCredential = async (user, cred) => {
      rec.link.push({ uid: user && user.uid, cred });
      if (cfg.linkReject) { const e = new Error(cfg.linkReject); e.code = cfg.linkReject; throw e; }
      return { user };
    };
    skh.fetchSignInMethodsForEmail = async () => { rec.methods++; return { methods: cfg.methods || [] }; };
    skh.getDoc = async () => { rec.getDoc++; return cfg.docExists
      ? { exists: () => true, data: () => cfg.existingDoc || {} }
      : { exists: () => false, data: () => ({}) }; };
    skh.getDocs = async () => { rec.getDocs++; return { forEach: () => {} }; };
    skh.setDoc = async (ref, data, opts) => { rec.setDoc.push({ data, opts: opts || null }); return {}; };
    skh.updateProfile = async () => {};
    skh.sendEmailVerification = async () => {};
    try { localStorage.removeItem('skh_identity_conflicts'); } catch (e) {}
  }, s);
}

const rec = (pg) => pg.evaluate(() => window.__rec);
const alerts = async (pg) => (await rec(pg)).alerts;

async function fillSignup(pg, { name, email, phone, pass }) {
  await pg.evaluate((v) => {
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    set('signupName', v.name); set('signupEmail', v.email); set('signupPhone', v.phone); set('signupPass', v.pass);
  }, { name, email, phone, pass });
}

/* -------------------------------------------------------------------------- */
/* Each scenario gets a FRESH page: the app holds realtime Firestore listeners,
 * and reusing one page across seven scenarios leaked them and killed the
 * renderer. Isolation also means a crash in one scenario cannot hide the rest. */

const EMAIL = 'amina@example.com';
const PENDING = { providerId: 'google.com', uid: 'GOOGLE_ONLY_UID' };
const EXISTING = { uid: 'REAL_OWNER', email: EMAIL, displayName: 'Amina' };

/* Network lockdown: the app pulls Cloudinary images, Firebase, Google Fonts and
 * the service worker. Nothing here needs them, and letting them run is what made
 * every page load take minutes. Only the app document is fetched. */
// Built lazily inside the function: the boot probe runs before this module's
// later statements are evaluated, and a top-level `const` would be in its TDZ.
function heavyPattern() {
  return new RegExp(
    ['res\\.cloudinary\\.com', 'fonts\\.googleapis\\.com', 'fonts\\.gstatic\\.com',
     'firestore\\.googleapis\\.com', 'identitytoolkit\\.googleapis\\.com',
     'securetoken\\.googleapis\\.com', 'googletagmanager', 'google-analytics',
     'api\\.mapbox\\.com', 'tile\\.openstreetmap'].join('|'), 'i');
}

async function blockExternal(pg) {
  const HEAVY = heavyPattern();
  await pg.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(URL_) || u.startsWith('http://127.0.0.1:8000/')) return route.continue();
    if (route.request().resourceType() === 'image') return route.abort();
    if (HEAVY.test(u)) return route.abort();
    return route.continue();
  });
}

const scenarios = [
  ['collision: Google sign-in is LINKED to the existing e-mail/password account', async (pg) => {
    await stub(pg, {
      popupReject: 'auth/account-exists-with-different-credential',
      email: EMAIL, pendingCredential: PENDING, methods: ['password'], existingUser: EXISTING, docExists: true,
      existingDoc: { uid: 'REAL_OWNER', email: EMAIL, createdAt: '2026-01-01T00:00:00.000Z' },
    });
    const run = pg.evaluate(() => window.doGoogleLogin());
    await pg.waitForSelector('#skhLinkPwd', { timeout: 15000 });
    const dlgText = await pg.evaluate(() => (document.getElementById('skhLinkPwd') || {}).innerText || '');
    ok('the password dialog explains why it is needed', /Akaunti yenye barua pepe hii tayari ipo/.test(dlgText), dlgText.slice(0, 80));
    ok('the dialog masks the address instead of printing it', !dlgText.includes(EMAIL) && /a\*{2,}/.test(dlgText), dlgText.slice(0, 80));
    await pg.fill('#skhLinkPwdInput', 'siri-ya-kweli-9');
    await pg.click('#skhLinkPwdGo');
    await run;
    const r = await rec(pg);
    // The credential crosses the browser/Node boundary, so it is compared by value.
    ok('the pending credential is LINKED to the account that owns the data',
      r.link.length === 1 && r.link[0].uid === 'REAL_OWNER' && r.link[0].cred &&
      r.link[0].cred.providerId === 'google.com' && r.link[0].cred.uid === 'GOOGLE_ONLY_UID', JSON.stringify(r.link));
    ok('ownership is proven with the user\'s own password first', r.signIn === 1);
    ok('NO second profile is created', r.create.length === 0);
    ok('the profile is updated with merge:true, never overwritten',
      r.setDoc.length > 0 && r.setDoc.every(d => d.opts && d.opts.merge === true), JSON.stringify(r.setDoc.map(d => d.opts)));
    ok('the auth modal closes after linking', r.closed >= 1);
    ok('the user is told their data is intact', (await alerts(pg)).some(m => /Data yako yote iko hapa/.test(m)), JSON.stringify(await alerts(pg)));
  }],

  ['collision: a wrong password is refused and nothing is linked', async (pg) => {
    await stub(pg, {
      popupReject: 'auth/account-exists-with-different-credential', email: EMAIL, pendingCredential: PENDING,
      methods: ['password'], signInReject: 'auth/wrong-password', existingUser: EXISTING, docExists: true,
    });
    pg.evaluate(() => window.doGoogleLogin()).catch(() => {});
    await pg.waitForSelector('#skhLinkPwd', { timeout: 15000 });
    await pg.fill('#skhLinkPwdInput', 'neno-baya');
    await pg.click('#skhLinkPwdGo');
    await pg.waitForTimeout(700);
    const r = await rec(pg);
    ok('nothing is linked', r.link.length === 0);
    ok('the user is told, and offered the reset route',
      (await alerts(pg)).some(m => /Nenosiri si sahihi/.test(m) && /Umesahau nenosiri/.test(m)), JSON.stringify(await alerts(pg)));
    ok('no new account is created', r.create.length === 0);
  }],

  ['collision: cancelling the password dialog does nothing at all', async (pg) => {
    await stub(pg, {
      popupReject: 'auth/account-exists-with-different-credential', email: EMAIL, pendingCredential: PENDING,
      methods: ['password'], existingUser: EXISTING, docExists: true,
    });
    pg.evaluate(() => window.doGoogleLogin()).catch(() => {});
    await pg.waitForSelector('#skhLinkPwd', { timeout: 15000 });
    await pg.click('#skhLinkPwd button');
    await pg.waitForTimeout(500);
    const r = await rec(pg);
    ok('no link, no sign-in, no alert (a choice is not an error)',
      r.link.length === 0 && r.signIn === 0 && r.alerts.length === 0, JSON.stringify(r.alerts));
  }],

  ['duplicate: a Google identity already attached elsewhere is REPORTED, never merged', async (pg) => {
    await stub(pg, {
      popupReject: 'auth/account-exists-with-different-credential', email: EMAIL, pendingCredential: PENDING,
      methods: ['password'], existingUser: EXISTING, docExists: true,
      linkReject: 'auth/credential-already-in-use',
    });
    pg.evaluate(() => window.doGoogleLogin()).catch(() => {});
    await pg.waitForSelector('#skhLinkPwd', { timeout: 15000 });
    await pg.fill('#skhLinkPwdInput', 'siri-ya-kweli-9');
    await pg.click('#skhLinkPwdGo');
    await pg.waitForTimeout(900);
    const r = await rec(pg);
    const stored = await pg.evaluate(() => { try { return JSON.parse(localStorage.getItem('skh_identity_conflicts') || '[]'); } catch (e) { return []; } });
    ok('the conflict is reported', stored.length === 1 && stored[0].detail.reason === 'google-credential-already-in-use', JSON.stringify(stored));
    ok('the report names the uid that kept the data', stored.length === 1 && stored[0].detail.signedInUid === 'REAL_OWNER', JSON.stringify(stored));
    ok('the user is told their account is safe', (await alerts(pg)).some(m => /iko salama/.test(m)), JSON.stringify(await alerts(pg)));
    ok('nothing is deleted, moved or re-created', r.create.length === 0 && r.link.length === 1);
  }],

  ['first Google sign-in creates exactly one profile', async (pg) => {
    await stub(pg, {
      popupReject: null, email: EMAIL,
      googleUser: { uid: 'GOOGLE_NEW', email: 'Amina@Example.com', displayName: 'Amina', photoURL: 'https://x/y.png' },
      methods: [], docExists: false,
    });
    pg.evaluate(() => window.doGoogleLogin()).catch(() => {});
    await pg.waitForTimeout(2500);
    const r = await rec(pg);
    ok('exactly one profile write', r.setDoc.length === 1, String(r.setDoc.length));
    const w = r.setDoc[0] && r.setDoc[0].data;
    ok('the e-mail is normalised', w && w.normalizedEmail === 'amina@example.com', JSON.stringify(w && w.normalizedEmail));
    ok('the provider is recorded', w && JSON.stringify(w.linkedProviders) === JSON.stringify(['google.com']), JSON.stringify(w && w.linkedProviders));
    ok('the uid is the Google uid', w && w.uid === 'GOOGLE_NEW');
    ok('the display name comes from the provider', w && w.fullName === 'Amina');
    ok('a duplicate e-mail under another uid is looked for', r.getDocs >= 1);
  }],

  ['sign-up with an e-mail that already has an account creates nothing', async (pg) => {
    await stub(pg, { methods: ['password'], existingUser: EXISTING, docExists: true });
    await fillSignup(pg, { name: 'Amina', email: 'Amina@Example.COM', phone: '0712345678', pass: 'siri-ya-kweli-9' });
    pg.evaluate(() => window.doSignup()).catch(() => {});
    await pg.waitForTimeout(2500);
    const r = await rec(pg);
    ok('no account is created', r.create.length === 0, JSON.stringify(r.create));
    ok('existing methods are checked BEFORE creating anything', r.methods === 1);
    ok('the user is sent to sign in', (await alerts(pg)).some(m => /tayari imesajiliwa/.test(m)), JSON.stringify(await alerts(pg)));
    const loginShown = await pg.evaluate(() => {
      const l = document.getElementById('loginForm'), s = document.getElementById('signupForm');
      return !!l && l.style.display === 'block' && (!s || s.style.display === 'none');
    });
    ok('the login form is shown instead of the sign-up form', loginShown);
  }],

  ['a clean sign-up normalises the address before Firebase sees it', async (pg) => {
    await stub(pg, { methods: [], existingUser: { uid: 'NEW_UID', email: EMAIL, displayName: 'Amina' }, docExists: false });
    await fillSignup(pg, { name: 'Amina', email: '  Amina@Example.COM  ', phone: '0712345678', pass: 'siri-ya-kweli-9' });
    pg.evaluate(() => window.doSignup()).catch(() => {});
    await pg.waitForTimeout(2500);
    const r = await rec(pg);
    ok('exactly one account is created', r.create.length === 1, JSON.stringify(r.create));
    ok('the address is trimmed and lower-cased',
      r.create.length === 1 && r.create[0].email === 'amina@example.com', JSON.stringify(r.create));
    const sw = r.setDoc[0] && r.setDoc[0].data;
    ok('the profile stores the normalised e-mail and the password provider',
      sw && sw.normalizedEmail === 'amina@example.com' && JSON.stringify(sw.linkedProviders) === JSON.stringify(['password']),
      JSON.stringify(sw && { n: sw.normalizedEmail, p: sw.linkedProviders }));
  }]
];

if (booted) {
  const only = process.env.SCENARIO ? scenarios.filter(s => s[0].includes(process.env.SCENARIO)) : scenarios;
  for (const [label, fn] of scenarios) {
    if (only.length && !only.some(o => o[0] === label)) continue;
    console.log(`\n— ${label}`);
    // One context per scenario: the app holds realtime Firestore listeners, so a
    // fresh context is what stops them leaking from one scenario into the next.
    let c2 = null;
    try {
      c2 = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      const pg = await c2.newPage();
      pg.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 200)));
      pg.on('dialog', (d) => d.dismiss().catch(() => {}));
      await blockExternal(pg);
      await pg.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await pg.waitForFunction(() => window.skh && window.skh.auth && typeof window.doGoogleLogin === 'function'
        && typeof window.skhLinkGoogleToExisting === 'function' && typeof window.skhFinishIdentity === 'function',
        null, { timeout: 45000 });
      await fn(pg);
    } catch (e) {
      fail++;
      let why = String((e && e.message) || e).slice(0, 160);
      try { if (!browser.isConnected()) why += '  [browser disconnected]'; } catch (x) {}
      console.log(`FAIL  ${label}  — ${why}`);
    } finally {
      try { if (c2) await c2.close(); } catch (e) {}
    }
  }
  ok('no JavaScript errors while driving the auth handlers', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
}

await ctx.close();
await browser.close();
console.log(`\nIDENTITY LINKING (browser): ${pass} passed, ${fail} failed` + (skipped ? `, ${skipped} skipped` : ''));
process.exit(fail ? 1 : 0);
