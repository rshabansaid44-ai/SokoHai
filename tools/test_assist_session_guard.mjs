#!/usr/bin/env node
/* [ASSIST IDENTITY 2026-12-25] tools/test_assist_session_guard.mjs
 *
 * Kikao cha msaada (assisted session) kinaweza kubadilisha `skh.currentUser.uid`
 * — yaani kuandika data kwa jina la mwanachama. Kabla ya marekebisho, kila boot
 * ilisoma `localStorage.skh_assist_session` na kuweka UID hiyo BILA KUTHIBITISHA
 * chochote.
 *
 * Testi hii inathibitisha kuwa kikao hakiwezi:
 *   A. kutumika na akaunti ISIYO ile iliyotunga (kuchanganya akaunti)
 *   B. kutumika baada ya muda wake (expiresAt)
 *   C. kutumika na mtu asiye wakala ALIYEIDHINIWA
 *   D. kubadilisha UID isipokuwa uthibitisho umefaulu — na uthibitisho uwe
 *      MBELE ya mabadiliko ya UID kwenye msimbo
 *   E. kufichua UID au barua pepe kwenye ujumbe wa kukataa
 *   F. kusababisha "si wakala" kwa upungufu wakati wasifu bado hajafika
 *
 *   node tools/test_assist_session_guard.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseSession, isExpired, isApprovedAgentUser, profileNotLoaded,
  validateAssistSession, refusalMessage, REFUSAL,
  ASSIST_SESSION_KEY, ASSIST_PROFILE_RETRIES, ASSIST_RETRY_DELAY_MS
} from '../shared/assist-session-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('PASS  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (d ? '  — ' + d : '')); }
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const NOW = 1700000000000;
const AGENT = { uid: 'AGENT_UID' };
const MEMBER = 'MEMBER_UID';
const APPROVED = { uid: 'AGENT_UID', isApprovedAgent: true, agentApprovedBy: 'admin-1' };
const session = (over) => Object.assign({
  agentId: 'AGENT_UID', memberUid: MEMBER, memberName: 'Mwanachama',
  startedAt: new Date(NOW - 60000).toISOString(), expiresAt: new Date(NOW + 3600000).toISOString()
}, over || {});

/* ========================= A. uchambuzi na muda ========================= */

ok('chambuzi: JSON halisi hupatikana', parseSession('{"agentId":"A","memberUid":"B"}').agentId === 'A');
ok('chambuzi: objekti huruhusiwa moja kapo moja', parseSession({ agentId: 'A' }).agentId === 'A');
ok('chambuzi: JSON mbaya => null (si hitilafu)', parseSession('{si json') === null && parseSession('') === null && parseSession(null) === null);
ok('chambuzi: sio-objekti => null', parseSession('42') === null && parseSession('"maandishi"') === null);

ok('muda: hakuna expiresAt => haijaiisha', isExpired(session({ expiresAt: null }), NOW) === false);
ok('muda: siku iliyopita => imeisha', isExpired(session({ expiresAt: new Date(NOW - 1000).toISOString() }), NOW) === true);
ok('muda: kesho => haijaiisha', isExpired(session({ expiresAt: new Date(NOW + 100000).toISOString() }), NOW) === false);
ok('muda: thamani isiyoeleweka => haiishii (usikate kwa upungufu)',
  isExpired(session({ expiresAt: 'si tarehe' }), NOW) === false);
ok('muda: kikao tupu => haiishii', isExpired(null, NOW) === false);

/* ================== B. wakala aliyehakikiwa (sawa na rules) ============== */

ok('wakala: isApprovedAgent + agentApprovedBy => ndiyo',
  isApprovedAgentUser(AGENT, APPROVED, null) === true);
ok('wakala: isApprovedAgent bila agentApprovedBy => hapana (sawa na firestore.rules)',
  isApprovedAgentUser(AGENT, { uid: 'AGENT_UID', isApprovedAgent: true, agentApprovedBy: '' }, null) === false);
