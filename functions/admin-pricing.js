'use strict';
/* [PRICING 2026-12-29] Pricing as backend configuration (system/pricing), with code defaults.
 * - Plans (subscriptions) and boost minimum prices are read from system/pricing; the code values in
 *   pricing-core.js are the DEFAULTS used when no stored entry exists (behaviour unchanged by default).
 * - A stored entry that is malformed does NOT fall back to the default price: it is switched OFF (fail-closed).
 * - Writes: adminPlan* and adminBoostConfigSet only (finance.manage + MFA + reason + audit). Clients cannot write
 *   system/pricing (firestore.rules). Purchases read the plan through planFor() at purchase time.
 * Billing rules: price in whole TSh (100..10,000,000); period 'month' (+1 calendar month) or 'year' (+1 calendar year);
 * the price charged is the plan price at purchase time; no proration; a deactivated plan cannot be bought, but existing
 * subscriptions run until subscriptionValidUntil. */
const admin = require('firebase-admin');
const { onCall, HttpsError } = require('./errors');
const authz = require('./authz');
const AA = require('./admin-authority')._internal;
const { SUBSCRIPTION_PRICES } = require('./pricing-core');

const REGION = 'europe-west1';
const DOC = 'system/pricing';
const BOOST_DEFAULTS = Object.freeze({ productsMin: 2000, servicesMin: 1000 });
const NAME_RE = /^[A-Z][A-Z ]{1,38}[A-Z]$/;
const db = () => admin.firestore();

function defaultPlans() {
  const out = {};
  for (const name of Object.keys(SUBSCRIPTION_PRICES)) {
    out[name] = { name, price: SUBSCRIPTION_PRICES[name], period: name.indexOf('YEAR') !== -1 ? 'year' : 'month', active: true, source: 'default' };
  }
  return out;
}
function planFieldError(p) {
  if (!p || typeof p !== 'object') return 'plan';
  if (!(Number.isInteger(p.price) && p.price >= 100 && p.price <= 10000000)) return 'price';
  if (['month', 'year'].indexOf(p.period) === -1) return 'period';
  if (typeof p.active !== 'boolean') return 'active';
  return null;
}
function validBoostMin(v) { return Number.isInteger(v) && v >= 500 && v <= 100000; }

async function loadPricing(t) {
  const ref = db().doc(DOC);
  const s = t ? await t.get(ref) : await ref.get();
  const cfg = s.exists ? (s.data() || {}) : {};
  const plans = defaultPlans();
  const stored = cfg.plans && typeof cfg.plans === 'object' ? cfg.plans : {};
  for (const k of Object.keys(stored)) {
    const name = String(k).toUpperCase();
    if (!NAME_RE.test(name)) continue;
    const p = stored[k] || {};
    if (planFieldError(p)) { plans[name] = { name, price: 0, period: 'month', active: false, source: 'invalid_config' }; continue; }
    plans[name] = { name, price: p.price, period: p.period, active: p.active, source: 'config' };
  }
  const b = cfg.boost || {};
  const boost = {
    productsMin: validBoostMin(b.productsMin) ? b.productsMin : BOOST_DEFAULTS.productsMin,
    servicesMin: validBoostMin(b.servicesMin) ? b.servicesMin : BOOST_DEFAULTS.servicesMin,
    source: s.exists ? 'config' : 'default'
  };
  return { plans, boost, stored: s.exists, updatedAt: cfg.updatedAt || null };
}
async function planFor(title) {
  const { plans } = await loadPricing();
  return plans[String(title || '').trim().toUpperCase()] || null;
}
async function boostBase(collectionName) {
  const { boost } = await loadPricing();
  return collectionName === 'services' ? boost.servicesMin : boost.productsMin;
}

const needPerm = (req, permission, action, target) => AA.requirePermission(req, permission, action, target);
const TARGET = { kind: 'system', id: 'pricing' };

const pricingPublicConfig = onCall({ region: REGION }, async () => {
  const { plans } = await loadPricing();
  return { plans: Object.values(plans).filter(p => p.active).map(p => ({ name: p.name, price: p.price, period: p.period })) };
});

const adminPricingGet = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.read', 'PRICING_GET', TARGET);
  return await loadPricing();
});

