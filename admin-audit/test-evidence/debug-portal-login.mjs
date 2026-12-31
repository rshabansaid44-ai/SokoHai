/* Temporary diagnostic: why does the admin portal sign-in not reach #apApp in this sandbox? */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8085';
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
process.env.GCLOUD_PROJECT = 'demo-sokohai';
const APP = 'http://127.0.0.1:5055/admin/';
const require = createRequire(new URL('../functions/index.js', import.meta.url));
const admin = require('firebase-admin'); if (!admin.apps.length) admin.initializeApp({ projectId: 'demo-sokohai' }); const db = admin.firestore();
const T = Date.now().toString(36), PW = 'Siri-' + T + '-9';
const email = 'dbg-admin-' + T + '@example.test';
const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }) });
const j = await r.json();
await admin.auth().updateUser(j.localId, { emailVerified: true });
await admin.auth().setCustomUserClaims(j.localId, { admin: true, role: 'admin' });
console.log('created', j.localId, email);

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1366, height: 800 } });
const sdk = '/home/user/fb-sdk-1081/node_modules/firebase/';
await ctx.route(/gstatic\.com\/firebasejs\/10\.8\.1\/(.+\.js)/, rr => rr.fulfill({ status: 200, contentType: 'application/javascript', body: readFileSync(sdk + rr.request().url().split('/').pop()) }));
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push('console:' + m.text()); });
ctx.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url().slice(0, 160)); });
await p.goto(APP);
await p.waitForFunction(() => window.skhAdminPortal && !document.getElementById('apBoot').offsetParent, null, { timeout: 45000 });
await p.fill('#apEmail', email); await p.fill('#apPass', PW); await p.click('#apSignIn');
await p.waitForTimeout(9000);
const state = await p.evaluate(() => ({
  appHidden: document.getElementById('apApp').hidden,
  loginMsg: document.getElementById('apLoginMsg').textContent,
  mfaCard: !!document.getElementById('apMfaCard'),
  mfaSecret: (document.querySelector('#apMfaCard .ap-mfa-secret') || {}).textContent || '',
  activateHidden: document.getElementById('apActivate').hidden,
  role: (document.getElementById('apRole') || {}).textContent,
  who: (document.getElementById('apWho') || {}).textContent,
  body: document.body.innerText.slice(0, 400)
}));
console.log('STATE', JSON.stringify(state, null, 1));
console.log('ERRORS', errs.slice(0, 8));
await b.close();
