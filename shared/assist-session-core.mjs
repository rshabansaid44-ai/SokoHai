/* ============================================================================
   SOKOHAI — ASSISTED SESSION CORE   [ASSIST IDENTITY 2026-12-25]
   ----------------------------------------------------------------------------
   TATIZO LILILOTHIBITISHWA (si dhana):
     `js/app/60-identity-layer.js` ilisoma `localStorage.skh_assist_session`
     na kubadilisha `skh.currentUser.uid` kuwa `memberUid` — BILA KUTHIBITISHA
     chochote. Session ilikuwa imeandikwa na `31-agent-assist.js` wakati wa
     kuingia kwa niaba, lakini ilisomwa tena kila boot bila kuuliza:

       • Je, mtu anayeingia SASA ndiye wakala aliyetunga session hii?
         (`agentId` ilikuwa imehifadhiwa lakini HAIKULINGANISHWA na Auth.)
       • Je, session imeisha muda? (`expiresAt` ilikuwa imehifadhiwa lakini
         HAIKUPIMIWA.)
       • Je, mtu huyu ni wakala ALIYEIDHINIWA? (`isApprovedAgent` +
         `agentApprovedBy` — waziwazi katika `firestore.rules`.)

     MATOKEO: mtu yeyote mwenye ufikiaji wa localStorage (XSS, kiendelezi cha
     kivinjari, kibao cha pamoja, au devtools) angeweza kuweka
     `skh_assist_session = {memberUid: "<mmiliki mwingine>"}` na app
     ingeandika mapenzi, cart, gumzo na oda KWA JINA LA MTU YULE.
     Pia: session iliyobaki kutoka kwa wakala A ilikuwa inaweza kutumika
     kwa mtu B aliyeingia kwenye kivinjari kilekile — KUCHANGANYA AKAUNTI.

   SULUHISHO: uthibitisho wa kisheria kabla ya kubadilisha utambulisho.
   Moduli hii ni SAFI (hakuna DOM, hakuna Firebase, hakuna `Date.now()`
   ndani ya uthibitisho — muda unapitishwa nje) ili iwezekane kupimwa.

   SHERIA ZINAZOFUATA (kutoka `firestore.rules`, si vipimo vya fikra):
     isApprovedAgent()  = isApprovedAgent == true && agentApprovedBy != ''
     agentMemberCreateOk() inahitaji isApprovedAgent() — hivyo kuhitaji
     idhini hapa HAKUVUNJI mtiririko halisi: wakala asiyehakikiwa hangeweza
     kumsajili mwanachama kabisa.
   ============================================================================ */

/** Ufunguo wa localStorage unaoshikilia kikao cha msaada. */
export const ASSIST_SESSION_KEY = 'skh_assist_session';

/** Idadi ya majaribio ya kusubiri wasifu kupakia (10 x 500ms = sekunde 5). */
export const ASSIST_PROFILE_RETRIES = 10;

/** Muda wa kusubiri kati ya majaribio (ms). */
export const ASSIST_RETRY_DELAY_MS = 500;

/** Sababu za kukataa — zinatumika kwenye UI na kwenye ukumbusho wa ukaguzi. */
export const REFUSAL = Object.freeze({
  NO_SESSION: 'no-session',
  NO_MEMBER: 'no-member',
  NO_AGENT: 'no-agent',
  AGENT_MISMATCH: 'agent-mismatch',
  EXPIRED: 'expired',
  SELF_ASSIST: 'self-assist',
  NOT_AGENT: 'not-agent'
});

const MESSAGES = {
  sw: {
    'agent-mismatch': 'Kikao hiki cha msaada hakijatungwa na akaunti ulioingia nayo sasa. Kimefutwa ili data zisichanganyike.',
    'expired': 'Kikao cha msaada kimeisha muda wake. Ingia tena kwa niaba ya mwanachama.',
    'not-agent': 'Akaunti hii si ya wakala aliyehakikiwa, hivyo haiwezi kuingia kwa niaba ya mwanachama.',
    'self-assist': 'Haiwezekani kuendelea kwa sababu utambulisho wa mwanachama ni ule wa akaunti ulioingia nayo.',
    'no-agent': 'Kikao cha msaada hakina utambulisho wa wakala. Kimefutwa.',
    'no-member': 'Kikao cha msaada hakina utambulisho wa mwanachama. Kimefutwa.',
    'no-session': 'Hakuna kikao cha msaada.'
  },
  en: {
    'agent-mismatch': 'This assisted session was not created by the account you are signed in with now. It was cleared so your data cannot be mixed.',
    'expired': 'This assisted session has expired. Sign in again on behalf of the member.',
    'not-agent': 'This account is not an approved agent, so it cannot sign in on behalf of a member.',
    'self-assist': 'Cannot continue: the member identity is the same as the signed-in account.',
    'no-agent': 'The assisted session has no agent identity. It was cleared.',
    'no-member': 'The assisted session has no member identity. It was cleared.',
    'no-session': 'There is no assisted session.'
  }
};

