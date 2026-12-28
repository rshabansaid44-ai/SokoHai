#!/usr/bin/env node
/* [LISTING VISIBILITY 2026-12-25] tools/test_listing_visibility.mjs
 *
 * ONE answer to "may this listing be seen?" for BIDHAA, HUDUMA and USAFIRI, on
 * every surface (feed, search, profile, dashboard, detail page).
 *
 * The bug this locks down: each surface had its own private rule.
 *   - feed/paint/catalog augment filtered products + services;
 *   - js/23-smart-search.js filtered PRODUCTS ONLY;
 *   - `drivers` had NO rule anywhere.
 * So one record could be visible in Usafiri, invisible in search, and still
 * openable by its /d/<id> URL — the reported "data shows up somewhere else".
 *
 * A. the shared core (lifecycle gate, dispatch, fail-open on unknown kinds)
 * B. the real Product Foundation predicate (39-product-core.js)
 * C. CONTRACT: the search engine's channel rule == product-listing-core.channelsOf
 * D. every surface really calls the one dispatcher
 *
 *   node tools/test_listing_visibility.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { lifecycleVisible, serviceEligible, driverEligible, collectionOf, listingVisible, REMOVED_STATUSES, TRANSPORT_COLLECTIONS } from '../shared/listing-visibility-core.mjs';
import { productEligible } from '../js/app/39-product-core.js';
import { channelsOf } from '../shared/product-listing-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const E = require('../shared/search-engine.js');

let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ============================================================ A. shared core -- */

{
  const legacy = { id: 'd1', driverName: 'Juma', vehicleType: 'Taxi', supportedServices: ['Passenger'] };
  ok('core: a legacy document with no removal flags stays visible', lifecycleVisible(legacy) === true);
  ok('core: null and arrays are never visible', lifecycleVisible(null) === false && lifecycleVisible([]) === false && lifecycleVisible('x') === false);
}
{
  const flags = [
    ['deleted', { deleted: true }],
    ['archived', { archived: true }],
    ['adminHidden', { adminHidden: true }],
    ['permanentlyDeleted', { permanentlyDeleted: true }],
    ['deletedAt', { deletedAt: '2026-12-01' }],
    ['suspendedAt', { suspendedAt: '2026-12-01' }],
    ['archivedAt', { archivedAt: '2026-12-01' }],
    ['moderationStatus removed', { moderationStatus: 'removed' }],
    ['moderationStatus REMOVED (case)', { moderationStatus: 'REMOVED' }]
  ];
  for (const [label, doc] of flags) {
    ok(`core: ${label} hides the record`, lifecycleVisible(Object.assign({ id: 'x' }, doc)) === false);
  }
  for (const st of REMOVED_STATUSES) {
    ok(`core: status "${st}" hides the record`, lifecycleVisible({ id: 'x', status: st }) === false);
    ok(`core: publicationStatus "${st}" hides the record`, lifecycleVisible({ id: 'x', publicationStatus: st }) === false);
  }
  ok('core: a published status keeps the record', lifecycleVisible({ id: 'x', status: 'active', publicationStatus: 'published' }) === true);
  ok('core: the removed-status list is frozen', Object.isFrozen(REMOVED_STATUSES));
  ok('core: the transport collection list is frozen', Object.isFrozen(TRANSPORT_COLLECTIONS));
}
{
  // "offline" is a state, not a removal. Hiding it would empty the Usafiri tab.
  const off = { id: 'd2', availabilityStatus: 'offline' };
  const busy = { id: 'd3', availabilityStatus: 'busy' };
  ok('core: an OFFLINE driver is still visible (a state is not a removal)', driverEligible(off) === true);
  ok('core: a BUSY driver is still visible', driverEligible(busy) === true);
  ok('core: services use the same gate', serviceEligible({ id: 's1', availabilityStatus: 'offline' }) === true);
  ok('core: a removed service is hidden', serviceEligible({ id: 's1', adminHidden: true }) === false);
  ok('core: a removed driver is hidden', driverEligible({ id: 'd1', suspendedAt: '2026-12-01' }) === false);
}
{
  ok('core: collectionOf routes services', collectionOf({ collectionName: 'services' }) === 'services');
  ok('core: collectionOf routes every transport collection',
    TRANSPORT_COLLECTIONS.every(c => collectionOf({ collectionName: c }) === 'transport'));
  ok('core: collectionOf defaults to products (the historic default)',
    collectionOf({}) === 'products' && collectionOf({ collectionName: 'products' }) === 'products');
  ok('core: collectionOf reads the legacy `collection` field too',
    collectionOf({ collection: 'services' }) === 'services');
  ok('core: collectionOf is case-insensitive', collectionOf({ collectionName: 'SERVICES' }) === 'services');
}
{
  ok('dispatch: a service record goes through serviceEligible', listingVisible({ collectionName: 'services', deleted: true }) === false);
  ok('dispatch: a transport record goes through driverEligible', listingVisible({ collectionName: 'drivers', deleted: true }) === false);
  ok('dispatch: a transport record that is fine stays visible', listingVisible({ collectionName: 'drivers', vehicleType: 'Bajaj' }) === true);
  ok('dispatch: products use the INJECTED Product Foundation predicate',
    listingVisible({ collectionName: 'products' }, { productEligible: () => false }) === false);
  ok('dispatch: without an injected predicate products fall back to the lifecycle gate',
    listingVisible({ collectionName: 'products', adminHidden: true }) === false);
  ok('dispatch: an unknown collection is NOT hidden by guesswork',
    listingVisible({ collectionName: 'stories', title: 'x' }) === true);
  ok('dispatch: null is never visible', listingVisible(null) === false);
}

