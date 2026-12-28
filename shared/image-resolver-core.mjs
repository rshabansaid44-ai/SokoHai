/* [IMAGE RESOLVER 2026-12-26] shared/image-resolver-core.mjs
 *
 * KASORO LILILOTHIBITISHWA (ukaguzi wa msimbo, si dhana):
 * Hakukuwa na njia MOJA ya kupata picha. Kila uso ulikuwa na mpangilio wake:
 *
 *   js/app/00-bootstrap.js:4540  x.image || x.images?.[0]
 *   js/app/23-smart-cart.js:797  x.image || x.images?.[0] || x.cartMeta?.productImages?.[0]
 *   js/app/07-product.js:1084    item.image || 'https://via.placeholder.com/150'
 *   js/app/18-cockpit.js:1152    p.image || window.SKH_PLACEHOLDER_IMG
 *
 * Majina ya uwanja 7 yanayotumika kwenye repo (hesabu za grep):
 *   image (444) · images (177) · imageUrl (64) · photoURL (62)
 *   imagesArray (61) · coverImage (8) · avatarUrl (4)
 *
 * Matokeo halisi: rekodi MOJA inaweza kuonyesha picha TOFAUTI kulingana na
 * uso uliokaribia — au hakuna picha kabisa, kwa sababu uso mmoja ulitumia
 * `images[0]` wakati mwingine ulitumia `image`. Picha za zamani zilizokuwa
 * zimehifadhiwa kwa `imagesArray` zilionekana "kwenye mfumo mmoja lakini
 * hapo mengine".
 *
 * SULUHISHO: mpangilio MOJA ulio hati, uliosomwa, unaoweza kupimwa.
 * Moduli hii HAIhusiani na DOM, HAIFANYI mtandao, na HAIBADILISHI data.
 * Inapata tu URL kutoka kwa rekodi, na inaainisha sababu ya kushindwa.
 */

/** Majina ya uwanja yanayomwishi picha ya kuchapishwa (bidhaa/huduma/usafiri/gumzo). */
export const LISTING_IMAGE_FIELDS = Object.freeze([
  'image',
  'imageUrl',
  'images',
  'imagesArray',
  'imageUrls',
  'coverImage',
  'thumbnailUrl',
  'photo',
  'photos',
  'gallery',
  'productImages'
]);

/** Majina ya uwanja yanayomwishi picha ya WASIFU / avatari. */
export const AVATAR_FIELDS = Object.freeze([
  'photoURL',
  'avatarUrl',
  'avatar',
  'profileImage',
  'image',
  'imageUrl',
  'dp',
  'photo'
]);

/** Hati inayotumika wakati hakuna picha — SVG ya data URI, haikai mtandao. */
export const PLACEHOLDER = Object.freeze({
  kind: 'placeholder',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500">' +
       '<rect width="500" height="500" fill="#EAF6F0"/>' +
       '<rect x="20" y="20" width="460" height="460" rx="28" fill="#F7FCF9" stroke="#CBE7DC" stroke-width="2"/>' +
       '<circle cx="250" cy="205" r="78" fill="#18A982" opacity="0.92"/>' +
       '<text x="250" y="330" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="bold" fill="#0f172a" text-anchor="middle">SOKOHAI</text>' +
       '</svg>'
});

/** Aina za URL — hutumika kuainisha sababu ya kushindwa. */
export const URL_KINDS = Object.freeze([
  'empty',        // hakuna picha katika rekodi
  'invalid',      // sio URL ya kukubalika (mf. "null", "undefined", herufi tu)
  'placeholder',  // data URI ya placeholder — SI hitilafu
  'deprecated',   // via.placeholder.com — huduma imefungwa, itashindwa
  'data',         // data: URI nyingine (base64) — inafanya kazi, haikai mtandao
  'storage',      // Firebase Storage / Google Cloud Storage — tokeni inaweza kuisha
  'remote'        // URL ya kawaida ya https
]);

const BS = String.fromCharCode(92);

/* ------------------------------------------------------------------ helpers -- */

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Safisha thamani: uoge nafasi, punguza "null"/"undefined" kuwa tupu. */
function cleanText(v) {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  if (!t) return '';
  if (t === 'null' || t === 'undefined' || t === 'NaN') return '';
  return t;
}