const adminPlanUpsert = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.manage', 'PRICING_PLAN_UPSERT', TARGET);
  await AA.requireMfa(req, 'PRICING_PLAN_UPSERT');
  const d = req.data || {};
  const reason = AA.requireReason(d.reason, 10);
  const name = String(d.name || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!NAME_RE.test(name)) throw new HttpsError('invalid-argument', 'Jina la kifurushi: herufi kubwa na nafasi (3-40).');
  const entry = { price: Number(d.price), period: String(d.period || ''), active: d.active !== false };
  const err = planFieldError(entry);
  if (err) throw new HttpsError('invalid-argument', 'Thamani si sahihi: ' + err + ' (bei 100-10,000,000 TSh; period month|year).');
  const ref = db().doc(DOC);
  await db().runTransaction(async (t) => {
    const before = (await loadPricing(t)).plans[name] || null;
    t.set(ref, { plans: { [name]: Object.assign({}, entry, { updatedAt: new Date().toISOString(), updatedBy: req.auth.uid }) }, updatedAt: new Date().toISOString(), updatedBy: req.auth.uid }, { merge: true });
    await AA.writeAudit(req, 'PRICING_PLAN_UPSERT', TARGET, { reason, plan: name, before, after: entry }, t, 'success');
  });
  return { ok: true, name, plan: entry };
});

const adminPlanSetActive = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.manage', 'PRICING_PLAN_SET_ACTIVE', TARGET);
  await AA.requireMfa(req, 'PRICING_PLAN_SET_ACTIVE');
  const d = req.data || {};
  const reason = AA.requireReason(d.reason, 10);
  if (typeof d.active !== 'boolean') throw new HttpsError('invalid-argument', 'active lazima iwe true au false.');
  const name = String(d.name || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const ref = db().doc(DOC);
  await db().runTransaction(async (t) => {
    const cur = await loadPricing(t);
    const before = cur.plans[name];
    if (!before) throw new HttpsError('not-found', 'Kifurushi hakipo.');
    if (before.source === 'invalid_config' && d.active === true) throw new HttpsError('failed-precondition', 'Kifurushi kina thamani batili; sahihisha bei/period kwanza.');
    const after = Object.assign({ price: before.price, period: before.period }, { active: d.active });
    if (planFieldError(after)) throw new HttpsError('failed-precondition', 'Kifurushi hakina thamani kamili; sahihisha kwanza.');
    t.set(ref, { plans: { [name]: Object.assign({}, after, { updatedAt: new Date().toISOString(), updatedBy: req.auth.uid }) }, updatedAt: new Date().toISOString(), updatedBy: req.auth.uid }, { merge: true });
    await AA.writeAudit(req, 'PRICING_PLAN_SET_ACTIVE', TARGET, { reason, plan: name, before: { active: before.active }, after: { active: d.active } }, t, 'success');
  });
  return { ok: true, name, active: d.active };
});

const adminBoostConfigSet = onCall({ region: REGION }, async (req) => {
  await needPerm(req, 'finance.manage', 'PRICING_BOOST_SET', TARGET);
  await AA.requireMfa(req, 'PRICING_BOOST_SET');
  const d = req.data || {};
  const reason = AA.requireReason(d.reason, 10);
  if (!validBoostMin(d.productsMin) || !validBoostMin(d.servicesMin)) throw new HttpsError('invalid-argument', 'Kiwango cha chini cha boost: 500-100,000 TSh (nambari kamili).');
  const ref = db().doc(DOC);
  const after = { productsMin: d.productsMin, servicesMin: d.servicesMin };
  await db().runTransaction(async (t) => {
    const before = (await loadPricing(t)).boost;
    t.set(ref, { boost: after, updatedAt: new Date().toISOString(), updatedBy: req.auth.uid }, { merge: true });
    await AA.writeAudit(req, 'PRICING_BOOST_SET', TARGET, { reason, before: { productsMin: before.productsMin, servicesMin: before.servicesMin }, after }, t, 'success');
  });
  return { ok: true, boost: after };
});

module.exports = { loadPricing, planFor, boostBase, planFieldError, defaultPlans, pricingPublicConfig, adminPricingGet, adminPlanUpsert, adminPlanSetActive, adminBoostConfigSet, DOC };
