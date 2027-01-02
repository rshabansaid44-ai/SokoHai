/* [ADMIN-CONSOLE 2026-12-29] Admin Portal UI for the server-authoritative modules in functions/admin-console.js
 * (and the existing admin-authority callables for account status / roles).
 * Every value shown comes from a callable response. Every action goes through a callable that enforces
 * the permission, MFA and reason server-side; the UI only hides controls the server would refuse (ctx.hasPerm),
 * and never treats that hiding as the security boundary.
 * States: loading, empty, error (server message shown), detail view, confirmation panel for sensitive actions. */

const ROLE_OPTIONS = ['superAdmin', 'financeAdmin', 'marketplaceAdmin', 'customerSupportAdmin', 'moderationAdmin', 'securityAdmin', 'admin', 'none'];
const REPORT_KIND_OPTIONS = ['listing_reports', 'chatReports', 'story_reports', 'live_reports'];
const RIDE_STATUS_OPTIONS = ['searching', 'offered', 'accepted', 'pickup_pending', 'in_transit', 'delivered', 'completed', 'cancelled', 'expired', 'failed', 'disputed', 'reassignment_required'];
const VIOLATION_TYPES = ['bei_juu', 'bidhaa_bandia', 'udanganyifu', 'matangazo_yasiyo_sahihi', 'nyingine'];

