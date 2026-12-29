#!/usr/bin/env node
/* Screenshots of the admin PREVIEW html (desktop + mobile). No production data. */
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const URL = 'file://' + path.join(ROOT, 'SOKOHAI-ADMIN-PREVIEW.html');

const SECTIONS = ['overview','users','roles','products','posts','pricing','promotions','finance','subscriptions','payments','reports','security','settings'];
const b = await chromium.launch();

async function shot(name, width, height, section, fullPage) {
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(URL + '#' + section, { waitUntil: 'load' });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, name), fullPage: !!fullPage });
  await ctx.close();
  console.log('shot', name);
}

// Desktop full-page per section
for (const s of SECTIONS) await shot(`desktop-${s}.png`, 1440, 900, s, true);
// Desktop above-the-fold (app shell)
await shot('desktop-overview-fold.png', 1440, 900, 'overview', false);
// Mobile
for (const s of ['overview','users','roles','settings']) await shot(`mobile-${s}.png`, 390, 844, s, true);
// Mobile with drawer open
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  await p.goto(URL + '#overview', { waitUntil: 'load' });
  await p.click('#menuBtn');
  await p.waitForTimeout(350);
  await p.screenshot({ path: path.join(OUT, 'mobile-nav-drawer.png') });
  await ctx.close();
  console.log('shot mobile-nav-drawer.png');
}
await b.close();
console.log('DONE ->', OUT);
