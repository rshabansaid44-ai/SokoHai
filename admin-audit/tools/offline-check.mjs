/* Verify the preview renders with NO network access (offline check). */
import { chromium } from 'playwright';
const URL = 'file:///home/user/sokohai/admin-audit/SOKOHAI-ADMIN-PREVIEW.html';
const b = await chromium.launch();
const ctx = await b.newContext();
// Block every non-file:// request -> simulates no internet
await ctx.route('**/*', route => {
  const u = route.request().url();
  if (u.startsWith('file://') || u.startsWith('data:')) return route.continue();
  return route.abort();
});
const p = await ctx.newPage();
const failed = [];
p.on('requestfailed', r => { if (!r.url().startsWith('file://') && !r.url().startsWith('data:')) failed.push(r.url()); });
const errs = [];
p.on('pageerror', e => errs.push(e.message));
await p.goto(URL + '#overview', { waitUntil: 'load' });
await p.waitForTimeout(400);
const checks = {};
for (const s of ['overview','users','roles','products','posts','pricing','promotions','finance','subscriptions','payments','reports','security','settings']) {
  await p.goto(URL + '#' + s);
  await p.waitForTimeout(120);
  checks[s] = (await p.textContent('#view')).trim().length;
}
await p.goto(URL + '#overview');
const title = await p.textContent('#crumbTitle');
const navButtons = await p.locator('#nav button').count();
const roleOptions = await p.locator('#roleSelect option').count();
const imgCount = await p.locator('img').count();
const tables = await p.locator('#view table').count();
const svg = await p.locator('#view svg').count();
console.log('offline requests blocked:', failed.length);
console.log('page errors:', errs.length ? errs : 'none');
console.log('title:', title);
console.log('nav buttons:', navButtons, '| role options:', roleOptions, '| img tags:', imgCount, '| tables in overview:', tables, '| svg charts:', svg);
console.log('sections with content:', Object.values(checks).filter(v => v > 200).length, '/', Object.keys(checks).length);
await b.close();