const I18N = {
  cm_err_permission: ['You do not have permission for this action.', 'Huna ruhusa ya hatua hii.'],
  cm_err_precondition: ['This action cannot be completed in the current state.', 'Hatua hii haiwezi kukamilika kwa hali ya sasa.'],
  cm_err_generic: ['The request failed.', 'Ombi halikufanikiwa.'],
  cm_loading: ['Loading…', 'Inapakia…'], cm_working: ['Working…', 'Inafanya kazi…'], cm_done: ['Done. The change was recorded in the audit log.', 'Imekamilika. Mabadiliko yamerekodiwa kwenye kumbukumbu.'],
  cm_split_col: ['Cost split (platform / seller)', 'Gawio (jukwaa / muuzaji)'], cm_split_unset: ['Not set: not redeemable', 'Haijawekwa: haiwezi kutumika'],
  cm_split_h: ['Cost sharing per campaign (Owner / Super Admin only)', 'Gawio la gharama kwa kampeni (Owner / Super Admin pekee)'], cm_split_platform: ['Platform %', 'Jukwaa %'], cm_split_seller: ['Seller %', 'Muuzaji %'],
  cm_split_set: ['Set split', 'Weka gawio'], cm_split_summary: ['Set {0} split: platform {1}% / seller {2}%.', 'Weka gawio la {0}: jukwaa {1}% / muuzaji {2}%.'],
  cm_split_locked: ['Only the Super Admin (Owner) can set cost sharing.', 'Owner / Super Admin pekee ndiye anaweza kuweka gawio.'],
  cm_coupon_note: ['Coupons redeem at checkout for products (Wallet and PesaPal). Services and negotiated orders are not eligible.', 'Kodi zinatumika wakati wa malipo kwa bidhaa (Wallet na PesaPal). Huduma na oda za majadiliano hazistahiki.'],
  cm_plan_h: ['Plans (live, from system/pricing)', 'Mipango (ya sasa, kutoka system/pricing)'], cm_plan_price: ['Price (TSh)', 'Bei (TSh)'], cm_plan_period: ['Period', 'Kipindi'],
  cm_plan_active: ['Active', 'Hai'], cm_plan_source: ['Source', 'Chanzo'], cm_plan_save: ['Save plan', 'Hifadhi mpango'], cm_plan_name: ['Plan name (A–Z and spaces)', 'Jina la mpango (A–Z na nafasi)'],
  cm_plan_summary: ['Save plan {0}: TSh {1} per {2}, active {3}.', 'Hifadhi mpango {0}: TSh {1} kwa {2}, hai {3}.'], cm_plan_toggle: ['Set plan {0} active = {1}.', 'Weka mpango {0} hai = {1}.'],
  cm_boost_h: ['Boost minimums (TSh)', 'Viwango vya chini vya boost (TSh)'], cm_boost_products: ['Products minimum', 'Kiwango cha chini bidhaa'], cm_boost_services: ['Services minimum', 'Kiwango cha chini huduma'],
  cm_boost_save: ['Save boost minimums', 'Hifadhi viwango vya boost'], cm_boost_summary: ['Save boost minimums: products {0}, services {1}.', 'Hifadhi viwango vya boost: bidhaa {0}, huduma {1}.'],
  cm_plans_readonly: ['Read-only: your role cannot change prices.', 'Kusoma tu: jukumu lako haliwezi kubadilisha bei.'],
  cm_ride_pick: ['Select a delivery row to see details and actions.', 'Chagua safari kuona maelezo na vitendo.'], cm_ride_detail: ['Ride detail', 'Maelezo ya safari'],
  cm_hold_on: ['Place hold', 'Weka hold'], cm_hold_off: ['Release hold', 'Ondoa hold'], cm_hold_summary: ['{0} admin hold on ride {1}.', '{0} hold ya admin kwenye safari {1}.'],
  cm_prefer: ['Prefer driver', 'Pendelea dereva'], cm_driver_uid: ['Driver UID', 'UID ya dereva'], cm_prefer_summary: ['Prefer driver {0} for ride {1}.', 'Pendelea dereva {0} kwa safari {1}.'],
  cm_hold_state: ['Admin hold', 'Hold ya admin'], cm_plan_form: ['Add or change a plan', 'Ongeza au badilisha mpango'],
  cm_reason_label: ['Reason (at least {0} characters, recorded in the audit log)', 'Sababu (angalau herufi {0}, itarekodiwa kwenye kumbukumbu)'],
  cm_reason_short: ['The reason must be at least {0} characters.', 'Sababu lazima iwe angalau herufi {0}.'],
  cm_confirm: ['Confirm', 'Thibitisha'], cm_cancel: ['Cancel', 'Ghairi'], cm_refresh: ['Refresh', 'Onyesha upya'],
  cm_search: ['Search', 'Tafuta'], cm_search_placeholder: ['Search by email', 'Tafuta kwa barua pepe'], cm_filter_role: ['Filter by role', 'Chuja kwa jukumu'],
  cm_all: ['All', 'Zote'], cm_email: ['Email', 'Barua pepe'], cm_role: ['Role', 'Jukumu'], cm_disabled: ['Disabled', 'Imezimwa'], cm_last_sign_in: ['Last sign-in', 'Kuingia mara ya mwisho'],
  cm_open: ['Open', 'Fungua'], cm_empty: ['No records.', 'Hakuna rekodi.'], cm_truncated: ['Showing the first 5,000 accounts; narrow the search if needed.', 'Inaonyesha akaunti 5,000 za kwanza.'],
  cm_when: ['When', 'Lini'], cm_action: ['Action', 'Kitendo'], cm_result: ['Result', 'Matokeo'], cm_activity: ['Activity (audit log)', 'Shughuli (kumbukumbu)'],
  cm_change_role: ['Change role', 'Badilisha jukumu'], cm_review: ['Review…', 'Kagua…'],
  cm_role_summary: ['Change the role of {0} from {1} to {2}. This is a platform-wide authority change.', 'Badilisha jukumu la {0} kutoka {1} kwenda {2}. Hii ni mabadiliko ya mamlaka ya mfumo mzima.'],
  cm_user_placeholder: ['Search users by email or name (3+ characters)', 'Tafuta watumiaji kwa barua pepe au jina (herufi 3+)'], cm_user_start: ['Enter a search to see users.', 'Andika utafutaji kuona watumiaji.'],
  cm_name: ['Name', 'Jina'], cm_created: ['Created', 'Imeundwa'], cm_history: ['Actions on this user (audit log)', 'Vitendo kwa mtumiaji huyu (kumbukumbu)'], cm_no_history: ['No actions recorded.', 'Hakuna kitendo kilichorekodiwa.'],
  cm_suspend: ['Suspend account', 'Simamisha akaunti'], cm_reactivate: ['Reactivate account', 'Washa akaunti'],
  cm_status_summary: ['Set the account of {0} to {1}.', 'Weka akaunti ya {0} kuwa {1}.'],
  cm_seller_placeholder: ['Seller user ID', 'Kitambulisho cha muuzaji'], cm_seller_uid: ['Seller user ID', 'Kitambulisho cha muuzaji'],
  cm_type: ['Type', 'Aina'], cm_note: ['Note', 'Maelezo'], cm_violations: ['Violations', 'Ukiukaji'], cm_no_violations: ['No violations recorded.', 'Hakuna ukiukaji uliorekodiwa.'],
  cm_show_listings: ['Show listings', 'Onyesha matangazo'], cm_listings: ['Listings', 'Matangazo'], cm_title: ['Title', 'Kichwa'], cm_price: ['Price', 'Bei'], cm_status: ['Status', 'Hali'],
  cm_violation_type: ['Violation type', 'Aina ya ukiukaji'], cm_violation_summary: ['Record a violation ({1}) against seller {0}. It stays on record.', 'Rekodi ukiukaji ({1}) dhidi ya muuzaji {0}. Utabaki kwenye rekodi.'],
  cm_filter_kind: ['Filter by report type', 'Chuja kwa aina ya ripoti'], cm_kind: ['Type', 'Aina'], cm_reason: ['Reason', 'Sababu'], cm_target: ['Target', 'Lengo'],
  cm_no_reports: ['No open reports.', 'Hakuna ripoti zilizo wazi.'], cm_resolve: ['Resolve', 'Tatua'], cm_dismiss: ['Dismiss', 'Tupilia mbali'],
  cm_report_summary: ['{0} {1}: mark as {2}.', '{0} {1}: weka kuwa {2}.'], cm_categories: ['Categories (live product counts)', 'Makundi (hesabu za bidhaa)'],
  cm_code: ['Code', 'Kodi'], cm_value: ['Value', 'Thamani'], cm_min_order: ['Min order', 'Oda ya chini'], cm_uses: ['Uses', 'Matumizi'], cm_expires: ['Expires', 'Inaisha'], cm_active: ['Active', 'Hai'],
  cm_deactivate: ['Deactivate', 'Zima'], cm_activate: ['Activate', 'Washa'], cm_no_coupons: ['No coupons yet.', 'Bado hakuna kodi.'],
  cm_coupon_summary: ['Set coupon {0} to {1}.', 'Weka kodi {0} kuwa {1}.'], cm_quote: ['Quote', 'Kadiria'], cm_quote_h: ['Quote a coupon (estimate only, nothing is redeemed)', 'Kadiria kodi (makadirio tu, hakuna kinachotumika)'],
  cm_coupon_code: ['Coupon code', 'Kodi ya punguzo'], cm_subtotal: ['Order subtotal (TSh)', 'Jumla ya oda (TSh)'], cm_quote_invalid: ['Not valid', 'Si halali'],
  cm_create_summary: ['Create coupon {0} ({1}, value {2}).', 'Tengeneza kodi {0} ({1}, thamani {2}).'], cm_provider: ['Provider', 'Mtoa huduma'], cm_driver: ['Driver', 'Dereva'],
  cm_order: ['Order', 'Oda'], cm_feature: ['Feature', 'Kipengele'], cm_switch: ['Switch', 'Swichi'], cm_effective: ['Effective', 'Kinachotumika'], cm_callables: ['Gated callables', 'Callables zilizofungwa'],
  cm_changed_by: ['Changed by', 'Kilibadilishwa na'], cm_unset: ['not set', 'haijawekwa'], cm_turn_off: ['Turn off', 'Zima'], cm_turn_on: ['Turn on', 'Washa'],
  cm_flag_summary: ['Set feature {0} to {1} for all users.', 'Weka kipengele {0} kuwa {1} kwa watumiaji wote.'], cm_switches: ['Switches', 'Swichi'],
  cm_fin_counts: ['Live counts', 'Hesabu za moja kwa moja'], cm_platform_stats: ['Platform statistics document', 'Hati ya takwimu za mfumo'],
  cm_plan: ['Plan', 'Mpango'], cm_details: ['Details', 'Maelezo'], cm_status_label: ['Status', 'Hali'],
  cc_title: ['Global Control Center', 'Kituo kikuu cha udhibiti'],
  cc_note: ['One place to see and control every SokoHai module. The server checks every change: Super Admin, MFA, reason, typed confirmation and an audit row.', 'Sehemu moja ya kuona na kudhibiti kila moduli ya SokoHai. Seva inakagua kila badiliko: Super Admin, MFA, sababu, uthibitisho ulioandikwa na rekodi ya ukaguzi.'],
  cc_summary: ['Modules {0} · with errors {1} · switched off {2}', 'Moduli {0} · zenye hitilafu {1} · zilizozimwa {2}'],
  cc_overlays: ['Global overlays', 'Hali za kimataifa'],
  cc_maintenance: ['Maintenance mode', 'Hali ya matengenezo'],
  cc_lockdown: ['Emergency lockdown', 'Kufunga mfumo kwa dharura'],
  cc_active: ['ACTIVE', 'IMEWASHWA'],
  cc_inactive: ['off', 'imezimwa'],
  cc_turn_on: ['Turn on', 'Washa'],
  cc_turn_off: ['Turn off', 'Zima'],
  cc_modules: ['Modules', 'Moduli'],
  cc_kind: ['Type', 'Aina'],
  cc_state: ['State', 'Hali'],
  cc_health: ['Health', 'Afya'],
  cc_dependency: ['Actions and dependency', 'Vitendo na utegemezi'],
  cc_action_disable: ['Disable', 'Zima kabisa'],
  cc_action_suspend: ['Suspend', 'Simamisha kwa muda'],
  cc_action_enable: ['Enable', 'Washa'],
  cc_action_resume: ['Resume (restore previous)', 'Rejesha (hali ya awali)'],
  cc_typed_label: ['Type {0} to confirm', 'Andika {0} kuthibitisha'],
  cc_message_label: ['Message shown to users (optional)', 'Ujumbe kwa watumiaji (si lazima)'],
  cc_recent: ['Recent control actions', 'Vitendo vya hivi karibuni'],
  cc_recovery: ['Recovery', 'Urejeshaji'],
  cc_recovery_note: ['Resume restores the exact switches saved before a suspension. Releasing an overlay clears the refusal; no data or audit is removed.', 'Resume inarejesha swichi halisi zilizohifadhiwa kabla ya kusimamishwa. Kuachia hali ya kimataifa huondoa kizuizi; hakuna data wala rekodi inayofutwa.'],
  cc_no_switch: ['No platform-wide switch for this module.', 'Moduli hii haina swichi ya mfumo mzima.'],
  cc_refresh: ['Refresh', 'Onyesha upya'],
  cc_kind_switch: ['switch', 'swichi'], cc_kind_overlay: ['overlay', 'hali ya kimataifa'], cc_kind_per_record: ['per record', 'kwa kila rekodi'],
  cc_kind_config: ['config', 'mipangilio'], cc_kind_read_only: ['read-only', 'kusoma tu'],
  cc_summary_on: ['Apply "{0}" to {1}? Users and staff are affected as shown in the dependency column.', 'Tekeleza "{0}" kwa {1}? Watumiaji na wafanyakazi wataathirika kama inavyoonyeshwa.'],
  cc_reason: ['Reason', 'Sababu'], cc_can_restore: ['Can restore', 'Inaweza kurejeshwa'],
};
function fmt(key, args, lang) {
  const pair = I18N[key] || [key, key];
  let s = pair[lang === 'en' ? 0 : 1];
  return s.replace(/\{(\d)\}/g, (_, i) => (args[Number(i)] != null ? String(args[Number(i)]) : ''));
}

