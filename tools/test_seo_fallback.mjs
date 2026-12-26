#!/usr/bin/env node
/* [SEO-FALLBACK 2026-12-26] tools/build_seo.mjs in production while Firestore is unavailable: the pages already
 * published on a production address are reused, all or nothing. One local HTTP server plays both Firestore and the
 * published site; no network, emulator or credentials needed. Run: node tools/test_seo_fallback.mjs */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const O = 'https://sokohai.com';
const page = (p, extra = '') => `<html><head><link rel="canonical" href="${O}${p}"><script type="application/ld+json">{}</script></head><body>COPY ${p}${extra}</body></html>`;
const LISTING = '/bidhaa/simu-AbC123/';
function publishedSite(o = {}) {
  const set = (l) => '<urlset>' + l.map(p => `<url><loc>${O}${p}</loc></url>`).join('') + '</urlset>';
  const maps = o.noListings ? ['pages'] : ['pages', 'listings'];
  return Object.assign({
    '/sitemap.xml': '<sitemapindex>' + maps.map(m => `<sitemap><loc>${O}/sitemap-${m}.xml</loc><lastmod>${o.date || '2026-12-25'}</lastmod></sitemap>`).join('') + '</sitemapindex>',
    '/sitemap-pages.xml': set(['/', '/about.html', '/soko/', '/washirika.html']), '/sitemap-listings.xml': set([o.path || LISTING]),
    '/soko/': page('/soko/'), '/washirika.html': page('/washirika.html'), [LISTING]: page(LISTING)
  }, o.files);
}
async function run({ firestore, site, firstDown }) {
  const srv = http.createServer((q, r) => {
    if (q.url.startsWith('/v1/projects/')) { r.writeHead(firestore[0]); return r.end(firestore[1] || '{}'); }
    const b = site[q.url]; r.writeHead(b == null ? 404 : 200); r.end(b || '');
  });
  await new Promise(res => srv.listen(0, '127.0.0.1', res));
  const host = '127.0.0.1:' + srv.address().port, out = fs.mkdtempSync(path.join(os.tmpdir(), 'skh-seo-fb-'));
  const c = spawn(process.execPath, [path.join(ROOT, 'tools/build_seo.mjs'), '--out', out, '--now', '2026-12-26T12:00:00Z'],
    { env: { ...process.env, CONTEXT: 'production', SKH_SEO_MIN_LISTINGS: '', FIRESTORE_EMULATOR_HOST: host, SKH_SEO_FALLBACK_ORIGIN: (firstDown ? 'http://' + host + '/down,' : '') + 'http://' + host } });
  let log = ''; c.stdout.on('data', d => { log += d; }); c.stderr.on('data', d => { log += d; });
  const status = await new Promise(res => c.on('close', res)); srv.close();
  const files = fs.readdirSync(out, { recursive: true }).map(String).filter(f => fs.statSync(path.join(out, f)).isFile()).map(f => f.replace(/\\/g, '/')).sort();
  const listing = files.includes(LISTING.slice(1) + 'index.html') ? fs.readFileSync(path.join(out, LISTING.slice(1), 'index.html'), 'utf8') : '';
  fs.rmSync(out, { recursive: true, force: true });
  return { status, log, files, listing };
}
const QUOTA = [429, '{"error":{"code":429,"message":"Quota exceeded."}}'];
const reused = (r) => { assert.equal(r.status, 0, r.log); assert.match(r.log, /"source":"published-site"/); assert.equal(r.listing, page(LISTING));
  assert.deepEqual(r.files, ['404.html', 'bidhaa/simu-AbC123/index.html', 'robots.txt', 'sitemap-listings.xml', 'sitemap-pages.xml', 'sitemap.xml', 'soko/index.html', 'washirika.html']); };
const failed = (why) => (r) => { assert.equal(r.status, 1, r.log); assert.match(r.log, why); assert.deepEqual(r.files, [], 'nothing written'); };
const cases = [
  ['quota used up (429) -> published pages reused', { firestore: QUOTA, site: publishedSite() }, reused],
  ['Firestore 503 -> published pages reused', { firestore: [503], site: publishedSite() }, reused],
  ['first production address down -> the next one is used', { firestore: QUOTA, site: publishedSite(), firstDown: true }, reused],
  ['script appended by Netlify while serving is removed', { firestore: QUOTA, site: publishedSite({ files: { [LISTING]: page(LISTING) + '<script async src="/.netlify/scripts/hud?variant=public" data-netlify-site-id="x"></script>' } }) }, reused],
  ['rules refusal (403) -> build fails, no fallback', { firestore: [403], site: publishedSite() }, (r) => { failed(/HTTP 403/)(r); assert.doesNotMatch(r.log, /fallback|WARNING/); }],
  ['malformed data -> build fails, no fallback', { firestore: [200, '[]'], site: publishedSite() }, (r) => { failed(/malformed/)(r); assert.doesNotMatch(r.log, /fallback|WARNING/); }],
  ['published page missing -> build fails', { firestore: QUOTA, site: publishedSite({ files: { [LISTING]: null } }) }, failed(/fallback: .*HTTP 404/)],
  ['app shell served instead of the page -> build fails', { firestore: QUOTA, site: publishedSite({ files: { [LISTING]: page('/') } }) }, failed(/not the expected page/)],
  ['unexpected script -> build fails', { firestore: QUOTA, site: publishedSite({ files: { [LISTING]: page(LISTING, '<script>x()</script>') } }) }, failed(/unexpected script/)],
  ['published copy older than 14 days -> build fails', { firestore: QUOTA, site: publishedSite({ date: '2026-12-01' }) }, failed(/too old/)],
  ['published copy without listings -> build fails', { firestore: QUOTA, site: publishedSite({ noListings: true }) }, failed(/has 0 listings/)],
  ['path traversal in the sitemap -> build fails', { firestore: QUOTA, site: publishedSite({ path: '/bidhaa/../../x/' }) }, failed(/unexpected published path/)]
];
const results = await Promise.all(cases.map(async ([name, input, check]) => { try { check(await run(input)); return [name]; } catch (e) { return [name, e]; } }));
for (const [name, e] of results) console.log((e ? '  FAIL ' : '  PASS ') + name + (e ? '\n' + e.message : ''));
const bad = results.filter(r => r[1]).length;
console.log(bad ? bad + ' FAILED' : results.length + ' passed'); process.exit(bad ? 1 : 0);
