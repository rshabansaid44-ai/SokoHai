/* ============================================================================
   SOKOHAI — 60) LAZY FEED (infinite scroll)  2026-11-04
   ----------------------------------------------------------------------------
   OMBI LA MTUMIAJI:
     "Mfumo wa 'Onyesha zaidi' uondolewe; badala yake iwe LAZY LOAD — bidhaa
      zinaonekana kadri anapokaribia kuscroll, sio mpaka abonye 'Onyesha tena'."

   NAMNA INAVYOFANYA KAZI:
     • `renderFeedUI` (00-bootstrap.js) sasa haichori kitufe; inaweka
       `<div data-skh-lazy>` mwisho wa gridi.
     • Moduli hii inaangalia sentinel hiyo kwa `IntersectionObserver`
       (rootMargin 900px) — ikikaribia skrini, inaita `skhFeedShowMore()`
       ambayo iongeza `skh.currentLimit` kisha kuchora upya kutoka cache.
     • Kabla ya kuongeza, sentinel inaonyesha spinner mdogo ("Inapakia…").
     • Hakuna vitufe vya "Onyesha zaidi" tena. Njia ya zamani (`skhFeedShowMore`)
       inabaki kama API kwa tests/compatibility — haionekani kwa mteja.
     • Sentinel huondolewa baada ya kurasa za server na matokeo yaliyopakiwa kuisha.
     • Fallback: kivinjari kisicho na IntersectionObserver → scroll listener.
   ============================================================================ */
import { skh } from './00-bootstrap.js';