export function renderConsoleModule(key, portalCtx) {
  const mod = MODULES[key];
  if (!mod) return;
  const ctx = Object.assign({}, portalCtx, { tr: (k, ...a) => fmt(k, a, portalCtx.lang) });
  const main = ctx.main;
  main.innerHTML = '<h1 class="ap-h1"></h1><p class="ap-muted cm-note"></p><div class="cm-body" aria-live="polite"></div>';
  main.querySelector('h1').textContent = ctx.label;
  if (mod.note) main.querySelector('.cm-note').textContent = mod.note;
  else main.querySelector('.cm-note').remove();
  mod.start(ctx, main.querySelector('.cm-body'));
}


/* ---------- shared helpers ---------- */
function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild || t.content; }
function status(body, kind, text) {
  body.innerHTML = '';
  const p = document.createElement('p');
  p.className = kind === 'error' ? 'ap-msg cm-error' : (kind === 'loading' ? 'ap-muted cm-loading' : 'ap-empty');
  p.textContent = text;
  body.appendChild(p);
}
function errText(e, ctx) {
  const msg = (e && e.message) || '';
  if (/permission|Huna ruhusa|denied/i.test(msg)) return ctx.tr('cm_err_permission') + (msg ? ' — ' + msg : '');
  if (e && e.code === 'failed-precondition') return ctx.tr('cm_err_precondition') + (msg ? ' — ' + msg : '');
  return ctx.tr('cm_err_generic') + (msg ? ' — ' + msg : '');
}
// Calls a callable and renders loading -> error | result. `render(data)` builds the success view.
async function load(ctx, body, name, data, render) {
  status(body, 'loading', ctx.tr('cm_loading'));
  let res;
  try { res = await ctx.call(name, data || {}); }
  catch (e) { status(body, 'error', errText(e, ctx)); return null; }
  render(res || {});
  return res;
}
function table(headers, rows, emptyText) {
  if (!rows.length) return '<p class="ap-empty">' + esc(emptyText) + '</p>';
  return '<div class="cm-table-wrap"><table class="cm-table"><thead><tr>' + headers.map(h => '<th scope="col">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
}
function kv(obj) {
  return '<dl class="cm-kv">' + Object.keys(obj || {}).map(k => '<div><dt>' + esc(k) + '</dt><dd>' + esc(typeof obj[k] === 'object' ? JSON.stringify(obj[k]) : obj[k]) + '</dd></div>').join('') + '</dl>';
}
// Two-step confirmation for a sensitive action: summary + mandatory reason + explicit confirm button.
function confirmPanel(ctx, host, summary, minReason, onConfirm) {
  const box = el('<div class="cm-confirm" role="dialog" aria-modal="false"><p class="cm-confirm-text"></p><label></label><textarea rows="2" maxlength="500"></textarea><div class="cm-actions"><button type="button" class="ap-btn ap-btn--danger cm-go"></button><button type="button" class="ap-btn ap-btn--ghost cm-cancel"></button></div><p class="ap-msg" role="status"></p></div>');
  box.querySelector('.cm-confirm-text').textContent = summary;
  box.querySelector('label').textContent = ctx.tr('cm_reason_label', minReason);
  box.querySelector('.cm-go').textContent = ctx.tr('cm_confirm');
  box.querySelector('.cm-cancel').textContent = ctx.tr('cm_cancel');
  host.appendChild(box);
  box.querySelector('.cm-cancel').addEventListener('click', () => box.remove());
  box.querySelector('.cm-go').addEventListener('click', async () => {
    const reason = box.querySelector('textarea').value.trim();
    const msg = box.querySelector('.ap-msg');
    if (reason.length < minReason) { msg.textContent = ctx.tr('cm_reason_short', minReason); return; }
    const go = box.querySelector('.cm-go'); go.disabled = true; msg.textContent = ctx.tr('cm_working');
    try { await onConfirm(reason); box.remove(); }
    catch (e) { msg.textContent = errText(e, ctx); go.disabled = false; }
  });
  box.querySelector('textarea').focus();
  return box;
}


// Typed confirmation: the user must type the exact expected text (module id or 'MAINTENANCE ON'); the server checks it again.
function typedConfirmPanel(ctx, host, summary, expected, minReason, withMessage, onConfirm) {
  const msgField = withMessage ? '<label class="cc-msg-label"></label><input type="text" maxlength="200" class="cc-msg">' : '';
  const box = el('<div class="cm-confirm" role="dialog" aria-modal="false"><p class="cm-confirm-text"></p><label class="cc-typed-label"></label><input type="text" class="cc-typed" autocomplete="off">' + msgField + '<label class="cc-reason-label"></label><textarea rows="2" maxlength="500"></textarea><div class="cm-actions"><button type="button" class="ap-btn ap-btn--danger cm-go"></button><button type="button" class="ap-btn ap-btn--ghost cm-cancel"></button></div><p class="ap-msg" aria-live="polite"></p></div>');
  box.querySelector('.cm-confirm-text').textContent = summary;
  box.querySelector('.cc-typed-label').textContent = ctx.tr('cc_typed_label', expected);
  box.querySelector('.cc-reason-label').textContent = ctx.tr('cm_reason_label', minReason);
  if (withMessage) box.querySelector('.cc-msg-label').textContent = ctx.tr('cc_message_label');
  box.querySelector('.cm-go').textContent = ctx.tr('cm_confirm');
  box.querySelector('.cm-cancel').textContent = ctx.tr('cm_cancel');
  host.appendChild(box);
  box.querySelector('.cm-cancel').addEventListener('click', () => box.remove());
  box.querySelector('.cm-go').addEventListener('click', async () => {
    const typed = box.querySelector('.cc-typed').value.trim();
    const reason = box.querySelector('textarea').value.trim();
    const msg = box.querySelector('.ap-msg');
    if (typed !== expected) { msg.textContent = ctx.tr('cc_typed_label', expected); return; }
    if (reason.length < minReason) { msg.textContent = ctx.tr('cm_reason_short', minReason); return; }
    const go = box.querySelector('.cm-go'); go.disabled = true; msg.textContent = ctx.tr('cm_working');
    try { await onConfirm(reason, withMessage ? box.querySelector('.cc-msg').value.trim() : ''); box.remove(); }
    catch (e) { msg.textContent = errText(e, ctx); go.disabled = false; }
  });
  box.querySelector('.cc-typed').focus();
  return box;
}

/* ---------- modules ---------- */
const MODULES = {};

MODULES.staff = {
  note: 'Super Admin only. Lists accounts with an admin role from Firebase Auth custom claims (server-side), with audit history.',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><input type="search" class="cm-q" placeholder="' + esc(ctx.tr('cm_search_placeholder')) + '" aria-label="' + esc(ctx.tr('cm_search')) + '"><select class="cm-role" aria-label="' + esc(ctx.tr('cm_filter_role')) + '"><option value="">' + esc(ctx.tr('cm_all')) + '</option>' + ROLE_OPTIONS.map(r => '<option>' + esc(r) + '</option>').join('') + '</select><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div><div class="cm-detail"></div>';
    body.querySelector('.cm-refresh').textContent = ctx.tr('cm_refresh');
    let all = [];
    const list = body.querySelector('.cm-list');
    const draw = () => {
      const q = body.querySelector('.cm-q').value.trim().toLowerCase(), role = body.querySelector('.cm-role').value;
      const rows = all.filter(s => (!role || s.role === role) && (!q || String(s.email || '').toLowerCase().includes(q)));
      list.innerHTML = table([ctx.tr('cm_email'), ctx.tr('cm_role'), ctx.tr('cm_disabled'), ctx.tr('cm_last_sign_in'), ''],
        rows.map((s, i) => [esc(s.email || s.uid), esc(s.role), esc(s.disabled ? 'yes' : 'no'), esc(s.lastSignIn || '—'), '<button type="button" class="ap-btn ap-btn--ghost ap-btn--sm" data-i="' + i + '">' + esc(ctx.tr('cm_open')) + '</button>']),
        ctx.tr('cm_empty'));
      list.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => openStaff(rows[Number(b.dataset.i)])));
    };
    const loadAll = async () => {
      const res = await load(ctx, list, 'adminStaffList', {}, r => { all = r.staff || []; });
      if (res) { draw(); if (res.truncated) list.insertAdjacentHTML('afterbegin', '<p class="ap-muted">' + esc(ctx.tr('cm_truncated')) + '</p>'); }
    };
    body.querySelector('.cm-q').addEventListener('input', () => { if (all.length) draw(); });
    body.querySelector('.cm-role').addEventListener('change', () => { if (all.length) draw(); });
    body.querySelector('.cm-refresh').addEventListener('click', loadAll);
    const detail = body.querySelector('.cm-detail');
    const openStaff = async (s) => {
      detail.innerHTML = '<h2 class="ap-h2"></h2><div class="cm-d"></div>';
      detail.querySelector('h2').textContent = s.email || s.uid;
      const d = detail.querySelector('.cm-d');
      await load(ctx, d, 'adminStaffActivity', { uid: s.uid, limit: 50 }, r => {
        d.innerHTML = kv({ uid: s.uid, role: s.role, disabled: s.disabled }) + '<h3 class="ap-h3"></h3>' + table([ctx.tr('cm_when'), ctx.tr('cm_action'), ctx.tr('cm_result')],
          (r.rows || []).map(x => [esc(x.createdAt || ''), esc(x.action || ''), esc(x.result || '')]), ctx.tr('cm_empty'));
        d.querySelector('h3').textContent = ctx.tr('cm_activity');
        if (ctx.hasPerm('*')) {
          const f = el('<form class="cm-form"><label></label><select></select><button type="submit" class="ap-btn ap-btn--danger"></button></form>');
          f.querySelector('label').textContent = ctx.tr('cm_change_role');
          f.querySelector('select').innerHTML = ROLE_OPTIONS.map(x => '<option>' + esc(x) + '</option>').join('');
          f.querySelector('select').value = s.role;
          f.querySelector('button').textContent = ctx.tr('cm_review');
          f.addEventListener('submit', (ev) => {
            ev.preventDefault();
            const role = f.querySelector('select').value;
            if (role === s.role) return;
            confirmPanel(ctx, d, ctx.tr('cm_role_summary', s.email || s.uid, s.role, role), 5, async (reason) => {
              await ctx.call('adminSetRole', { uid: s.uid, role, reason });
              s.role = role; draw();
              status(d, 'ok', ctx.tr('cm_done'));
            });
          });
          d.appendChild(f);
        }
      });
    };
    loadAll();
  }
};