/** Ujumbe wa kukataa, lugha mbili. Haionyeshi UID wala barua pepe. */
export function refusalMessage(lang, reason) {
  const l = String(lang || 'sw').toLowerCase() === 'en' ? 'en' : 'sw';
  return (MESSAGES[l] && MESSAGES[l][reason]) || (MESSAGES.sw[reason] || MESSAGES.sw['no-session']);
}

/** Chambua maandishi ya localStorage kwa usalama. */
export function parseSession(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { const v = JSON.parse(String(raw)); return (v && typeof v === 'object') ? v : null; } catch (e) { return null; }
}

/** Je, kikao kimeisha muda? `now` unapitishwa nje ili moduli ibaki safi. */
export function isExpired(session, now) {
  if (!session || !session.expiresAt) return false;   // hakuna mipaka = hakuna kikomo
  const t = Date.parse(session.expiresAt);
  if (isNaN(t)) return false;                          // thamani isiyoeleweka: usikate
  const n = (typeof now === 'number') ? now : Date.now();
  return t <= n;
}

/**
 * Je, mtumiaji ni wakala ALIYEIDHINIWA (au admin)?
 * Unalingana na `firestore.rules::isApprovedAgent()`.
 * @param {object|null} user    akaunti halisi ya Firebase Auth.
 * @param {object|null} profile wasifu (`isApprovedAgent`, `agentApprovedBy`, `role`).
 * @param {object|null} claims  custom claims (`isAdmin`, `admin`, `superAdmin`).
 * @returns {boolean}
 */
export function isApprovedAgentUser(user, profile, claims) {
  if (!user || !user.uid) return false;
  const p = (profile && typeof profile === 'object') ? profile : {};
  const c = (claims && typeof claims === 'object') ? claims : {};
  if (c.isAdmin === true || c.admin === true || c.superAdmin === true) return true;
  if (String(p.role || '') === 'admin') return true;
  // sawa na sheria: isApprovedAgent == true && agentApprovedBy != ''
  return p.isApprovedAgent === true && !!p.agentApprovedBy;
}

/**
 * Je, wasifu bado hajafika? (tofauti na "si wakala" — ni "hatujui bado").
 * Inaruhusu kusubiri bila kuamua vibaya.
 */
export function profileNotLoaded(profile) {
  if (!profile || typeof profile !== 'object') return true;
  // Kama hakuna ujumbe wowote wa wakala, tunaweza tu kuthibitisha ikiwa
  // tumepata wasifu kamili. `uid` ndiyo alama ya wasifu uliopakiwa.
  return !profile.uid;
}

/**
 * THIBITISHO KUU. Hakuna utambulisho hauibadiliki isipokuwa hii irudishe ok:true.
 *
 * @param {{session?:object|null, authUser?:object|null, profile?:object|null,
 *          claims?:object|null, now?:number, lang?:string}} input
 * @returns {{ok:boolean, reason:?string, message:string, profilePending:boolean,
 *            memberUid:?string, agentUid:?string}}
 */
export function validateAssistSession(input) {
  const i = input || {};
  const session = i.session || null;
  const lang = i.lang;
  const refuse = (reason, profilePending) => ({
    ok: false, reason, message: refusalMessage(lang, reason),
    profilePending: !!profilePending, memberUid: null, agentUid: null
  });

  if (!session || typeof session !== 'object') return refuse(REFUSAL.NO_SESSION);

  const memberUid = String(session.memberUid || '').trim();
  const agentUid = String(session.agentId || '').trim();
  if (!memberUid) return refuse(REFUSAL.NO_MEMBER);
  if (!agentUid) return refuse(REFUSAL.NO_AGENT);

  // (1) KIKOMO KUU: session lazima iwe ya mtu anayeingia SASA.
  //     Hii ndiyo inayozuia kuchanganya akaunti kwenye kivinjari cha pamoja.
  const liveUid = String((i.authUser && i.authUser.uid) || '').trim();
  if (!liveUid || liveUid !== agentUid) return refuse(REFUSAL.AGENT_MISMATCH);

  // (2) Muda: session iliyobaki kutoka jana haiitumiki.
  if (isExpired(session, i.now)) return refuse(REFUSAL.EXPIRED);

  // (3) Mwanachama ≠ wakala: kama ni sawa, hakuna "msaada" wa kufanyika.
  if (memberUid === agentUid) return refuse(REFUSAL.SELF_ASSIST);

  // (4) Mamlaka: ni wakala aliyehakikiwa pekee. Kama wasifu bado hapjawahi,
  //     tusiwe wazi — tuache kusubiri (profilePending), usiwe "si wakala".
  if (profileNotLoaded(i.profile)) return refuse(REFUSAL.NOT_AGENT, true);
  if (!isApprovedAgentUser(i.authUser, i.profile, i.claims)) return refuse(REFUSAL.NOT_AGENT);

  return { ok: true, reason: null, message: '', profilePending: false, memberUid, agentUid };
}

/** Funguo zote zinazohusu kikao cha msaada (kwa kusafisha). */
export function sessionKeys() { return [ASSIST_SESSION_KEY]; }