ok('wakala: agentApprovedBy bila isApprovedAgent => hapana',
  isApprovedAgentUser(AGENT, { uid: 'AGENT_UID', agentApprovedBy: 'admin-1' }, null) === false);
ok('wakala: mtumiaji wa kawaida => hapana',
  isApprovedAgentUser(AGENT, { uid: 'AGENT_UID', role: 'buyer' }, null) === false);
ok('wakala: admin kutoka claim => ndiyo',
  isApprovedAgentUser(AGENT, { uid: 'AGENT_UID' }, { isAdmin: true }) === true);
ok('wakala: superAdmin => ndiyo',
  isApprovedAgentUser(AGENT, null, { superAdmin: true }) === true);
ok('wakala: role admin kwenye wasifu => ndiyo',
  isApprovedAgentUser(AGENT, { uid: 'AGENT_UID', role: 'admin' }, null) === true);
ok('wakala: hakuna akaunti ya Auth => hapana',
  isApprovedAgentUser(null, APPROVED, null) === false);
ok('wakala: wasifu usio kamili => hapana',
  isApprovedAgentUser(AGENT, null, null) === false);

ok('wasifu: tupu => bado hajafika', profileNotLoaded(null) === true && profileNotLoaded({}) === true);
ok('wasifu: lina uid => limefika', profileNotLoaded({ uid: 'X' }) === false);

/* =============== C. UTIBITISHO KUU — kukataa kila kesi ================== */

{
  const base = { authUser: AGENT, profile: APPROVED, claims: null, now: NOW };

  ok('kataa: hakuna kikao', validateAssistSession({ session: null, ...base }).reason === REFUSAL.NO_SESSION);
  ok('kataa: hakuna memberUid', validateAssistSession({ session: session({ memberUid: '' }), ...base }).reason === REFUSAL.NO_MEMBER);
  ok('kataa: hakuna agentId', validateAssistSession({ session: session({ agentId: '' }), ...base }).reason === REFUSAL.NO_AGENT);

  // (1) KESKINI KUU — kuchanganya akaunti.
  const other = validateAssistSession({ session: session({ agentId: 'AGENT_A' }), ...base, authUser: { uid: 'STRANGER_B' } });
  ok('kataa: session ya wakala mwingine HAIFANYIKI (kuchanganya akaunti)', other.ok === false && other.reason === REFUSAL.AGENT_MISMATCH, other.reason);
  const nobody = validateAssistSession({ session: session(), ...base, authUser: null });
  ok('kataa: bila akaunti ya Auth, session haiitumiki', nobody.ok === false && nobody.reason === REFUSAL.AGENT_MISMATCH, nobody.reason);

  // (2) Muda.
  ok('kataa: session iliyokwisha muda',
    validateAssistSession({ session: session({ expiresAt: new Date(NOW - 1).toISOString() }), ...base }).reason === REFUSAL.EXPIRED);

  // (3) Mwanachama ≠ wakala.
  ok('kataa: mwanachama ndiye wakala mwenyewe',
    validateAssistSession({ session: session({ memberUid: 'AGENT_UID' }), ...base }).reason === REFUSAL.SELF_ASSIST);

  // (4) Mamlaka.
  const notAgent = validateAssistSession({ session: session(), ...base, profile: { uid: 'AGENT_UID', role: 'buyer' } });
  ok('kataa: mtu asiye wakala aliyehakikiwa', notAgent.ok === false && notAgent.reason === REFUSAL.NOT_AGENT && notAgent.profilePending === false, notAgent.reason);
  const unapproved = validateAssistSession({ session: session(), ...base, profile: { uid: 'AGENT_UID', isApprovedAgent: true, agentApprovedBy: '' } });
  ok('kataa: wakala asiyeidhinishwa na admin', unapproved.ok === false && unapproved.reason === REFUSAL.NOT_AGENT, unapproved.reason);

  // (5) Wasifu bado hajafika => SUBIRI, si kukataa.
  const pending = validateAssistSession({ session: session(), ...base, profile: null });
  ok('subiri: wasifu bado hajafika => profilePending, si "si wakala"',
    pending.ok === false && pending.profilePending === true && pending.reason === REFUSAL.NOT_AGENT,
    JSON.stringify(pending));
  ok('subiri: kipindi cha kusubiri ni cha kisheria (sekunde 5)',
    ASSIST_PROFILE_RETRIES * ASSIST_RETRY_DELAY_MS === 5000,
    ASSIST_PROFILE_RETRIES + 'x' + ASSIST_RETRY_DELAY_MS);

  // (6) Njia HALISI — wakala aliyehakikiwa, session yake, bado hai.
  const good = validateAssistSession({ session: session(), ...base });
  ok('kubali: wakala aliyehakikiwa + session yake + bado hai', good.ok === true, JSON.stringify(good));
  ok('kubali: hurudisha memberUid na agentUid', good.memberUid === MEMBER && good.agentUid === 'AGENT_UID');
  ok('kubali: admin pia anaruhusiwa',
    validateAssistSession({ session: session(), ...base, profile: { uid: 'AGENT_UID' }, claims: { isAdmin: true } }).ok === true);
}