MODULES.cusers = {
  note: 'Search real Firebase Auth/user records. Account status changes require security.manage, MFA and a reason.',
  start(ctx, body) {
    body.innerHTML = '<form class="cm-toolbar cm-search"><input type="search" name="q" minlength="3" required placeholder="' + esc(ctx.tr('cm_user_placeholder')) + '" aria-label="' + esc(ctx.tr('cm_search')) + '"><button type="submit" class="ap-btn"></button></form><div class="cm-list"></div><div class="cm-detail"></div>';
    body.querySelector('button').textContent = ctx.tr('cm_search');
    const list = body.querySelector('.cm-list'), detail = body.querySelector('.cm-detail');
    list.innerHTML = '<p class="ap-empty">' + esc(ctx.tr('cm_user_start')) + '</p>';
    body.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const q = body.querySelector('input[name="q"]').value.trim();
      detail.innerHTML = '';
      load(ctx, list, 'adminUserSearch', { q, limit: 30 }, r => {
        const users = r.users || [];
        list.innerHTML = table([ctx.tr('cm_email'), ctx.tr('cm_name'), ctx.tr('cm_created'), ''],
          users.map((u, i) => [esc(u.email || u.id), esc(u.displayName || u.name || '—'), esc(u.createdAt || '—'), '<button type="button" class="ap-btn ap-btn--ghost ap-btn--sm" data-i="' + i + '">' + esc(ctx.tr('cm_open')) + '</button>']),
          ctx.tr('cm_empty'));
        list.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => openUser(users[Number(b.dataset.i)].id)));
      });
    });
    const openUser = (uid) => {
      detail.innerHTML = '<h2 class="ap-h2"></h2><div class="cm-d"></div>';
      const d = detail.querySelector('.cm-d');
      load(ctx, d, 'adminUserProfile', { uid }, r => {
        const p = r.profile || {};
        detail.querySelector('h2').textContent = p.email || uid;
        d.innerHTML = kv(Object.assign({ uid }, p)) + kv(r.counts || {}) + '<h3 class="ap-h3"></h3>' + table([ctx.tr('cm_when'), ctx.tr('cm_action'), ctx.tr('cm_result')],
          (r.history || []).map(x => [esc(x.createdAt || ''), esc(x.action || ''), esc(x.result || '')]), ctx.tr('cm_no_history'));
        d.querySelector('h3').textContent = ctx.tr('cm_history');
        if (ctx.hasPerm('security.manage')) {
          const next = p.accountStatus === 'suspended' || p.isSuspended ? 'active' : 'suspended';
          const btn = el('<button type="button" class="ap-btn ap-btn--danger"></button>');
          btn.textContent = ctx.tr(next === 'suspended' ? 'cm_suspend' : 'cm_reactivate');
          btn.addEventListener('click', () => confirmPanel(ctx, d, ctx.tr('cm_status_summary', p.email || uid, next), 10, async (reason) => {
            await ctx.call('adminSetAccountStatus', { uid, status: next, reason });
            status(d, 'ok', ctx.tr('cm_done'));
          }));
          d.appendChild(btn);
        }
      });
    };
  }
};

MODULES.csellers = {
  note: 'Seller profile from real products, orders and violations. Violations require moderation.manage and a reason.',
  start(ctx, body) {
    body.innerHTML = '<form class="cm-toolbar cm-search"><input type="text" name="uid" required placeholder="' + esc(ctx.tr('cm_seller_placeholder')) + '" aria-label="' + esc(ctx.tr('cm_seller_uid')) + '"><button type="submit" class="ap-btn"></button></form><div class="cm-detail"></div>';
    body.querySelector('button').textContent = ctx.tr('cm_open');
    const d = body.querySelector('.cm-detail');
    body.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const uid = body.querySelector('input[name="uid"]').value.trim();
      show(uid);
    });
    const show = (uid) => load(ctx, d, 'adminSellerProfile', { uid }, r => {
      const c = r.counts || {};
      d.innerHTML = kv(Object.assign({ uid }, r.business || {})) + kv(c) + '<h3 class="ap-h3"></h3>' + table([ctx.tr('cm_when'), ctx.tr('cm_type'), ctx.tr('cm_note')],
        (r.violations || []).map(v => [esc(v.createdAt || ''), esc(v.type || ''), esc(v.note || '')]), ctx.tr('cm_no_violations')) +
        '<div class="cm-listings"></div>' + (ctx.hasPerm('moderation.manage') ? '<h3 class="ap-h3"></h3><form class="cm-form"><label></label><select name="type"></select><button type="submit" class="ap-btn ap-btn--danger"></button></form>' : '');
      d.querySelector('h3').textContent = ctx.tr('cm_violations');
      const lb = el('<button type="button" class="ap-btn ap-btn--ghost"></button>'); lb.textContent = ctx.tr('cm_show_listings');
      lb.addEventListener('click', () => load(ctx, d.querySelector('.cm-listings'), 'adminSellerListings', { uid }, lr => {
        d.querySelector('.cm-listings').innerHTML = '<h3 class="ap-h3"></h3>' + table([ctx.tr('cm_title'), ctx.tr('cm_price'), ctx.tr('cm_status')],
          (lr.listings || []).map(x => [esc(x.title || x.id), esc(x.price == null ? '—' : x.price), esc(x.status || '—')]), ctx.tr('cm_empty'));
        d.querySelector('.cm-listings h3').textContent = ctx.tr('cm_listings');
      }));
      d.insertBefore(lb, d.querySelector('.cm-listings'));
      const f = d.querySelector('form.cm-form');
      if (f) {
        f.querySelector('label').textContent = ctx.tr('cm_violation_type');
        f.querySelector('select').innerHTML = VIOLATION_TYPES.map(t => '<option>' + esc(t) + '</option>').join('');
        f.querySelector('button').textContent = ctx.tr('cm_review');
        f.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const type = f.querySelector('select').value;
          confirmPanel(ctx, d, ctx.tr('cm_violation_summary', uid, type), 10, async (reason) => {
            await ctx.call('adminSellerViolationAdd', { uid, type, reason });
            show(uid);
          });
        });
      }
    });
  }
};