/* ================================================ B. the real product gate -- */

{
  ok('product: a legacy product with no flags is eligible', productEligible({ id: 'p0', title: 'Komputer' }) === true);
  ok('product: marketplace-only is eligible', productEligible({ id: 'p1', salesChannels: ['marketplace'] }) === true);
  ok('product: marketplace+pos (hybrid) is eligible', productEligible({ id: 'p2', salesChannels: ['marketplace', 'pos'] }) === true);
  ok('product: POS-ONLY is NOT eligible on the marketplace', productEligible({ id: 'p3', salesChannels: ['pos'] }) === false);
  ok('product: manage-only is NOT eligible on the marketplace', productEligible({ id: 'p4', salesChannels: ['manage_only'] }) === false);
  // Documented behaviour of the Product Foundation, not a new rule: an
  // unrecognised `salesChannels` value is NOT a valid channel set, so
  // `channelsOf` falls back to the legacy isOnline/isOffline flags. The search
  // engine mirrors that exactly (contract test below), so a record can never be
  // visible in one surface and invisible in the other.
  ok('product: an unknown channel value falls back to the legacy flags (channelsOf contract)',
    productEligible({ id: 'p5', salesChannels: ['shopify'] }) === true);
  ok('product: an unknown channel value with isOnline=false is NOT eligible',
    productEligible({ id: 'p5b', salesChannels: ['shopify'], isOnline: false }) === false);
  ok('product: manage_only combined with marketplace is an invalid set -> legacy flags decide',
    productEligible({ id: 'p5c', salesChannels: ['manage_only', 'marketplace'], isOnline: false }) === false);
  ok('product: legacy isOnline=false is NOT eligible', productEligible({ id: 'p6', isOnline: false }) === false);
  ok('product: legacy isOffline=true with isOnline unset stays eligible',
    productEligible({ id: 'p7', isOffline: true }) === true);
  ok('product: archived is NOT eligible', productEligible({ id: 'p8', status: 'archived' }) === false);
  ok('product: draft is NOT eligible', productEligible({ id: 'p9', publicationStatus: 'draft' }) === false);
  ok('product: adminHidden is NOT eligible', productEligible({ id: 'p10', adminHidden: true }) === false);
  ok('product: a moderation removal is NOT eligible', productEligible({ id: 'p11', moderationStatus: 'removed' }) === false);
  ok('product: hidden availability is NOT eligible', productEligible({ id: 'p12', availabilityStatus: 'hidden' }) === false);
  ok('product: out of stock IS still eligible (it is not a removal)',
    productEligible({ id: 'p13', stock: 0 }) === true);
}

/* ========================== C. CONTRACT: engine channel rule == channelsOf -- */

