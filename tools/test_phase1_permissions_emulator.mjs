// [PHASE 1 FINAL 2026-12-30] Emulator only (demo-sokohai). Permission checks must still hold when the launch gates are ON.
// finance admin: may read adminMoneyWatch / adminSetupStatus; plain admin: refused and audited; audit.read only where explicit.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
process.env.GCLOUD_PROJECT = 'demo-sokohai';
delete process.env.SKH_LAUNCH_SCOPE;
const require = createRequire(new URL('../functions/index.js', import.meta.url));
const fns = require('../functions/index.js');
const admin = require('firebase-admin');
const db = admin.firestore();
const authz = require('../functions/authz.js');
let pass = 0; const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  PASS ' + m); };
const T = Date.now().toString(36);
const mk = (uid, claims) => ({ data: {}, auth: { uid, token: Object.assign({ email: uid + '@example.test', email_verified: true }, claims) }, rawRequest: { headers: {}, ip: '127.0.0.1' } });
async function err(p) { try { await p; return null; } catch (e) { return e; } }
const PLAIN = mk('p1-admin-' + T, { admin: true });
const FIN = mk('p1-fin-' + T, { role: 'financeAdmin' });
const SUP = mk('p1-sup-' + T, { superAdmin: true });
const USERS = [PLAIN, FIN, SUP].map(r => r.auth.uid);
try {
  // real accounts in the Auth emulator (assertNotRevoked reads them; nothing is created in production)
  for (const r of [PLAIN, FIN, SUP]) await admin.auth().createUser({ uid: r.auth.uid, email: r.auth.token.email, emailVerified: true });
  // 1. matrix: plain admin has no audit.read; finance has finance.read but no super powers
  ok(!authz.hasPermission(PLAIN, 'audit.read'), 'plain admin has no audit.read by default');
  ok(authz.hasPermission(PLAIN, 'finance.read') === false, 'plain admin has no finance.read');
  ok(authz.hasPermission(FIN, 'finance.read'), 'finance admin has finance.read');
  ok(!authz.isSuperAdmin(FIN), 'finance admin is not Super Admin');
  ok(authz.hasPermission(SUP, 'audit.read') && authz.isSuperAdmin(SUP), 'super admin keeps everything');

  // 2. plain admin refused by both read-only finance callables, and each refusal is audited
  for (const [name, action] of [['adminMoneyWatch', 'ADMIN_MONEY_WATCH'], ['adminSetupStatus', 'ADMIN_SETUP_STATUS']]) {
    const e = await err(fns[name].run(PLAIN));
    ok(e && e.code === 'permission-denied', name + ' refuses plain admin (' + (e && e.code) + ')');
    const logs = await db.collection('admin_audit_log').where('action', '==', action).get();
    const mine = logs.docs.filter(d => JSON.stringify(d.data()).includes(PLAIN.auth.uid));
    ok(mine.length >= 1, name + ' refusal is written to admin_audit_log (' + mine.length + ' entry for this user)');
  }

  // 3. finance admin can read both
  const mw = await fns.adminMoneyWatch.run(FIN);
  ok(mw && mw.ok === true, 'finance admin reads adminMoneyWatch');
  const ss = await fns.adminSetupStatus.run(FIN);
  ok(ss && Array.isArray(ss.items) !== false, 'finance admin reads adminSetupStatus');

  // 4. super admin also reads
  ok((await fns.adminMoneyWatch.run(SUP)).ok === true, 'super admin reads adminMoneyWatch');
  console.log('PHASE 1 PERMISSIONS (emulator): ' + pass + ' passed, 0 failed');
  await cleanup(); process.exit(0);
} catch (e) { console.error('FAIL', e && e.message); await cleanup(); process.exit(1); }
async function cleanup() { for (const u of USERS) { try { await admin.auth().deleteUser(u); } catch (_) {} } }