/* ================= D. ujumbe wa kukataa haifichui data ================== */

{
  const reasons = Object.keys(REFUSAL).map(k => REFUSAL[k]);
  ok('ujumbe: kila sababu ina ujumbe wa Kiswahili', reasons.every(r => !!refusalMessage('sw', r)));
  ok('ujumbe: kila sababu ina ujumbe wa Kiingereza', reasons.every(r => !!refusalMessage('en', r)));
  ok('ujumbe: lugha nyingine hurudi Kiswahili', refusalMessage('fr', REFUSAL.EXPIRED) === refusalMessage('sw', REFUSAL.EXPIRED));
  const blob = reasons.map(r => refusalMessage('sw', r) + ' ' + refusalMessage('en', r)).join(' ');
  ok('ujumbe: haina UID', !/AGENT_UID|MEMBER_UID|admin-1/.test(blob));
  ok('ujumbe: haina barua pepe', !/@/.test(blob));
  ok('ujumbe: sababu ya kuchanganya inaeleza kwa nini imefutwa',
    /Kimefutwa|cleared/i.test(refusalMessage('sw', REFUSAL.AGENT_MISMATCH)) &&
    /cleared/i.test(refusalMessage('en', REFUSAL.AGENT_MISMATCH)));
}

/* ===================== E. wiring katika 60-identity-layer =============== */

