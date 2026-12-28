#!/usr/bin/env node
/* [IMAGE RESOLVER 2026-12-26] tools/test_image_resolver.mjs
 *
 * Inapima moduli SAFI (shared/image-resolver-core.mjs) — hakuna DOM, hakuna
 * mtandao, hakuna Firestore. Kila kitu kinachopimwa ni ukweli unaoweza
 * kuthibitishwa kutoka kwa msimbo.
 *
 *   node tools/test_image_resolver.mjs
 */
import {
  LISTING_IMAGE_FIELDS,
  AVATAR_FIELDS,
  URL_KINDS,
  resolveImageUrl,
  resolveAvatarUrl,
  imageList,
  classifyUrl,
  classifyImageFailure,
  isPlaceholderUrl,
  optimizeImageUrl,
  imageUrlForUi,
  placeholderDataUri
} from '../shared/image-resolver-core.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  — ' + detail : '')); }
};

/* ================= A. mpangilio wa uwanja (field order) ================= */

{
  ok('fields: `image` ndiyo ya kwanza (sawa na matumizi ya zamani)',
    LISTING_IMAGE_FIELDS[0] === 'image');
  ok('fields: majina yote 7 yaliyogunduliwa kwenye repo yapo',
    ['image', 'images', 'imageUrl', 'photoURL', 'imagesArray', 'coverImage', 'avatarUrl']
      .every(f => LISTING_IMAGE_FIELDS.includes(f) || AVATAR_FIELDS.includes(f)));
  ok('fields: mpangilio ni wa kusomwa (frozen)',
    Object.isFrozen(LISTING_IMAGE_FIELDS) && Object.isFrozen(AVATAR_FIELDS));

  const r = resolveImageUrl({ image: 'https://a/1.jpg', images: ['https://a/2.jpg'] });
  ok('resolve: `image` hushinda `images`', r.url === 'https://a/1.jpg' && r.field === 'image', r.url);

  const r2 = resolveImageUrl({ images: ['https://a/2.jpg'] });
  ok('resolve: `images[0]` hutumiwa kama `image` haipo', r2.url === 'https://a/2.jpg' && r2.field === 'images');

  const r3 = resolveImageUrl({ imagesArray: ['https://a/3.jpg'] });
  ok('resolve: `imagesArray` (zamani) hupatikana', r3.url === 'https://a/3.jpg' && r3.field === 'imagesArray');

  const r4 = resolveImageUrl({ coverImage: 'https://a/4.jpg' });
  ok('resolve: `coverImage` hupatikana', r4.url === 'https://a/4.jpg' && r4.field === 'coverImage');

  const r5 = resolveImageUrl({ thumbnailUrl: 'https://a/5.jpg' });
  ok('resolve: `thumbnailUrl` hupatikana', r5.url === 'https://a/5.jpg');
}

/* ================= B. miundo ya zamani (legacy formats) ================= */

{
  ok('legacy: orodha ya vitu {url} inapata URL',
    resolveImageUrl({ images: [{ url: 'https://a/x.jpg' }] }).url === 'https://a/x.jpg');
  ok('legacy: orodha ya vitu {secure_url} (Cloudinary) inapata URL',
    resolveImageUrl({ images: [{ secure_url: 'https://res.cloudinary.com/x/y.jpg' }] })
      .url === 'https://res.cloudinary.com/x/y.jpg');
  ok('legacy: orodha ya vitu {src} inapata URL',
    resolveImageUrl({ images: [{ src: 'https://a/s.jpg' }] }).url === 'https://a/s.jpg');
  ok('legacy: `images` kama maandishi (si orodha) hufanya kazi',
    resolveImageUrl({ images: 'https://a/one.jpg' }).url === 'https://a/one.jpg');
  ok('legacy: orodha tupu haisababishi hitilafu',
    resolveImageUrl({ images: [] }).url === '' && resolveImageUrl({ images: [] }).field === null);
  ok('legacy: vitu visivyo na URL hupitiwa',
    resolveImageUrl({ images: [{ nope: 1 }, { url: 'https://a/ok.jpg' }] }).url === 'https://a/ok.jpg');
}

/* ================= C. vigezo visivyotarajiwa (robustness) ================= */

{
  ok('robust: null / undefined haitoi hitilafu',
    resolveImageUrl(null).url === '' && resolveImageUrl(undefined).url === '');
  ok('robust: kitu kisicho na uwanja wa picha hurudi tupu',
    resolveImageUrl({ title: 'x' }).url === '' && resolveImageUrl({ title: 'x' }).kind === 'empty');
  ok('robust: `"null"` (maandishi) hupimwa kuwa tupu',
    resolveImageUrl({ image: 'null' }).url === '');
  ok('robust: `"undefined"` hupimwa kuwa tupu',
    resolveImageUrl({ image: 'undefined' }).url === '');
  ok('robust: nafasi tu hupimwa kuwa tupu',
    resolveImageUrl({ image: '   ' }).url === '');
  ok('robust: fallback hutumiwa wakati hakuna picha',
    resolveImageUrl({}, { fallback: 'https://a/fb.jpg' }).url === 'https://a/fb.jpg');
  ok('robust: fallback HAitumii ikiwa picha ipo',
    resolveImageUrl({ image: 'https://a/real.jpg' }, { fallback: 'https://a/fb.jpg' }).url === 'https://a/real.jpg');
}