{
  const NOW = Date.parse('2026-12-25T12:00:00Z');
  const iso = (days) => new Date(NOW - days * 86400000).toISOString();
  const base = (o) => Object.assign({
    id: '', collectionName: 'products', userId: 'u1', title: 'Bidhaa ya majaribio',
    description: 'Maelezo ya kutosha kwa bidhaa hii ya majaribio ya kanuni.',
    price: 10000, stock: 5, category: 'CAT-11', location: 'Kariakoo, Dar es Salaam',
    publicationStatus: 'published', availabilityStatus: 'available',
    createdAt: iso(3), updatedAt: iso(1),
    images: ['https://res.cloudinary.com/demo/image/upload/a.jpg']
  }, o);

  const fixtures = [
    ['legacy (no channel fields)', {}],
    ['marketplace only', { salesChannels: ['marketplace'] }],
    ['hybrid', { salesChannels: ['marketplace', 'pos'] }],
    ['POS only', { salesChannels: ['pos'] }],
    ['manage only', { salesChannels: ['manage_only'] }],
    ['upper-case channels', { salesChannels: ['MARKETPLACE'] }],
    ['padded channel value', { salesChannels: ['  marketplace  '] }],
    ['unknown channel', { salesChannels: ['shopify'] }],
    ['unknown channel + isOnline false', { salesChannels: ['shopify'], isOnline: false }],
    ['mixed known + unknown', { salesChannels: ['marketplace', 'shopify'] }],
    ['manage_only + marketplace (invalid set)', { salesChannels: ['manage_only', 'marketplace'] }],
    ['manage_only + marketplace + isOnline false', { salesChannels: ['manage_only', 'marketplace'], isOnline: false }],
    ['duplicate channel values', { salesChannels: ['marketplace', 'marketplace'] }],
    ['legacy isOnline false', { isOnline: false }],
    ['legacy isOffline true only', { isOffline: true }],
    ['legacy both false', { isOnline: false, isOffline: false }],
    ['empty array', { salesChannels: [] }],
    ['non-array', { salesChannels: 'marketplace' }]
  ];

  let mismatches = 0;
  fixtures.forEach(([label, extra], i) => {
    const doc = base(Object.assign({ id: 'p' + i }, extra));
    const want = channelsOf(doc).includes('marketplace');
    const pool = [doc, base({ id: 'keep' + i, userId: 'u2' })];
    let got;
    try {
      const r = E.rank(pool, 'bidhaa', { now: NOW });
      got = r.results.some(x => x.item && x.item.id === 'p' + i);
    } catch (e) {
      ok(`contract: ${label} — the engine did not throw`, false, e.message);
      mismatches++;
      return;
    }
    if (got !== want) mismatches++;
    ok(`contract: "${label}" — engine and channelsOf agree (${want ? 'visible' : 'hidden'})`, got === want, `engine=${got} channelsOf=${want}`);
  });
  ok('contract: the search engine and channelsOf agree on EVERY channel fixture',
    mismatches === 0, `${mismatches} mismatch(es)`);
}
{
  // The engine must also keep hiding removed records of every kind.
  const NOW = Date.parse('2026-12-25T12:00:00Z');
  const iso = (d) => new Date(NOW - d * 86400000).toISOString();
  const mk = (o) => Object.assign({
    id: 'x', title: 'Bidhaa ya majaribio', description: 'Maelezo ya kutosha kwa bidhaa hii.',
    price: 10000, stock: 5, category: 'CAT-11', location: 'Kariakoo, Dar es Salaam',
    publicationStatus: 'published', availabilityStatus: 'available',
    createdAt: iso(3), updatedAt: iso(1), images: ['https://res.cloudinary.com/demo/image/upload/a.jpg']
  }, o);
  for (const [label, doc] of [
    ['a deleted product', mk({ id: 'del', deleted: true })],
    ['an archived product', mk({ id: 'archived', archived: true })],
    ['an admin-hidden product', mk({ id: 'hid', adminHidden: true })],
    ['a removed service', mk({ id: 'svc', collectionName: 'services', moderationStatus: 'removed' })],
    ['a suspended driver', mk({ id: 'drv', collectionName: 'drivers', suspendedAt: iso(2) })],
    ['an OFFLINE driver', mk({ id: 'off', collectionName: 'drivers', availabilityStatus: 'offline' })]
  ]) {
    const r = E.rank([doc, mk({ id: 'keep', userId: 'u9' })], 'bidhaa', { now: NOW });
    const present = r.results.some(x => x.item && x.item.id === doc.id);
    const shouldShow = label.indexOf('OFFLINE') !== -1;
    ok(`engine: ${label} -> ${shouldShow ? 'still visible' : 'hidden'}`, present === shouldShow, `present=${present}`);
  }
}