MODULES.cmod = {
  note: 'Listing, chat, story and live reports still open. Resolve or dismiss requires moderation.manage and a reason.',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><select class="cm-kind" aria-label="' + esc(ctx.tr('cm_filter_kind')) + '"><option value="">' + esc(ctx.tr('cm_all')) + '</option>' + REPORT_KIND_OPTIONS.map(k => '<option>' + esc(k) + '</option>').join('') + '</select><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div><div class="cm-counts"></div>';
    body.querySelector('.cm-refresh').textContent = ctx.tr('cm_refresh');
    const list = body.querySelector('.cm-list');
    const run = () => {
      const kind = body.querySelector('.cm-kind').value;
      load(ctx, list, 'adminReportsQueue', kind ? { kind, limit: 50 } : { limit: 50 }, r => {
        const reports = r.reports || [];
        list.innerHTML = table([ctx.tr('cm_kind'), ctx.tr('cm_reason'), ctx.tr('cm_target'), ctx.tr('cm_created'), ''],
          reports.map((x, i) => [esc(x.kind), esc(x.reason || x.category || '—'), esc(x.productId || x.targetId || '—'), esc(x.createdAt || '—'),
            ctx.hasPerm('moderation.manage') ? '<button type="button" class="ap-btn ap-btn--ghost ap-btn--sm" data-i="' + i + '">' + esc(ctx.tr('cm_review')) + '</button>' : ''
          ]), ctx.tr('cm_no_reports'));
        list.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => {
          const rep = reports[Number(b.dataset.i)];
          const box = el('<div class="cm-decide"><div class="cm-actions"><button type="button" class="ap-btn cm-res"></button><button type="button" class="ap-btn ap-btn--ghost cm-dis"></button></div></div>');
          box.querySelector('.cm-res').textContent = ctx.tr('cm_resolve');
          box.querySelector('.cm-dis').textContent = ctx.tr('cm_dismiss');
          b.parentElement.appendChild(box);
          const decide = (decision) => confirmPanel(ctx, b.closest('td') || list, ctx.tr('cm_report_summary', rep.kind, rep.id, decision), 10, async (reason) => {
            await ctx.call('adminReportResolve', { kind: rep.kind, id: rep.id, decision, reason });
            run();
          });
          box.querySelector('.cm-res').addEventListener('click', () => decide('resolved'));
          box.querySelector('.cm-dis').addEventListener('click', () => decide('dismissed'));
        }));
      });
    };
    body.querySelector('.cm-kind').addEventListener('change', run);
    body.querySelector('.cm-refresh').addEventListener('click', run);
    run();
    load(ctx, body.querySelector('.cm-counts'), 'adminCategoriesCount', {}, r => {
      body.querySelector('.cm-counts').innerHTML = '<h2 class="ap-h2"></h2>' + kv(r.counts || {});
      body.querySelector('.cm-counts h2').textContent = ctx.tr('cm_categories');
    });
  }
};

MODULES.ccoupons = {
  note: 'Coupons are the only promotion mechanism. Redemption at checkout (Wallet and PesaPal) is server-computed; quotes are estimates.',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div><h2 class="ap-h2"></h2><form class="cm-form cm-quote"><input name="code" required maxlength="20" aria-label="code"><input name="subtotalTSh" type="number" min="1" required aria-label="subtotal"><button type="submit" class="ap-btn ap-btn--ghost"></button></form><div class="cm-quote-out"></div>' +
      (ctx.hasPerm('finance.manage') ? '<h2 class="ap-h2"></h2><form class="cm-form cm-create"><input name="code" required maxlength="20"><select name="type"><option>percent</option><option>fixed</option></select><input name="value" type="number" min="1" required><input name="minOrderTSh" type="number" min="0" value="0"><input name="maxUses" type="number" min="1"><input name="expiresAt" type="datetime-local" required><textarea name="reason" rows="2" maxlength="500" required></textarea><button type="submit" class="ap-btn"></button></form>' : '');
    const T = ctx.tr;
    body.querySelector('.cm-refresh').textContent = T('cm_refresh');
    body.querySelector('.cm-quote button').textContent = T('cm_quote');
    body.querySelector('.cm-quote input[name="code"]').placeholder = T('cm_coupon_code');
    body.querySelector('.cm-quote input[name="subtotalTSh"]').placeholder = T('cm_subtotal');
    body.querySelectorAll('h2')[0].textContent = T('cm_quote_h');
    const list = body.querySelector('.cm-list');
    let syncCoupons = null;
    const run = () => load(ctx, list, 'adminCouponList', { limit: 100 }, r => {
      const rows = r.coupons || [];
      if (syncCoupons) syncCoupons(rows);
      list.innerHTML = table([T('cm_code'), T('cm_type'), T('cm_value'), T('cm_min_order'), T('cm_uses'), T('cm_expires'), T('cm_active'), T('cm_split_col'), ''],
        rows.map((c, i) => [esc(c.code), esc(c.type), esc(c.value), esc(c.minOrderTSh || 0), esc((c.usedCount || 0) + ' / ' + (c.maxUses == null ? '∞' : c.maxUses)), esc(c.expiresAt || '—'), esc(c.active ? 'yes' : 'no'), esc(c.platformSharePct == null ? T('cm_split_unset') : c.platformSharePct + '% / ' + c.sellerSharePct + '%'),
          ctx.hasPerm('finance.manage') ? '<button type="button" class="ap-btn ap-btn--ghost ap-btn--sm" data-i="' + i + '">' + esc(c.active ? T('cm_deactivate') : T('cm_activate')) + '</button>' : ''
        ]), T('cm_no_coupons'));
      list.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => {
        const c = rows[Number(b.dataset.i)], next = !c.active;
        confirmPanel(ctx, list, T('cm_coupon_summary', c.code, next ? 'active' : 'inactive'), 10, async (reason) => {
          await ctx.call('adminCouponSetActive', { code: c.code, active: next, reason });
          run();
        });
      }));
    });
    body.querySelector('.cm-refresh').addEventListener('click', run);
    body.querySelector('.cm-quote').addEventListener('submit', async (e) => {
      e.preventDefault();
      const out = body.querySelector('.cm-quote-out');
      const f = e.currentTarget;
      await load(ctx, out, 'couponPreview', { code: f.code.value.trim(), subtotalTSh: Number(f.subtotalTSh.value) }, r => {
        out.innerHTML = r.valid ? kv({ discountTSh: r.discountTSh, payableTSh: r.payableTSh, note: r.note }) : '<p class="ap-empty"></p>';
        if (!r.valid) out.querySelector('p').textContent = T('cm_quote_invalid') + ' (' + (r.reason || '') + ')';
      });
    });
    const create = body.querySelector('.cm-create');
    if (create) {
      create.querySelector('button').textContent = T('cm_review');
      create.addEventListener('submit', (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const expiresAt = new Date(f.expiresAt.value).toISOString();
        const data = { code: f.code.value.trim(), type: f.type.value, value: Number(f.value.value), minOrderTSh: Number(f.minOrderTSh.value || 0), expiresAt, reason: f.reason.value.trim() };
        if (f.maxUses.value) data.maxUses = Number(f.maxUses.value);
        confirmPanel(ctx, create, T('cm_create_summary', data.code, data.type, data.value), 10, async () => {
          await ctx.call('adminCouponCreate', data);
          f.reset(); run();
        });
      });
    }
    // Cost sharing: Super Admin only (server enforces it too). Redemption refuses a campaign with no split.
    if (ctx.hasPerm('*')) {
      const sf = el('<form class="cm-form cm-split"><h2 class="ap-h2"></h2><p class="ap-small"></p><select name="code" required></select><input name="platformSharePct" type="number" min="0" max="100" step="1" required><output name="seller"></output><button type="submit" class="ap-btn ap-btn--sm"></button></form>');
      sf.querySelector('h2').textContent = T('cm_split_h');
      sf.querySelector('.ap-small').textContent = T('cm_split_locked');
      sf.querySelector('input[name="platformSharePct"]').placeholder = T('cm_split_platform');
      sf.querySelector('button').textContent = T('cm_split_set');
      const syncSel = (rows) => { sf.querySelector('select[name="code"]').innerHTML = rows.map(c => '<option value="' + esc(c.code) + '">' + esc(c.code) + '</option>').join(''); };
      const sellerOut = () => { const p = sf.platformSharePct.value; sf.seller.value = p === '' ? '' : String(100 - Number(p)); };
      sf.platformSharePct.addEventListener('input', sellerOut);
      sf.addEventListener('submit', (e) => {
        e.preventDefault();
        const code = sf.code.value, p = Number(sf.platformSharePct.value), q = 100 - p;
        if (!Number.isInteger(p) || p < 0 || p > 100) return;
        confirmPanel(ctx, sf, T('cm_split_summary', code, p, q), 10, async (reason) => {
          await ctx.call('adminCouponSetSplit', { code, platformSharePct: p, sellerSharePct: q, confirm: code, reason });
          run();
        });
      });
      body.appendChild(sf);
      syncCoupons = syncSel;
    }
    run();
  }
};