/* ================= D. uainishaji wa URL (classification) ================= */

{
  ok('kind: tupu -> empty', classifyUrl('') === 'empty');
  ok('kind: tupu (nafasi) -> empty', classifyUrl('   ') === 'empty');
  ok('kind: https ya kawaida -> remote', classifyUrl('https://example.com/a.jpg') === 'remote');
  ok('kind: http -> remote', classifyUrl('http://example.com/a.jpg') === 'remote');
  ok('kind: Firebase Storage -> storage',
    classifyUrl('https://firebasestorage.googleapis.com/v0/b/x/o/y.jpg?alt=media&token=abc') === 'storage');
  ok('kind: GCS -> storage',
    classifyUrl('https://storage.googleapis.com/x/y.jpg') === 'storage');
  ok('kind: gs:// -> storage', classifyUrl('gs://bucket/path.jpg') === 'storage');
  ok('kind: data:image -> placeholder', classifyUrl('data:image/svg+xml;utf8,<svg/>') === 'placeholder');
  ok('kind: via.placeholder.com -> deprecated', classifyUrl('https://via.placeholder.com/150') === 'deprecated');
  ok('kind: herufi tu -> invalid', classifyUrl('not-a-url') === 'invalid');
  ok('kind: blob: -> invalid', classifyUrl('blob:https://x/abc') === 'invalid');
  ok('kind: aina zote zilizoorodheshwa zinatumiwa',
    URL_KINDS.includes('empty') && URL_KINDS.includes('invalid') &&
    URL_KINDS.includes('deprecated') && URL_KINDS.includes('storage'));
}

/* ================= E. uainishaji wa KUSHINDWA (failure reasons) ============ */

{
  ok('fail: hakuna picha -> missing', classifyImageFailure('') === 'missing');
  ok('fail: URL isiyo halali -> invalid', classifyImageFailure('not-a-url') === 'invalid');
  ok('fail: via.placeholder -> deprecated', classifyImageFailure('https://via.placeholder.com/150') === 'deprecated');
  ok('fail: 403 -> permission-denied',
    classifyImageFailure('https://firebasestorage.googleapis.com/x', { status: 403 }) === 'permission-denied');
  ok('fail: 401 -> permission-denied',
    classifyImageFailure('https://x/y.jpg', { status: 401 }) === 'permission-denied');
  ok('fail: ujumbe wa permission -> permission-denied',
    classifyImageFailure('https://x/y.jpg', { message: 'Permission denied' }) === 'permission-denied');
  ok('fail: 404 -> not-found',
    classifyImageFailure('https://x/y.jpg', { status: 404 }) === 'not-found');
  ok('fail: ujumbe wa expired -> not-found',
    classifyImageFailure('https://firebasestorage.googleapis.com/x', { message: 'URL expired' }) === 'not-found');
  ok('fail: 0 / network -> network',
    classifyImageFailure('https://x/y.jpg', { status: 0 }) === 'network');
  ok('fail: "Failed to fetch" -> network',
    classifyImageFailure('https://x/y.jpg', { message: 'Failed to fetch' }) === 'network');
  ok('fail: placeholder HAIfai kuwa hitilafu',
    classifyImageFailure('data:image/svg+xml;utf8,<svg/>') === 'ok');
  ok('fail: URL ya kawaida bila hitilafu -> ok',
    classifyImageFailure('https://example.com/a.jpg') === 'ok');
  ok('fail: haina hitilafu ikiwa err haipo',
    classifyImageFailure('https://example.com/a.jpg', null) === 'ok');
}

/* ================= F. uboreshaji wa URL (Cloudinary) ====================== */