{
  const layer = read('js/app/60-identity-layer.js');
  const bs = read('js/app/00-bootstrap.js');
  const nav = read('js/app/56-nav-back.js');

  ok('wiring: moduli imeingizwa kwenye skh',
    /skh\.validateAssistSession = acValidateAssistSession/.test(bs) &&
    /skh\.ASSIST_REFUSAL = AC_REFUSAL/.test(bs) &&
    /skh\.ASSIST_PROFILE_RETRIES = AC_PROFILE_RETRIES/.test(bs));

  // THE ordering assertion: validation must come before the uid swap.
  const iValidate = layer.indexOf('skh.validateAssistSession({');
  const iSwap = layer.indexOf('skh.currentUser = {');
  ok('wiring: uthibitisho UNAFANYWA kwenye applyMemberIdentity', iValidate > -1);
  ok('wiring: mabadiliko ya UID yapo', iSwap > -1);
  ok('wiring: uthibitisho Uko MBELE ya kubadilisha UID (masharti muhimu)',
    iValidate > -1 && iSwap > -1 && iValidate < iSwap,
    'validate@' + iValidate + ' swap@' + iSwap);
  ok('wiring: bila moduli ya uthibitisho, UID HAIBADILISHIKI',
    /if \(typeof skh\.validateAssistSession !== 'function'\) \{[\s\S]{0,200}?return refuse\(/.test(layer));

  ok('wiring: kukataa kunasafisha kikao',
    /localStorage\.removeItem\(KEY\)/.test(layer) && /sessionStorage\.removeItem\(KEY\)/.test(layer));
  ok('wiring: kukataa hutuma tukio la ukaguzi', /skh:assist-refused/.test(layer));
  ok('wiring: kukataa hurudisha wakala kama tulikuwa tumebadilisha',
    /if \(patched\) restore\(\);/.test(layer));
  ok('wiring: kusubiri kwa wasifu ni kwa majaribio yaliyopimwa',
    /pendingTries < \(skh\.ASSIST_PROFILE_RETRIES \|\| 10\)/.test(layer) &&
    /setTimeout\(applyMemberIdentity, skh\.ASSIST_RETRY_DELAY_MS \|\| 500\)/.test(layer));
  ok('wiring: baada ya kusubiri kikao HAKIFUTI (inaweza kutumika baadaye)',
    /if \(v\.profilePending\) return refuse\(v\.reason, v\.message, false\);/.test(layer));
  ok('wiring: mwanachama anayechaguliwa hutoka kwenye uthibitisho, si kwa hiari',
    /var m = s\.member \|\| \(s\.memberUid \? \{ uid: s\.memberUid, fullName: s\.memberName \} : null\);/.test(layer));
  ok('wiring: akaunti halisi hupatikana kutoka Firebase Auth, si kutoka skh.currentUser iliyobadilishwa',
    /function liveAuthUser\(\) \{[\s\S]{0,240}?\(skh\.auth && skh\.auth\.currentUser\)/.test(layer));
  ok('wiring: claims za admin hupitishwa kwenye uthibitisho',
    /claims: window\.SOKOHAI_CLAIMS \|\| null/.test(layer));

  // skhWhoAmI must not read localStorage raw any more.
  ok('wiring: skhWhoAmI HAISOMI localStorage moja kwa moja',
    !/var raw = localStorage\.getItem\('skh_assist_session'\)/.test(nav));
  ok('wiring: skhWhoAmI hutumia tu hali iliyothibitishwa',
    /var assisted = s\.assistedMember \? \{ member: s\.assistedMember \} : null;/.test(nav));

  // The identity layer must remain the ONLY place that swaps the uid.
  const bsFiles = fs.readdirSync(path.join(ROOT, 'js', 'app')).filter(f => f.endsWith('.js'));
  const writers = [];
  for (const f of bsFiles) {
    const t = fs.readFileSync(path.join(ROOT, 'js', 'app', f), 'utf8');
    if (/skh\.currentUser\s*=\s*\{/.test(t)) writers.push(f);
  }
  ok('wiring: 60-identity-layer.js ndiyo WEYE anayebadilisha skh.currentUser',
    writers.length === 1 && writers[0] === '60-identity-layer.js', writers.join(','));
}

/* ============ F. hakuna mabadiliko ya kudumu ya utendaji halisi ========= */

{
  const layer = read('js/app/60-identity-layer.js');
  ok('utendaji: wakala aliyeidhinishwa bado hufanya kazi (njia ya kudumu imebaki)',
    /wipeSession\(\);\s*\/\/ futa data ya wakala kabla ya kuingia/.test(layer));
  ok('utendaji: API ya zamani ibaki (skhOwnerId/skhAuthUser/skhIsAssisted)',
    /window\.skhOwnerId = function/.test(layer) &&
    /window\.skhAuthUser = function/.test(layer) &&
    /window\.skhIsAssisted = function/.test(layer));
  ok('utendaji: restore() bado hurudisha akaunti halisi',
    /var back = realUser \|\|\s*\(skh\.currentUser && skh\.currentUser\.__authUser\) \|\| null;/.test(layer));
  ok('utendaji: ufunguo wa kumbukumbu ni ule ule', ASSIST_SESSION_KEY === 'skh_assist_session');
}

console.log(`\nASSIST SESSION GUARD: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