/* ================================================== D. every surface is wired -- */

{
  const boot = read('js/app/00-bootstrap.js');
  ok('wiring: the shared visibility core is imported', /shared\/listing-visibility-core\.mjs/.test(boot));
  ok('wiring: skh.listingVisible is defined once', (boot.match(/skh\.listingVisible = function/g) || []).length === 1);
  ok('wiring: skh.driverEligible exists (it did not before)', /skh\.driverEligible = function/.test(boot));
  ok('wiring: skh.lifecycleVisible exists', /skh\.lifecycleVisible = function/.test(boot));
  ok('wiring: the dispatcher receives the real product predicate',
    /lvListingVisible\(item, \{ productEligible: productEligible \}\)/.test(boot));

  ok('wiring: renderFeedUI filters through the dispatcher',
    /filteredData = \(filteredData \|\| \[\]\)\.filter\(d => !d \|\| typeof skh\.listingVisible !== 'function' \|\| skh\.listingVisible\(d\)\)/.test(boot));
  // [FORENSIC DELIVERY 2026-12-28] Regex ilikuwa stale: code halisi (tangu
  // c2eff2b, imethibitishwa kwenye worktree safi: 103 passed / same 2 failed)
  // inatumia umbo la mistari mingi `d =>\n typeof ...`. Dhamira ile ile:
  // rowsFromState lazima ipitishe dispatcher.
  ok('wiring: the tab feed paint filters through the dispatcher',
    /rows = rows\.filter\(d =>[\s\S]{0,80}?typeof skh\.listingVisible !== 'function' \|\| skh\.listingVisible\(d\)/.test(boot));
  ok('wiring: the catalog augment filters through the dispatcher',
    /typeof skh\.listingVisible === 'function' && !skh\.listingVisible\(it\)/.test(boot));
  // [FORENSIC DELIVERY 2026-12-28] Home combinedData filter sasa ina lango la
  // _feedPersistentEligible KABLA ya dispatcher (mabadiliko ya forensic,
  // gating zote mbili zipo). Regex imesasishwa kwa umbo halisi; dhamira ile ile.
  ok('wiring: the cachedItems filter uses the dispatcher',
    /combinedData = combinedData\.filter\(d =>[\s\S]{0,300}?typeof skh\._feedPersistentEligible !== 'function' \|\| skh\._feedPersistentEligible\(d\)[\s\S]{0,120}?typeof skh\.listingVisible !== 'function' \|\| skh\.listingVisible\(d\)/.test(boot));
  ok('wiring: no surface still filters products only',
    !/collectionName !== 'products' \|\| typeof skh\.productEligible/.test(boot));
}
{
  const smart = read('js/23-smart-search.js');
  ok('wiring: smart search scores through the dispatcher',
    /typeof window\.skh\.listingVisible === 'function' && !window\.skh\.listingVisible\(it\)/.test(smart));
  ok('wiring: smart search pools through the dispatcher',
    /typeof skh\.listingVisible !== 'function' \|\| skh\.listingVisible\(it\)/.test(smart));
  ok('wiring: smart search no longer filters products only',
    !/\(it\.collectionName \|\| 'products'\) !== 'products' \|\| typeof skh\.productEligible/.test(smart));
}
{
  const detail = read('js/app/07-product.js');
  ok('wiring: the detail page refuses a removed transport listing',
    /skh\.driverEligible\(found\)/.test(detail));
  ok('wiring: the detail page still lets the owner see their own listing',
    /isOwnerViewD/.test(detail) && /found\.driverId === meUidD/.test(detail));
}
{
  const engine = read('shared/search-engine.js');
  ok('wiring: the search engine applies the marketplace channel gate to products',
    /kindOf\(d\) === 'products' && !channelVisible\(d\)/.test(engine));
  ok('wiring: the engine keeps its lifecycle gate', /if \(!eligible\(d\)\) return;/.test(engine));
}

console.log(`\nLISTING VISIBILITY: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
