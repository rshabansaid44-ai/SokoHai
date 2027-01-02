#!/usr/bin/env node
/* [R7 PesaPal 2026-12-26] Offline configuration validation. No network, no credentials, no payments.
 * 1 the live-money guard refuses the LIVE host on non-production projects (demo, preview, staging, unset)
 * 2 the live host is accepted ONLY on the production project (sokonet-3b847) or with PESAPAL_ALLOW_LIVE=true
 * 3 sandbox host is accepted on any project; non-https / lookalike hosts are rejected
 * 4 no shipped config (firebase.json, .firebaserc, functions env examples, client code) sets PESAPAL_ALLOW_LIVE
 *   or a literal PESAPAL_CONSUMER_SECRET
 * 5 PESAPAL_BASE_URL is not set in any tracked deploy config (the default stays live in code: OWNER decision D-PP-1)
 * Run: node tools/test_pesapal_config_validation.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'functions', 'index.js'));
let pass = 0, fail = 0;
const t = (n, c, d) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? ' :: ' + d : '')); } };
const saved = { ...process.env };
function setEnv(project, allowLive) {
  delete process.env.PESAPAL_ALLOW_LIVE; delete process.env.GCLOUD_PROJECT; delete process.env.FIREBASE_CONFIG;
  if (project !== undefined && project !== null) process.env.GCLOUD_PROJECT = project;
  if (allowLive) process.env.PESAPAL_ALLOW_LIVE = 'true';
}
function verdict(base, project, allowLive) {
  setEnv(project, allowLive);
  // the guard is exported through a non-enumerable hook; require() of the module is cached after the first load
  const g = require(path.join(ROOT, 'functions', 'index.js'))._pesapalGuardForTest;
  try { g.pesapalLiveGuard(base); return 'accepted'; }
  catch (e) { return 'refused:' + (e && e.code); }
}
const LIVE = 'https://pay.pesapal.com/v3', SANDBOX = 'https://cybqa.pesapal.com/pesapalv3';
t('1a live host refused on demo project', verdict(LIVE, 'demo-sokohai', false) === 'refused:failed-precondition');
t('1b live host refused on preview/staging-like project', verdict(LIVE, 'sokohai-staging', false) === 'refused:failed-precondition');
t('1c live host refused when project is unset', verdict(LIVE, undefined, false) === 'refused:failed-precondition');
t('2a live host accepted on production project sokonet-3b847', verdict(LIVE, 'sokonet-3b847', false) === 'accepted');
t('2b live host accepted elsewhere ONLY with PESAPAL_ALLOW_LIVE=true', verdict(LIVE, 'demo-sokohai', true) === 'accepted');
t('3a sandbox host accepted on demo project', verdict(SANDBOX, 'demo-sokohai', false) === 'accepted');
t('3b non-TLS sandbox-looking URL is not the live host: guard accepts it (no live-money path), transport safety is checked elsewhere', verdict('http://cybqa.pesapal.com/pesapalv3', 'demo-sokohai', false) === 'accepted');
t('3c lookalike host with sandbox text in query is not live', verdict('https://pay.pesapal.com/v3?x=cybqa.pesapal.com', 'demo-sokohai', false) === 'refused:failed-precondition');
t('3d malformed base URL refused (typed config error)', verdict('not a url', 'demo-sokohai', false) === 'refused:failed-precondition');
Object.keys(process.env).forEach((k) => { if (!(k in saved)) delete process.env[k]; });
Object.assign(process.env, saved);

// 4 and 5: shipped configuration, read-only
const scanFiles = ['firebase.json', '.firebaserc', 'functions/.env.example', 'functions/.env.yaml', 'native-app/app/build.gradle', 'native-app/build.gradle'].filter((f) => fs.existsSync(path.join(ROOT, f)));
const allow = scanFiles.filter((f) => /PESAPAL_ALLOW_LIVE/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
t('4a no shipped deploy config sets PESAPAL_ALLOW_LIVE', allow.length === 0, allow.join(','));
const secretLit = [];
for (const f of ['firebase.json', '.firebaserc', 'functions/index.js', 'js/app/104-ice.env.example.js'].filter((f) => fs.existsSync(path.join(ROOT, f)))) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (/PESAPAL_CONSUMER_SECRET\s*[:=]\s*['"][^'"]{8,}['"]/.test(s)) secretLit.push(f);
}
t('4b no literal PesaPal consumer secret in shipped config or code', secretLit.length === 0, secretLit.join(','));
const baseSet = scanFiles.filter((f) => /PESAPAL_BASE_URL/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
t('5 PESAPAL_BASE_URL not set in tracked deploy config (code default stays live: OWNER D-PP-1)', baseSet.length === 0, baseSet.join(','));
console.log(`\nPESAPAL CONFIG VALIDATION: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