{
  const c = 'https://res.cloudinary.com/demo/image/upload/v1/abc.jpg';
  const opt = optimizeImageUrl(c);
  ok('optimize: Cloudinary hupata ukubwa', /\/upload\/w_600,h_600,c_fit,q_auto,f_auto\//.test(opt), opt);
  ok('optimize: ukubwa maalum hufanya kazi',
    /\/upload\/w_200,h_200,c_fit/.test(optimizeImageUrl(c, { w: 200, h: 200 })));
  ok('optimize: c_fit (si c_fill) — picha nzima haikati',
    !/c_fill/.test(opt) && /c_fit/.test(opt));
  ok('optimize: URL isiyo ya Cloudinary HAIBADILIKI',
    optimizeImageUrl('https://firebasestorage.googleapis.com/x/o/y.jpg?alt=media')
      === 'https://firebasestorage.googleapis.com/x/o/y.jpg?alt=media');
  ok('optimize: tupu hurudi tupu', optimizeImageUrl('') === '');
  ok('optimize: hakuna ujenzi wa URL kwa kubahatisha (hakuna /upload/ hakuna mabadiliko)',
    optimizeImageUrl('https://res.cloudinary.com/demo/image/no-upload-path.jpg')
      === 'https://res.cloudinary.com/demo/image/no-upload-path.jpg');
}

/* ================= G. imageUrlForUi (njia ya UI) ========================== */

{
  const a = imageUrlForUi({ image: 'https://example.com/a.jpg' });
  ok('ui: picha ipo -> inarudi URL', a.url === 'https://example.com/a.jpg' && a.isPlaceholder === false);

  const b = imageUrlForUi({});
  ok('ui: hakuna picha -> placeholder ndani', b.isPlaceholder === true && b.kind === 'placeholder');
  ok('ui: placeholder ni data URI', /^data:image\/svg\+xml/.test(b.url));

  const c = imageUrlForUi({ image: 'https://via.placeholder.com/150' });
  ok('ui: via.placeholder (imefungwa) -> placeholder ndani',
    c.isPlaceholder === true && c.kind === 'placeholder');

  const d = imageUrlForUi({ image: 'https://example.com/a.jpg' }, { w: 300, h: 300 });
  ok('ui: ukubwa hutumika', d.url === 'https://example.com/a.jpg');

  const e = imageUrlForUi(null);
  ok('ui: null haitoi hitilafu', e.isPlaceholder === true);

  const f = imageUrlForUi({}, { fallback: 'https://example.com/fb.jpg' });
  ok('ui: fallback hutumiwa', f.url === 'https://example.com/fb.jpg');
}

/* ================= H. avatari (avatar fields) ============================= */

{
  ok('avatar: `photoURL` hushinda',
    resolveAvatarUrl({ photoURL: 'https://a/p.jpg', image: 'https://a/i.jpg' }).url === 'https://a/p.jpg');
  ok('avatar: `avatarUrl` hupatikana',
    resolveAvatarUrl({ avatarUrl: 'https://a/av.jpg' }).url === 'https://a/av.jpg');
  ok('avatar: `image` ni ya mwisho (si ya kwanza)',
    resolveAvatarUrl({ image: 'https://a/i.jpg' }).url === 'https://a/i.jpg');
  ok('avatar: hakuna -> tupu', resolveAvatarUrl({}).url === '');
}

/* ================= I. orodha ya picha (gallery) =========================== */

{
  const g = imageList({ image: 'https://a/1.jpg', images: ['https://a/2.jpg', 'https://a/1.jpg'] });
  ok('list: hukusanya picha zote', g.urls.length === 2, JSON.stringify(g.urls));
  ok('list: hakuna kurudia (dedupe)', g.urls.indexOf('https://a/1.jpg') === g.urls.lastIndexOf('https://a/1.jpg'));
  ok('list: majina ya uwanja hutumwa pamoja', g.fields.length === g.urls.length);

  ok('list: null haitoi hitilafu', imageList(null).urls.length === 0);
  ok('list: rekodi tupu -> orodha tupu', imageList({}).urls.length === 0);
}

/* ================= J. placeholder ======================================== */

{
  const uri = placeholderDataUri();
  ok('placeholder: ni data URI', /^data:image\/svg\+xml/.test(uri));
  ok('placeholder: ina SOKOHAI', uri.indexOf('SOKOHAI') !== -1);
  ok('placeholder: isPlaceholderUrl inatambua',
    isPlaceholderUrl(uri) === true && isPlaceholderUrl('https://example.com/a.jpg') === false);
}

/* ================= K. ulinganifu: moja kwa moja dhidi ya UI =============== */

{
  // Rekodi yenye picha mbili tofauti katika uwanja tofauti — lazima kila
  // njiaipe URL MOJA. Hii ndiyo kasoro ya awali (kila uso ulichagua tofauti).
  const rec = { image: 'https://a/first.jpg', images: ['https://a/second.jpg'] };
  const viaResolver = resolveImageUrl(rec).url;
  const viaUi = imageUrlForUi(rec).url;
  const viaList = imageList(rec).urls[0];
  ok('consistent: resolver, UI na orodha wanatoa URL MOJA',
    viaResolver === viaUi && viaResolver === viaList,
    [viaResolver, viaUi, viaList].join(' | '));

  // Rekodi ya zamani yenye `imagesArray` pekee.
  const legacy = { imagesArray: ['https://a/legacy.jpg'] };
  ok('consistent: rekodi ya zamani inaonekana kwa njia zote',
    resolveImageUrl(legacy).url === imageUrlForUi(legacy).url &&
    imageList(legacy).urls[0] === 'https://a/legacy.jpg');

  // Rekodi isiyo na picha kabisa — lazima UIipe placeholder, si tupu.
  ok('consistent: rekodi bila picha hainaweza kutoa src tupu',
    imageUrlForUi({}).url.length > 0);
}

console.log('\nIMAGE RESOLVER: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