(function () {
    'use strict';

    /* [LAZY 20 KWANZA 2026-12-28] OMBI LA MMILIKI: posts 20 za juu kwanza
       (Bidhaa/Huduma/Usafiri), kisha lazy-load inaendelea kila wakati
       mtumiaji anapovuta chini — ukurasa mpya wa posts 20 hupakiwa
       mtumiaji akiwa bado na ~900px ya maudhui mbele; ukurasa ukifika,
       observer hufyatuka upya (MutationObserver) na mzunguko unaendelea
       hadi posts zote zipatikane. Wakati ukurasa unapakuliwa, loading
       state ya splash (spinner kubwa + 'Inapakia bidhaa zaidi…') huonekana
       mwisho wa gridi + pill ya viewport — si nafasi tupu. */
    var ROOT_MARGIN = '900px 0px';
    var busy = false;
    var obs = null;
    var mo = null;
    var safetyTimer = null;

    function feed() { return document.getElementById('mainFeed'); }
    function sentinel() {
        var f = feed();
        return f ? f.querySelector('[data-skh-lazy]') : null;
    }
    function totalItems() {
        var arr = (window.skh && (skh._visibleFeedItems || skh.cachedItems)) || [];
        return arr.length;
    }

    /* ---------------------------------------------------------------- */
    function markLoading(on, forcePill) {
        var s = sentinel();
        if (s) s.classList.toggle('is-loading', !!on);
        /* [LOADING VISIBLE 2026-12-28] Pill iliyopigiliwa kwenye viewport:
           mtumiaji aliyescroll nyingi anaweza kuwa amezidi sentinel (iko
           chini ya fold) wakati ukurasa unafuata unapakuliwa — spinner ya
           sentinel haionekani. Pill hii inaonekana kila wakati fetch ya
           ukurasa wa tab inaendelea, na hutoweka inapomalizika. */
        var pill = document.getElementById('skhFeedLoadingPill');
        if (on) {
            var tabLoading = !!(skh._tabFeed && skh._tabFeed.active && skh._tabFeed.loading);
            /* forcePill: trigger ya tab tayari imeamua kupakia ukurasa mpya —
               pill inaonekana MARA MOJA (mtumiaji aone loading hata fetch
               ikimalizika haraka, kabla ya ukaguzi wa kwanza wa 420ms). */
            if (!tabLoading && !forcePill) { if (pill) pill.style.display = 'none'; return; }
            if (!pill) {
                pill = document.createElement('div');
                pill.id = 'skhFeedLoadingPill';
                pill.setAttribute('role', 'status');
                pill.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:96px;z-index:9998;display:flex;align-items:center;gap:8px;background:rgba(6,40,32,.92);color:#fff;font-size:12px;font-weight:700;padding:9px 16px;border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.28);pointer-events:none;';
                pill.innerHTML = '<span class="skh-lazy-spin" aria-hidden="true"></span><span>Inapakia bidhaa zaidi\u2026</span>';
                (document.body || document.documentElement).appendChild(pill);
            }
            pill.style.display = 'flex';
        } else if (pill) {
            pill.style.display = 'none';
        }
    }

    function finish() {
        var s = sentinel();
        if (s) s.remove();
        if (obs) { obs.disconnect(); obs = null; }
    }

    function trigger() {
        if (busy || (skh._tabFeed && skh._tabFeed.active && skh._tabFeed.loading)) return;
        var s = sentinel();
        if (!s) return;
        var before = Number(window.skh && skh.currentLimit) || 0;
        var generation = skh._feedGen;
        var total = totalItems();
        if (total && before >= total && !(skh._tabFeed && skh._tabFeed.active && skh._tabFeed.hasMore)) { finish(); return; }   // hakuna zaidi

        /* [TATIZO 3 - MAREKEBISHO] MIPAKA YA MARA KADI HAIONDOSHeki.
           Hapo awali kila hatua ilisubiri tu 1.8s. Ukosefu wa data ulikuwa na maana
           sentinel "Inapakia bidhaa zaidi…" inaendelea milele. Sasa hatua ya 3
           bila mabadiliko hufuta sentinel yenyewe (kadi zilizoonekana ni zao
           zote halisi) na haimwoni tena. */
        if (window.skh && (skh._lazyStall || 0) >= 3) { finish(); return; }

        busy = true;
        /* Tab (Bidhaa/Huduma/Usafiri) inapakia ukurasa halisi wa posts 20:
           pill inaonekana mara moja. Home hupakia kutoka cache papo hapo,
           hivyo pill haionekani (sentinel ya grid inatosha). */
        markLoading(true, !!(skh._tabFeed && skh._tabFeed.active));

        try {
            if (typeof window.skhFeedShowMore === 'function') window.skhFeedShowMore();
            else if (window.skh) { skh.currentLimit = before + 20; skh.loadMainFeed(skh.currentFeedCollection || 'all'); }
        } catch (e) { /* tafuta chini */ }

        /* Ukaguzi wa matokeo. [LOADING VISIBLE 2026-12-28] KABLA spinner
           ("Inapakia...") iliondolewa baada ya 420ms bila kujali fetch
           bado inaendelea — mtumiaji aliyescroll nyingi alifika mwisho wa
           grid bila kuona chochote. SASA: wakati fetch ya ukurasa bado
           inaendelea, is-loading hubaki (spinner + maandishi vinaonekana
           mwisho wa grid) hadi ukurasa ufike; ukaguzi hurudiwa kila
           300ms (hadi ~15s). */
        clearTimeout(safetyTimer);
        const checkLoading = function (attempts) {
            const stillLoading = !!(skh._tabFeed && skh._tabFeed.active && skh._tabFeed.loading);
            if (stillLoading && attempts < 50) {
                markLoading(true);
                safetyTimer = setTimeout(function () { checkLoading(attempts + 1); }, 300);
                return;
            }
            busy = false;
            if (generation !== skh._feedGen) { markLoading(false); arm(); return; }
            var after = Number(window.skh && skh.currentLimit) || 0;
            if (after <= before) {
                // Kikomo hakijakua. [TATIZO 3] Hii ndiyo hali ya HUDUMA:
                // rekodi 4 pekee zilizobakia baada ya filter, bila kitu cha kuongeza.
                // Hesabu hatua zisizo na matokeo; baada ya 3, futa sentinel.
                skh._lazyStall = (skh._lazyStall || 0) + 1;
                if (skh._lazyStall >= 3) { markLoading(false); finish(); return; }
                markLoading(false);
                arm();
                return;
            }
            skh._lazyStall = 0;
            markLoading(false);
            arm();
        };
        safetyTimer = setTimeout(function () { checkLoading(0); }, 420);
    }

    function arm() {
        var s = sentinel();
        if (!s) { if (obs) { obs.disconnect(); obs = null; } return; }

        if (typeof window.IntersectionObserver === 'function') {
            if (obs) obs.disconnect();
            obs = new window.IntersectionObserver(function (entries) {
                for (var i = 0; i < entries.length; i++) {
                    if (entries[i].isIntersecting) { trigger(); break; }
                }
            }, { root: null, rootMargin: ROOT_MARGIN, threshold: 0 });
            obs.observe(s);
        } else {
            // Fallback: skroli
            if (!window.__skhLazyScrollBound) {
                window.__skhLazyScrollBound = true;
                window.addEventListener('scroll', function () {
                    var el = sentinel();
                    if (!el) return;
                    var r = el.getBoundingClientRect();
                    if (r.top < (window.innerHeight + 900)) trigger();
                }, { passive: true });
            }
        }
    }

    /* Gridi inachorwa upya kila render — angalia mabadiliko na u-arm upya */
    function watchFeed() {
        var f = feed();
        if (!f || f.__skhLazyWatched) return nextTick();
        f.__skhLazyWatched = true;
        mo = new MutationObserver(function () { if (!busy) arm(); });
        mo.observe(f, { childList: true });
        arm();
    }

    function nextTick() {
        setTimeout(function () {
            var f = feed();
            if (!f) { setTimeout(nextTick, 800); return; }
            if (f.__skhLazyWatched) { arm(); return; }
            f.__skhLazyWatched = false;
            watchFeed();
        }, 600);
    }

    window.skhLazyFeedArm = arm;
    window.skhLazyFeedTrigger = trigger;
    window.skhLazyFeedIsBusy = function () { return busy; };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { nextTick(); setTimeout(nextTick, 1500); });
    } else {
        nextTick();
        setTimeout(nextTick, 1500);
    }
})();