/**
 * Pata URL kutoka kwa thamani inayowezekana kuwa:
 *   - maandishi ya URL
 *   - orodha ya maandishi / vitu {url|secure_url|src|path}
 *   - kitu chenye uwanja wa URL
 * Inarudi '' ikiwa hakuna.
 */
function urlFromValue(v) {
  if (typeof v === 'string') return cleanText(v);
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const got = urlFromValue(v[i]);
      if (got) return got;
    }
    return '';
  }
  if (isPlainObject(v)) {
    const keys = ['url', 'secure_url', 'src', 'path', 'imageUrl', 'downloadURL', 'downloadUrl'];
    for (let i = 0; i < keys.length; i++) {
      const got = urlFromValue(v[keys[i]]);
      if (got) return got;
    }
  }
  return '';
}

/* --------------------------------------------------------------- resolution -- */

/**
 * Pata URL ya kwanza inayopatikana kutoka kwa majina ya uwanja yaliyo hati.
 *
 * @param {object} doc rekodi ya Firestore au kitu chochote chenye uwanja wa picha
 * @param {{fields?: string[], fallback?: string}} [opts]
 * @returns {{url: string, field: string|null, kind: string}}
 */
export function resolveImageUrl(doc, opts) {
  const o = opts || {};
  const fields = Array.isArray(o.fields) && o.fields.length ? o.fields : LISTING_IMAGE_FIELDS;
  if (!isPlainObject(doc)) {
    return { url: cleanText(o.fallback) || '', field: null, kind: 'empty' };
  }
  for (let i = 0; i < fields.length; i++) {
    const name = fields[i];
    const got = urlFromValue(doc[name]);
    if (got) return { url: got, field: name, kind: classifyUrl(got) };
  }
  return { url: cleanText(o.fallback) || '', field: null, kind: 'empty' };
}

/** Pata URL ya avatari kwa mpangilio wa AVATAR_FIELDS. */
export function resolveAvatarUrl(doc, opts) {
  const o = opts || {};
  return resolveImageUrl(doc, { fields: AVATAR_FIELDS, fallback: o.fallback });
}

/**
 * Pata ORDHA ya picha zote kutoka kwa rekodi (kwa ajili ya galeri).
 * Huchukua `images`/`imagesArray` kama orodha, na `image`/`imageUrl` kama ya kwanza.
 *
 * @returns {{urls: string[], fields: string[]}}
 */
export function imageList(doc) {
  const out = [];
  const fields = [];
  if (!isPlainObject(doc)) return { urls: out, fields: fields };
  for (let i = 0; i < LISTING_IMAGE_FIELDS.length; i++) {
    const name = LISTING_IMAGE_FIELDS[i];
    const v = doc[name];
    if (v === undefined || v === null) continue;
    const arr = Array.isArray(v) ? v : [v];
    for (let j = 0; j < arr.length; j++) {
      const got = urlFromValue(arr[j]);
      if (!got) continue;
      if (out.indexOf(got) === -1) {
        out.push(got);
        fields.push(name);
      }
    }
  }
  return { urls: out, fields: fields };
}

/* ------------------------------------------------------------- classification -- */

/**
 * AINISHA URL. Hii ndiyo sehemu inayotofautisha sababu za kushindwa:
 *   missing / invalid / permission-denied / network / placeholder.
 *
 * @param {string} url
 * @returns {string} mojawapo ya URL_KINDS
 */