MODULES.cplans = {
  note: 'Prices come from system/pricing (live). Changes are audited, need MFA and a reason, and apply to new purchases.',
  start(ctx, body) {
    const T = ctx.tr, canEdit = ctx.hasPerm('finance.manage');
    body.innerHTML = '<div class="cm-toolbar"><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div>' +
      (canEdit ? '<h2 class="ap-h2"></h2><form class="cm-form cm-plan"><input name="name" required maxlength="40" pattern="[A-Za-z][A-Za-z ]{1,38}[A-Za-z]"><input name="price" type="number" min="100" max="10000000" step="1" required><select name="period"><option value="month">month</option><option value="year">year</option></select><label><input type="checkbox" name="active" checked> <span></span></label><input name="reason" required maxlength="500"><button type="submit"></button></form>' +
        '<h2 class="ap-h2"></h2><form class="cm-form cm-boost"><input name="productsMin" type="number" min="500" max="100000" step="1" required><input name="servicesMin" type="number" min="500" max="100000" step="1" required><input name="reason" required maxlength="500"><button type="submit"></button></form>'
        : '<p class="ap-small"></p>');
    body.querySelector('.cm-refresh').textContent = T('cm_refresh');
    if (!canEdit) body.querySelector('.ap-small').textContent = T('cm_plans_readonly');
    const list = body.querySelector('.cm-list');
    let rows = [];
    const run = () => load(ctx, list, 'adminPricingGet', {}, r => {
      rows = Object.values(r.plans || {});
      list.innerHTML = kv({ updatedAt: r.updatedAt || '—', boostSource: (r.boost || {}).source || '—' }) +
        '<h2 class="ap-h2"></h2>' + table([T('cm_plan'), T('cm_plan_price'), T('cm_plan_period'), T('cm_plan_active'), T('cm_plan_source'), ''],
          rows.map((p, i) => [esc(p.name), esc(p.price), esc(p.period), esc(p.active ? 'yes' : 'no'), esc(p.source),
            canEdit ? '<button type="button" class="ap-btn ap-btn--ghost ap-btn--sm" data-i="' + i + '">' + esc(p.active ? T('cm_deactivate') : T('cm_activate')) + '</button>' : '']), T('cm_empty'));
      list.querySelector('h2').textContent = T('cm_plan_h');
      if (canEdit) list.querySelectorAll('button[data-i]').forEach(btn => btn.addEventListener('click', () => {
        const p = rows[Number(btn.dataset.i)], next = !p.active;
        confirmPanel(ctx, list, T('cm_plan_toggle', p.name, next ? 'true' : 'false'), 10, async (reason) => {
          await ctx.call('adminPlanSetActive', { name: p.name, active: next, reason });
          run();
        });
      }));
      if (canEdit) {
        const bf = body.querySelector('.cm-boost');
        bf.productsMin.value = (r.boost || {}).productsMin || ''; bf.servicesMin.value = (r.boost || {}).servicesMin || '';
      }
    });
    if (canEdit) {
      body.querySelector('.cm-plan').previousElementSibling.textContent = T('cm_plan_form');
      body.querySelector('.cm-boost').previousElementSibling.textContent = T('cm_boost_h');
      const pf = body.querySelector('.cm-plan');
      pf.querySelector('input[name="name"]').placeholder = T('cm_plan_name');
      pf.querySelector('input[name="price"]').placeholder = T('cm_plan_price');
      pf.querySelector('input[name="reason"]').placeholder = T('cm_reason_label', 10);
      pf.querySelector('label span').textContent = T('cm_plan_active');
      pf.querySelector('button').textContent = T('cm_plan_save');
      pf.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = pf.querySelector('[name="name"]').value.trim().toUpperCase().replace(/\s+/g, ' '), price = Number(pf.price.value), period = pf.period.value, active = pf.active.checked;
        confirmPanel(ctx, pf, T('cm_plan_summary', name, price, period, active ? 'true' : 'false'), 10, async (reason) => {
          await ctx.call('adminPlanUpsert', { name, price, period, active, reason });
          pf.reset(); pf.active.checked = true; run();
        });
      });
      const bf = body.querySelector('.cm-boost');
      bf.productsMin.placeholder = T('cm_boost_products'); bf.servicesMin.placeholder = T('cm_boost_services');
      bf.querySelector('input[name="reason"]').placeholder = T('cm_reason_label', 10);
      bf.querySelector('button').textContent = T('cm_boost_save');
      bf.addEventListener('submit', (e) => {
        e.preventDefault();
        const productsMin = Number(bf.productsMin.value), servicesMin = Number(bf.servicesMin.value);
        confirmPanel(ctx, bf, T('cm_boost_summary', productsMin, servicesMin), 10, async (reason) => {
          await ctx.call('adminBoostConfigSet', { productsMin, servicesMin, reason });
          run();
        });
      });
    }
    body.querySelector('.cm-refresh').addEventListener('click', run);
    run();
  }
};

