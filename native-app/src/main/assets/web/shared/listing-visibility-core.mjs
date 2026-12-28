/* [LISTING VISIBILITY 2026-12-25] shared/listing-visibility-core.mjs
 *
 * ONE ANSWER TO "MAY THIS LISTING BE SEEN?" — for every collection and every
 * surface (feed, search, profile, dashboard, chat discovery, negotiation).
 *
 * WHAT WAS WRONG (measured, not guessed)
 *   Each surface had its own private idea of the rule:
 *     - `renderFeedUI` / `paint()` / `_catalogSearchAugment` filtered PRODUCTS
 *       with `productEligible` and SERVICES with `serviceEligible`;
 *     - `js/23-smart-search.js` filtered PRODUCTS only — a service that had been
 *       suspended or removed still came back from SEARCH;
 *     - `drivers` had NO rule anywhere: a driver with `adminHidden`, `deleted`
 *       or `moderationStatus: 'removed'` kept appearing in Usafiri, in search and
 *       on its own detail page.
 *   The result is the reported symptom: one record, several surfaces, several
 *   different answers — "data shows up somewhere else".
 *
 * DESIGN
 *   - `lifecycleVisible()` is the single fail-closed gate for removal flags.
 *     It only rejects documents that an owner, an admin or a server explicitly
 *     marked as gone. A legacy document with none of those fields stays visible
 *     exactly as before — nothing legitimate is hidden.
 *   - `driverEligible()` and `serviceEligible()` are the same gate. They do NOT
 *     read `availabilityStatus`: "offline" is a state, not a removal, and hiding
 *     offline drivers would empty the whole Usafiri tab.
 *   - `listingVisible(item, opts)` is the dispatcher. The product predicate is
 *     INJECTED (`opts.productEligible`) so this module never imports the Product
 *     Foundation and the two can never drift into a cycle.
 *   - Unknown collections are NOT hidden. Guessing would be worse than the bug.
 */

/** Status values that mean "not for sale" in any of the three legacy spellings. */
export const REMOVED_STATUSES = Object.freeze([
  'deleted', 'archived', 'suspended', 'blocked', 'rejected', 'removed', 'inactive', 'draft'
]);

const txt = v => String(v == null ? '' : v).trim();
const low = v => txt(v).toLowerCase();

/** Collections that mean "transport" in this codebase (legacy + current). */
export const TRANSPORT_COLLECTIONS = Object.freeze(['drivers', 'transport_profiles', 'logistics_companies']);

/**
 * The one fail-closed lifecycle gate.
 * @returns {boolean} false only when the document is explicitly gone.
 */
export function lifecycleVisible(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (data.deleted === true || data.archived === true || data.adminHidden === true) return false;
  if (data.permanentlyDeleted === true) return false;
  if (data.deletedAt || data.suspendedAt || data.archivedAt) return false;
  if (low(data.moderationStatus) === 'removed') return false;
  if (REMOVED_STATUSES.indexOf(low(data.publicationStatus || data.status || data.listingStatus)) !== -1) return false;
  return true;
}

/** HUDUMA — same gate, no product-only conditions (no saleMode, no channels). */
export function serviceEligible(data) {
  return lifecycleVisible(data);
}

/** USAFIRI — same gate. `availabilityStatus` is deliberately NOT consulted. */
export function driverEligible(data) {
  return lifecycleVisible(data);
}

/**
 * Which collection a record came from.
 * @returns {'products'|'services'|'transport'|string}
 */
export function collectionOf(item) {
  const raw = low(item && (item.collectionName || item.collection));
  if (!raw) return 'products';
  if (raw === 'services' || raw === 'service') return 'services';
  if (TRANSPORT_COLLECTIONS.indexOf(raw) !== -1) return 'transport';
  if (raw === 'products' || raw === 'product') return 'products';
  return raw;
}

/**
 * THE dispatcher every surface must call.
 *
 * @param {object} item  a record with `collectionName` (or `collection`)
 * @param {{productEligible?: (p:object)=>boolean}} [opts]
 *        the Product Foundation predicate, injected by the caller
 * @returns {boolean} false = must not be shown anywhere
 */
export function listingVisible(item, opts = {}) {
  if (!item || typeof item !== 'object') return false;
  const col = collectionOf(item);
  if (col === 'services') return serviceEligible(item);
  if (col === 'transport') return driverEligible(item);
  if (col === 'products') {
    const fn = opts && opts.productEligible;
    return typeof fn === 'function' ? fn(item) : lifecycleVisible(item);
  }
  // Unknown collection: its own module owns the rule. Never hide by guesswork.
  return true;
}