export function classifyUrl(url) {
  const u = cleanText(url);
  if (!u) return 'empty';
  if (/^data:image\//i.test(u)) return 'placeholder';
  // [FIX 2026-12-26] via.placeholder.com imefungwa (huduma imesimama). Lazima
  // tugundue katika URL nzima — `https://via.placeholder.com/150` lina `/`
  // kabla ya `via`, si nukta, kwa hiyo regex ya awali ilikosea.
  if (/via\.placeholder\.com/i.test(u)) return 'deprecated';
  if (/^(https?:)?\/\//i.test(u)) {
    if (/firebasestorage\.googleapis\.com/i.test(u) || /storage\.googleapis\.com/i.test(u)) return 'storage';
    return 'remote';
  }
  if (/^gs:\/\//i.test(u)) return 'storage';
  if (/^(blob:|filesystem:)/i.test(u)) return 'invalid';
  return 'invalid';
}

/**
 * AINISHA sababu ya picha kushindwa kuonekana, kwa kutumia URL + hitilafu ya
 * ongofu (ikiwa ipo). Inarudi mojawapo ya:
 *   missing | invalid | deprecated | permission-denied | not-found | network | ok
 *
 * @param {string} url
 * @param {{status?: number, message?: string, kind?: string}} [err]
 */
export function classifyImageFailure(url, err) {
  const e = err || {};
  const kind = e.kind || classifyUrl(url);
  if (kind === 'empty') return 'missing';
  if (kind === 'placeholder' || kind === 'data') return 'ok';
  if (kind === 'invalid') return 'invalid';
  if (kind === 'deprecated') return 'deprecated';

  const status = Number(e.status);
  const msg = String(e.message || '').toLowerCase();

  if (status === 401 || status === 403 || /permission|unauthenticated|forbidden|denied/.test(msg)) {
    return 'permission-denied';
  }
  if (status === 404 || status === 410 || /not found|notfound|no such object|expired/.test(msg)) {
    return 'not-found';
  }
  if (status === 0 || /network|timeout|failed to fetch|load failed/.test(msg)) {
    return 'network';
  }
  // URL ya Storage yenye tokeni: tokeni zinaishia, hivyo "permission-denied"
  // ndiyo sababu inayowezekana zaidi — lakini hatukamilisha, hivyo 'ok'.
  return 'ok';
}

/** Je, URL hii ni placeholder (data URI ya mfumo)? */
export function isPlaceholderUrl(url) {
  return classifyUrl(url) === 'placeholder';
}

/* --------------------------------------------------------------- optimization -- */

/**
 * Boresha URL ya Cloudinary kwa ukubwa (w,h) na ubora.
 * URL zisizo za Cloudinary hazibadiliki — HATUJENI URL kwa kubahatisha.
 *
 * @param {string} url
 * @param {{w?: number, h?: number}} [opts]
 */
export function optimizeImageUrl(url, opts) {
  const u = cleanText(url);
  const o = opts || {};
  if (!u) return '';
  if (!/(^|\.)cloudinary\.com\//i.test(u) && !/res\.cloudinary\.com/i.test(u)) return u;
  if (u.indexOf('/upload/') === -1) return u;
  const w = Number(o.w) > 0 ? Math.floor(Number(o.w)) : 600;
  const h = Number(o.h) > 0 ? Math.floor(Number(o.h)) : 600;
  const transform = 'w_' + w + ',h_' + h + ',c_fit,q_auto,f_auto';
  return u.replace('/upload/', '/upload/' + transform + '/');
}

/**
 * Pata URL ya mwisho kwa matumizi ya UI: inapata, inaainisha, na inaongeza
 * placeholder ikiwa haipo. Hii ndiyo njia inayopendekezwa kwa kila uso.
 *
 * @param {object} doc
 * @param {{fields?: string[], w?: number, h?: number, fallback?: string}} [opts]
 * @returns {{url: string, kind: string, field: string|null, isPlaceholder: boolean}}
 */
export function imageUrlForUi(doc, opts) {
  const o = opts || {};
  const resolved = resolveImageUrl(doc, o);
  // [FIX 2026-12-26] Placeholder lazima iwe DATA URI — SVG ghafi haifai kama
  // `src` ya <img>. Hii ilikuwa kasoro halisi: UI ilipata maandishi ya SVG
  // badala ya URL inayotumiwa.
  if (resolved.kind === 'empty') {
    return {
      url: cleanText(o.fallback) || placeholderDataUri(),
      kind: 'placeholder',
      field: null,
      isPlaceholder: true
    };
  }
  if (resolved.kind === 'deprecated') {
    // via.placeholder.com imefungwa — tumia placeholder ya ndani.
    return { url: placeholderDataUri(), kind: 'placeholder', field: resolved.field, isPlaceholder: true };
  }
  return {
    url: optimizeImageUrl(resolved.url, o),
    kind: resolved.kind,
    field: resolved.field,
    isPlaceholder: resolved.kind === 'placeholder'
  };
}

/** Unda data URI ya placeholder (kwa matumizi ya onerror). */
export function placeholderDataUri() {
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(PLACEHOLDER.svg);
}

export default {
  LISTING_IMAGE_FIELDS,
  AVATAR_FIELDS,
  URL_KINDS,
  PLACEHOLDER,
  resolveImageUrl,
  resolveAvatarUrl,
  imageList,
  classifyUrl,
  classifyImageFailure,
  isPlaceholderUrl,
  optimizeImageUrl,
  imageUrlForUi,
  placeholderDataUri
};
