/* [SECURITY HARDENING PHASE 1 2026-12-30] TEST-HARNESS ONLY.
 * Older emulator suites call callables with synthetic tokens whose uid has no Auth account. Production never
 * sees such a token (Cloud Functions verifies the ID token first), and the revocation check (assertNotRevoked)
 * correctly refuses a verified token whose account is gone. This stub makes ONLY the Auth lookup of a missing
 * uid return an active synthetic account inside these older suites. Production code is not changed.
 * The Phase 1 hardening suite does NOT import this file: it uses real Auth accounts and checks revocation strictly. */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
const admin = require('firebase-admin');
if (!admin.__skhSyntheticAuth) {
  // firebase-admin exposes `auth` as a getter: wrap what the getter returns.
  let desc = null;
  for (let o = admin; o && !desc; o = Object.getPrototypeOf(o)) desc = Object.getOwnPropertyDescriptor(o, 'auth') || null;
  const patched = new WeakSet();
  Object.defineProperty(admin, 'auth', {
    configurable: true, enumerable: true,
    get() {
      const origAuth = desc.get.call(admin);
      return function (app) {
        const svc = origAuth(app);
        if (!patched.has(svc)) {
          patched.add(svc);
          const og = svc.getUser.bind(svc);
          svc.getUser = async (uid) => {
            try { return await og(uid); }
            catch (e) {
              if (e && e.code === 'auth/user-not-found') return { uid, email: uid + '@u.test', emailVerified: true, disabled: false, customClaims: {} };
              throw e;
            }
          };
        }
        return svc;
      };
    }
  });
  admin.__skhSyntheticAuth = true;
}