MODULES.cdelivery = {
  note: 'Live delivery (ride_requests): counts, lists, and per-ride detail. Admin hold and prefer-driver are audited and need a reason.',
  start(ctx, body) {
    const T = ctx.tr, canAct = ctx.hasPerm('marketplace.manage');
    body.innerHTML = '<div class="cm-toolbar"><select class="cm-status" aria-label="' + esc(T('cm_status')) + '">' + RIDE_STATUS_OPTIONS.map(s => '<option>' + esc(s) + '</option>').join('') + '</select><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-counts"></div><div class="cm-list"></div><h2 class="ap-h2"></h2><div class="cm-detail"></div>';
    body.querySelector('.cm-refresh').textContent = T('cm_refresh');
    body.querySelector('h2').textContent = T('cm_ride_detail');
    const counts = body.querySelector('.cm-counts'), list = body.querySelector('.cm-list'), detail = body.querySelector('.cm-detail');
    detail.innerHTML = '<p class="ap-empty"></p>'; detail.querySelector('p').textContent = T('cm_ride_pick');
    const runCounts = () => load(ctx, counts, 'adminDeliveryOverview', {}, r => { counts.innerHTML = kv(r.counts || {}); });
    const showRide = (id) => load(ctx, detail, 'adminDeliveryDetail', { rideId: id }, r => {
      const ride = r.ride || {};
      const holdOn = !!(ride.adminHold && ride.adminHold.active);
      detail.innerHTML = kv(Object.assign({}, ride, { adminHold: holdOn ? 'on' : 'off' })) +
        (canAct ? '<div class="cm-actions"><button type="button" class="ap-btn ap-btn--sm cm-hold"></button></div>' +
          '<form class="cm-form cm-prefer"><input name="driverId" required maxlength="128"><input name="reason" required maxlength="500"><button type="submit"></button></form>' : '');
      if (!canAct) return;
      const hb = detail.querySelector('.cm-hold');
      hb.textContent = holdOn ? T('cm_hold_off') : T('cm_hold_on');
      hb.addEventListener('click', () => confirmPanel(ctx, detail, T('cm_hold_summary', holdOn ? T('cm_hold_off') : T('cm_hold_on'), id), 10, async (reason) => {
        await ctx.call('adminDeliveryHold', { rideId: id, hold: !holdOn, reason });
        showRide(id);
      }));
      const pf = detail.querySelector('.cm-prefer');
      pf.driverId.placeholder = T('cm_driver_uid'); pf.reason.placeholder = T('cm_reason_label', 10); pf.querySelector('button').textContent = T('cm_prefer');
      pf.addEventListener('submit', (e) => {
        e.preventDefault();
        const driverId = pf.driverId.value.trim();
        confirmPanel(ctx, pf, T('cm_prefer_summary', driverId, id), 10, async (reason) => {
          await ctx.call('adminDeliveryPreferDriver', { rideId: id, driverId, reason });
          showRide(id);
        });
      });
    });
    const runList = () => load(ctx, list, 'adminDeliveryList', { status: body.querySelector('.cm-status').value, limit: 50 }, r => {
      list.innerHTML = table([ctx.tr('cm_order'), ctx.tr('cm_status'), ctx.tr('cm_provider'), ctx.tr('cm_driver'), ctx.tr('cm_created'), ctx.tr('cm_reason'), ''],
        (r.rides || []).map((x, i) => [esc(x.orderId || x.id), esc(x.status), esc(x.providerId || '—'), esc(x.driverId || '—'), esc(x.createdAt || '—'), esc(x.failureReason || '—'),
          '<button type="button" class="ap-btn ap-btn--ghost ap-btn--sm" data-i="' + i + '">' + esc(T('cm_ride_detail')) + '</button>']), ctx.tr('cm_empty'));
      list.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => showRide((r.rides || [])[Number(b.dataset.i)].id)));
    });
    body.querySelector('.cm-status').addEventListener('change', runList);
    body.querySelector('.cm-refresh').addEventListener('click', () => { runCounts(); runList(); });
    runCounts(); runList();
  }
};

MODULES.cflags = {
  note: 'Super Admin only. Switches are stored in system/launch and enforced by the server gate (functions/launch-gates.js). Changes take effect within about 30 seconds.',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div>';
    body.querySelector('.cm-refresh').textContent = ctx.tr('cm_refresh');
    const list = body.querySelector('.cm-list');
    const run = () => load(ctx, list, 'adminFeatureFlagsGet', {}, r => {
      const feats = r.features || {}, names = Object.keys(feats);
      list.innerHTML = table([ctx.tr('cm_feature'), ctx.tr('cm_switch'), ctx.tr('cm_effective'), ctx.tr('cm_callables'), ctx.tr('cm_changed_by'), ''],
        names.map((f, i) => [esc(f), esc(feats[f].value === null ? ctx.tr('cm_unset') : (feats[f].value ? 'on' : 'off')), esc(feats[f].effective ? 'on' : 'off'), esc(feats[f].callables), esc(feats[f].lastChangedBy || '—'),
          '<button type="button" class="ap-btn ap-btn--ghost ap-btn--sm" data-i="' + i + '">' + esc(feats[f].effective ? ctx.tr('cm_turn_off') : ctx.tr('cm_turn_on')) + '</button>']), ctx.tr('cm_empty'));
      if (r.note) { const np = document.createElement('p'); np.className = 'ap-muted'; np.textContent = r.note; list.appendChild(np); }
      list.querySelectorAll('button[data-i]').forEach(b => b.addEventListener('click', () => {
        const f = names[Number(b.dataset.i)], next = !feats[f].effective;
        confirmPanel(ctx, list, ctx.tr('cm_flag_summary', f, next ? 'on' : 'off'), 10, async (reason) => {
          await ctx.call('adminFeatureFlagSet', { feature: f, enabled: next, reason });
          run();
        });
      }));
    });
    body.querySelector('.cm-refresh').addEventListener('click', run);
    run();
  }
};

MODULES.chealth = {
  note: 'Super Admin only. Live counts from Firestore and the current feature switches.',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div>';
    body.querySelector('.cm-refresh').textContent = ctx.tr('cm_refresh');
    const list = body.querySelector('.cm-list');
    const run = () => load(ctx, list, 'adminSystemHealth', {}, r => {
      const feats = r.features || {};
      list.innerHTML = kv({ checkedAt: r.checkedAt, firestore: r.firestore, openReports: r.openReports, pendingWithdrawals: r.pendingWithdrawals }) + '<h2 class="ap-h2"></h2>' +
        table([ctx.tr('cm_feature'), ctx.tr('cm_effective')], Object.keys(feats).map(f => [esc(f), esc(feats[f].effective ? 'on' : 'off')]), ctx.tr('cm_empty'));
      list.querySelector('h2').textContent = ctx.tr('cm_switches');
    });
    body.querySelector('.cm-refresh').addEventListener('click', run);
    run();
  }
};

MODULES.canalytics = {
  note: 'Super Admin only. Platform-wide live counts (Firestore count aggregation), no sampled or invented numbers.',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div>';
    body.querySelector('.cm-refresh').textContent = ctx.tr('cm_refresh');
    const list = body.querySelector('.cm-list');
    const run = () => load(ctx, list, 'adminAnalyticsOverview', {}, r => {
      const sec = (title, obj) => '<h2 class="ap-h2">' + esc(title) + '</h2>' + kv(obj);
      list.innerHTML = '<p class="ap-muted">' + esc(r.source || '') + ' · ' + esc(r.generatedAt || '') + '</p>' +
        sec('Users', r.users) + sec('Marketplace', r.marketplace) + sec('Orders', r.orders) + sec('Delivery', r.delivery) + sec('Moderation', r.moderation);
    });
    body.querySelector('.cm-refresh').addEventListener('click', run);
    run();
  }
};

MODULES.cfin = {
  note: 'Live financial counts for SokoPay operations (withdrawals, disputes, refunds, escrow, payment reviews). Money actions stay in the existing finance console and remain server-enforced.',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div><div class="cm-list"></div>';
    body.querySelector('.cm-refresh').textContent = ctx.tr('cm_refresh');
    const list = body.querySelector('.cm-list');
    const run = () => load(ctx, list, 'adminFinanceOverview', {}, r => {
      list.innerHTML = '<h2 class="ap-h2"></h2>' + kv(r.counts || {}) + (r.platformStats ? '<h2 class="ap-h2"></h2>' + kv(r.platformStats) : '');
      list.querySelectorAll('h2')[0].textContent = ctx.tr('cm_fin_counts');
      if (r.platformStats) list.querySelectorAll('h2')[1].textContent = ctx.tr('cm_platform_stats');
    });
    body.querySelector('.cm-refresh').addEventListener('click', run);
    run();
  }
};

/* Keys used by the portal's section table (the portal passes ctx.label/ctx.tr/ctx.call/ctx.hasPerm). */
export const CONSOLE_KEYS = Object.freeze(Object.keys(MODULES));

/* [CONTROL-PLANE 2026-12-29] Global Control Center — one dashboard for every Super Admin control.
 * The page only calls callables; the server decides, re-checks Super Admin + MFA + reason + typed confirmation,
 * and writes the audit row. Hiding a button is never the access control. */
