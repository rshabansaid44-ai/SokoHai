/* [ADMIN-CONSOLE 2026-12-29] Emulator-only phone MFA guard. FAIL-CLOSED.
 * Phone (SMS) second factor is allowed ONLY when every condition holds:
 *   - the verified Firebase environment is 'emulator' (set by skhResolveFirebaseEnv from a verified emulator)
 *   - the Auth emulator was actually connected (authEmulatorUrl present)
 *   - the page is served from localhost / 127.0.0.1
 *   - the Firebase project id starts with 'demo-' (Firebase emulator convention)
 * Production, staging, unknown hosts, missing config and any non-boolean/non-string input => false.
 * Production admin MFA stays TOTP-only. Pure function: no DOM, no globals. */
export function devPhoneMfaAllowed(input) {
  if (!input || typeof input !== 'object') return false;
  const env = input.env;
  if (env !== 'emulator') return false;
  if (typeof input.authEmulatorUrl !== 'string' || input.authEmulatorUrl.length === 0) return false;
  const host = String(input.hostname || '').toLowerCase().replace(/\.$/, '');
  if (host !== 'localhost' && host !== '127.0.0.1') return false;
  const project = String(input.projectId || '');
  if (!/^demo-[a-z0-9-]+$/.test(project)) return false;
  return true;
}
