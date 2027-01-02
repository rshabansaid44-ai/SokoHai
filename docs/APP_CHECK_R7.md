# App Check — state, offline/emulator evidence, and the Owner-only Console action (R7)

## Current state (verified in code, read-only)
- `functions/index.js` (~line 37): `APP_CHECK_ENFORCE` is read from `functions/.env`; unset = **OFF** (`enforceAppCheck: false`). Callables are NOT enforced today.
- `js/00-config.js` (~line 84): `APP_CHECK_SITE_KEY: ''` in the shipped config. `js/app/00-bootstrap.js` (~line 831) initialises App Check only when a site key is present; with an empty key the client does not send App Check tokens.
- Android: `firebase-appcheck-ktx` and `firebase-appcheck-playintegrity` are declared (native-app/build.gradle). Play Integrity registration is Owner-only.

## Offline and emulator checks (run in R7)
- `tools/test_app_check.mjs`: **14 passed, 0 failed** (wiring, enforcement default, key handling, no direct REST fetch). Log: `/tmp/appcheck_r7.log`.
- `tools/test_appcheck_pesapal_readiness.mjs` (R5): wiring PASS; 5 items OWNER_REQUIRED (see `docs/OWNER_DECISIONS_BLOCKING_R5.md`).
- Not tested: real enforcement. The emulator does not enforce App Check tokens on callables in this setup, so enforcement behaviour is NOT verified. Stated as NOT RUN, not PASS.

## Owner-only Console action (exact steps; NOT executed by this work)
Project: `sokonet-3b847` (production). Do this in the Firebase console, signed in as the Owner.
1. App Check → Apps → Web app (`sokohai` web). Register with reCAPTCHA Enterprise. Copy the site key. (Owner action: the key is public but its creation and restrictions are Owner decisions.)
2. Put the site key into the production config through a reviewed change: `js/00-config.js` `APP_CHECK_SITE_KEY`. Re-run `build_dist.mjs --minify --check`.
3. App Check → Apps → Android app (`com.sokohai.app`): register **Play Integrity**.
4. App Check → Metrics: monitor "unverified" requests for an agreed period (Owner decides the length) and confirm the legitimate app traffic is verified.
5. Only after the Owner approves enforcement: App Check → APIs → Cloud Functions (and Firestore/Storage if used) → **Enforce**; and set `APP_CHECK_ENFORCE=true` in `functions/.env`, then deploy (deploy needs explicit Owner approval under the deploy guard).
6. Debug tokens: only for local development; never register a debug token for production.

## Not changed by this work
- No Console action, no enforcement change, no site key written, no deploy.
- Enforcement remains OFF. Turning it on can break existing clients that are not yet verified: Owner decision D-AC-1.