MODULES.ccenter = {
  note: '',
  start(ctx, body) {
    body.innerHTML = '<div class="cm-toolbar"><button type="button" class="ap-btn ap-btn--ghost cm-refresh"></button></div>' +
      '<div class="cc-summary"></div><h2 class="ap-h2 cc-h-ov"></h2><div class="cc-overlays"></div>' +
      '<h2 class="ap-h2 cc-h-mod"></h2><div class="cc-modules"></div>' +
      '<h2 class="ap-h2 cc-h-rec"></h2><p class="ap-muted cc-rec-note"></p><div class="cc-recovery"></div>' +
      '<h2 class="ap-h2 cc-h-recent"></h2><div class="cc-recent"></div>';
    body.querySelector('.cm-refresh').textContent = ctx.tr('cc_refresh');
    body.querySelector('.cc-h-ov').textContent = ctx.tr('cc_overlays');
    body.querySelector('.cc-h-mod').textContent = ctx.tr('cc_modules');
    body.querySelector('.cc-h-rec').textContent = ctx.tr('cc_recovery');
    body.querySelector('.cc-rec-note').textContent = ctx.tr('cc_recovery_note');
    body.querySelector('.cc-h-recent').textContent = ctx.tr('cc_recent');
    const $ = (sel) => body.querySelector(sel);
    const kindLabel = (k) => ctx.tr('cc_kind_' + String(k).replace('-', '_'));
    const act = (label, cls, onClick) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'ap-btn ' + cls + ' ap-btn--sm'; b.textContent = label; b.addEventListener('click', onClick); return b; };

    const run = async () => {
      status($('.cc-modules'), 'loading', ctx.tr('cm_loading'));
      let ov;
      try { ov = await ctx.call('ccOverview', {}); }
      catch (e) { status($('.cc-modules'), 'error', errText(e, ctx)); return; }
      const mods = ov.modules || [];
      $('.cc-summary').innerHTML = '<p class="cc-sum"></p>';
      $('.cc-summary p').textContent = ctx.tr('cc_summary', mods.length, (ov.summary || {}).errors || 0, (ov.summary || {}).switchesOff || 0);

      // global overlays (maintenance, lockdown)
      const ovs = $('.cc-overlays'); ovs.innerHTML = '';
      ['maintenance', 'lockdown'].forEach(name => {
        const o = (ov[name] || {}), on = o.active === true;
        const row = el('<div class="cc-ov-row"><div><strong></strong> <span class="cc-ov-state"></span><div class="ap-muted cc-ov-meta"></div></div><div class="cc-ov-btn"></div></div>');
        row.querySelector('strong').textContent = ctx.tr(name === 'maintenance' ? 'cc_maintenance' : 'cc_lockdown');
        row.querySelector('.cc-ov-state').textContent = on ? ctx.tr('cc_active') : ctx.tr('cc_inactive');
        row.querySelector('.cc-ov-meta').textContent = [o.reason, o.by, o.at].filter(Boolean).join(' · ');
        const btn = act(on ? ctx.tr('cc_turn_off') : ctx.tr('cc_turn_on'), on ? 'ap-btn--ghost' : 'ap-btn--danger', () => {
          const want = !on, word = name.toUpperCase() + (want ? ' ON' : ' OFF');
          typedConfirmPanel(ctx, row, ctx.tr('cc_summary_on', want ? 'on' : 'off', ctx.tr(name === 'maintenance' ? 'cc_maintenance' : 'cc_lockdown')), word, 10, name === 'maintenance' && want,
            async (reason, message) => { await ctx.call('ccOverlaySet', { overlay: name, active: want, reason, confirm: word, message }); run(); });
        });
        row.querySelector('.cc-ov-btn').appendChild(btn);
        ovs.appendChild(row);
      });

      // modules
      const list = $('.cc-modules');
      list.innerHTML = '';
      const tb = document.createElement('div'); tb.className = 'cm-table-wrap';
      tb.innerHTML = '<table class="cm-table"><thead><tr><th scope="col">#</th><th scope="col"></th><th scope="col"></th><th scope="col"></th><th scope="col"></th><th scope="col"></th></tr></thead><tbody></tbody></table>';
      const hs = tb.querySelectorAll('th');
      [ctx.tr('cc_modules'), ctx.tr('cc_kind'), ctx.tr('cc_state'), ctx.tr('cc_health'), ctx.tr('cc_dependency')].forEach((h, i) => { hs[i + 1].textContent = h; });
      const tbody = tb.querySelector('tbody');
      mods.forEach(m => {
        const tr = document.createElement('tr');
        tr.innerHTML = '<td></td><td></td><td class="cc-state"></td><td class="cc-health"></td><td class="cc-dep"></td>';
        tr.children[0].textContent = m.no;
        tr.children[1].textContent = m.name + ' · ' + kindLabel(m.kind);
        const STATE_LABEL = { on: ['ON', 'WASHWA'], off: ['OFF', 'IMEZIMWA'], suspended: ['SUSPENDED', 'IMESIMAMISHWA'], partial: ['PARTIAL (mixed flags)', 'SEHEMU (mchanganyiko wa bendera)'], unknown: ['UNKNOWN', 'HAIJULIKANI'], error: ['FAULTED', 'HITILAFU'], active: ['ACTIVE', 'INATUMIKA'], available: ['AVAILABLE', 'INAPATIKANA'] };
        const sl = STATE_LABEL[m.state]; const sLang = ctx.lang === 'en' ? 0 : 1;
        tr.querySelector('.cc-state').textContent = sl ? sl[sLang] : m.state;
        tr.querySelector('.cc-health').textContent = m.health === 'ok' ? 'ok' : ('error' + (m.healthMessage ? ': ' + m.healthMessage : ''));
        const dep = tr.querySelector('.cc-dep');
        dep.textContent = m.dependency || '';
        if (m.kind === 'switch') {
          const on = m.state === 'on' || m.state === 'partial' || m.state === 'unknown';
          const row = el('<div class="cc-mod-actions"></div>');
          const ask = (action, label) => typedConfirmPanel(ctx, dep, ctx.tr('cc_summary_on', action, m.name), m.id, 10, false,
            async (reason) => { await ctx.call('ccModuleSet', { module: m.id, action, reason, confirm: m.id }); run(); });
          if (on) { row.appendChild(act(ctx.tr('cc_action_suspend'), 'ap-btn--ghost', () => ask('suspend'))); row.appendChild(act(ctx.tr('cc_action_disable'), 'ap-btn--danger', () => ask('disable'))); }
          else { row.appendChild(act(ctx.tr('cc_action_resume'), 'ap-btn--ghost', () => ask('resume'))); row.appendChild(act(ctx.tr('cc_action_enable'), 'ap-btn--danger', () => ask('enable'))); }
          dep.appendChild(row);
        } else if (m.kind === 'overlay') {
          // handled in the overlays section above
        } else {
          const p = document.createElement('p'); p.className = 'ap-muted'; p.textContent = ctx.tr('cc_no_switch'); dep.appendChild(p);
        }
        tbody.appendChild(tr);
      });
      list.appendChild(tb);

      // recovery plan (what the lockdown or suspensions would restore)
      const rec = $('.cc-recovery'); rec.innerHTML = '';
      try {
        const plan = await ctx.call('ccRecoveryPlan', {});
        rec.innerHTML = table([ctx.tr('cc_modules'), ctx.tr('cc_state'), ctx.tr('cc_can_restore')],
          (plan.modules || []).map(x => [esc(x.id), esc(x.state), esc(x.canRestore ? 'yes' : 'no')]), ctx.tr('cm_empty'));
      } catch (e) { status(rec, 'error', errText(e, ctx)); }

      // recent control actions (audited)
      const recent = $('.cc-recent');
      recent.innerHTML = table([ctx.tr('cm_when'), ctx.tr('cm_action'), ctx.tr('cc_modules'), ctx.tr('cc_reason'), ctx.tr('cm_result')],
        (ov.recentControlActions || []).map(a => [esc(a.at || ''), esc(a.action || ''), esc((a.target && a.target.id) || ''), esc(a.reason || ''), esc(a.result || '')]), ctx.tr('cm_empty'));
    };
    $('.cm-refresh').addEventListener('click', run);
    run();
  }
};
