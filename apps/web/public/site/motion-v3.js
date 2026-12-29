// The front page's motion, v3 (decision 0114, addendum 2026-12-30): classes
// only; home.ts moves things with translate, scale and stroke-dashoffset,
// never opacity or blur. Loaded in <head> without defer, so the hero's
// entrance is set before the first paint (an iPhone paints before deferred
// scripts run). With reduced motion this file changes nothing.
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver)
    return;
  const root = document.documentElement;
  const fcp = () => performance.getEntriesByName('first-contentful-paint').length > 0;
  // At the top with nothing painted yet: the entrance plays from the first frame.
  // Everything a reveal hides starts below the first screen, so nothing jumps.
  if (!location.hash && scrollY < 120 && (document.readyState === 'loading' || !fcp()))
    root.classList.add('hero-in', 'motion-on');

  const start = () => {
    const ease = 'cubic-bezier(0.22,1,0.36,1)';
    const $ = (s) => document.querySelector(s);
    const $$ = (s) => [...document.querySelectorAll(s)];
    const items = $$(
      'main h2.display,.lvl,.stakes li,.facts li,.how-grid .step,.how-player,.tile.ind,.panel,.plan,.price-facts>div',
    );
    const pending = new Set(items);
    const show = (el, i = -1) => {
      if (!pending.delete(el)) return;
      io.unobserve(el);
      if (i < 0) {
        // At once, never moved: no transition for this change.
        el.style.transition = 'none';
        el.classList.add('is-visible', 'is-settled');
        void el.offsetWidth;
        el.style.transition = '';
        return;
      }
      el.style.setProperty('--i', String(i));
      el.classList.add('is-visible');
      setTimeout(
        () => {
          el.style.removeProperty('--i');
          el.classList.add('is-settled');
        },
        2000 + i * 100,
      );
    };
    // Revealed once its top is above 78% of the screen.
    const LINE = 0.78;
    const box = (el) => el.getClientRects().length > 0 && el.getBoundingClientRect();
    let heard = false;
    const io = new IntersectionObserver(
      (entries) => {
        heard = true;
        const seen = new Map();
        for (const e of entries)
          if (e.isIntersecting) {
            const n = seen.get(e.target.parentNode) ?? 0;
            seen.set(e.target.parentNode, n + 1);
            show(e.target, Math.min(n, 4));
          }
      },
      { rootMargin: '0px 0px -22% 0px' },
    );
    for (const el of items) {
      const r = box(el);
      if (r && r.top < innerHeight * LINE && r.bottom > 0) show(el);
    }
    for (const el of pending) io.observe(el);

    const wide = matchMedia('(min-width: 768px)');
    const hero = $('.hero');
    const stage = $('.hero .stage');
    const sig = $('.hero .sig');
    const path = $('.hero .sig path');
    const chapters = $$('section.story.on-dark,section.closer.on-dark');
    const flatten = () => {
      for (const c of chapters)
        if (c.getBoundingClientRect().top < innerHeight * 0.32) c.classList.add('chapter-flat');
    };
    flatten();
    const draw = () => sig?.classList.add('sig-on');
    if (sig && path) {
      sig.style.setProperty('--sig-len', String(Math.ceil(path.getTotalLength())));
      const r = sig.getBoundingClientRect();
      // A signature on screen and painted stays drawn: it never jumps back.
      if (fcp() && !root.classList.contains('hero-in') && r.top >= 0 && r.bottom <= innerHeight)
        draw();
      // Below the first screen (a phone): no entrance delay once scrolled to.
      if (r.top >= innerHeight) sig.style.setProperty('--sig-delay', '0ms');
      // Drawn once the whole box is on screen, above 92% of it.
      const sio = new IntersectionObserver(
        ([e]) => {
          if (!e?.isIntersecting || e.intersectionRatio < 1) return;
          sio.disconnect();
          requestAnimationFrame(draw);
        },
        { rootMargin: '0px 0px -8% 0px', threshold: 1 },
      );
      if (!sig.classList.contains('sig-on')) sio.observe(sig);
    }
    root.classList.add('motion-on');
    // If the observer has said nothing in 2.5s, it never will: show everything.
    setTimeout(() => {
      if (heard) return;
      for (const el of [...pending]) show(el);
      draw();
    }, 2500);

    const header = $('header.top');
    let queued = false;
    const frame = () => {
      queued = false;
      header?.classList.toggle('nav-scrolled', scrollY > 80);
      flatten();
      // Nothing stays unrevealed: passed at once, at the line, or at the page's end.
      const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
      for (const el of [...pending]) {
        const r = box(el);
        if (!r) continue;
        if (r.bottom <= 0) show(el);
        else if (r.top < innerHeight * LINE || (end && r.top < innerHeight)) show(el, 0);
      }
      if (sig && !sig.classList.contains('sig-on') && sig.getBoundingClientRect().bottom <= 0)
        draw();
      if (!stage || !hero) return;
      const on = wide.matches;
      stage.classList.toggle('par', on);
      if (on) {
        const p = Math.min(1, Math.max(0, (scrollY - hero.offsetTop) / hero.offsetHeight));
        stage.style.setProperty('--par', p.toFixed(3));
      } else stage.style.removeProperty('--par');
    };
    const queue = () => {
      if (!queued) requestAnimationFrame(frame);
      queued = true;
    };
    addEventListener('scroll', queue, { passive: true });
    addEventListener('resize', queue);
    wide.addEventListener('change', queue);
    frame();

    // An industry card's sample settles 8px as it opens (never on arrival).
    const ind = new MutationObserver((list) => {
      for (const m of list)
        if (!m.target.hidden)
          m.target.animate({ translate: ['0 8px', 'none'] }, { duration: 260, easing: ease });
    });
    for (const p of $$('.ind-panel')) ind.observe(p, { attributeFilter: ['hidden'] });

    // FAQ rows: to their height where CSS cannot; Escape closes the focused one.
    const rows = 'details.faq,details.fine-row';
    const want = new WeakMap();
    let run = (d, open) => {
      d.open = open;
    };
    if (!CSS.supports('interpolate-size', 'allow-keywords')) {
      run = (d, open) => {
        want.set(d, open);
        // The height as drawn now, then a clean measure of where it goes.
        const from = d.offsetHeight;
        for (const a of d.getAnimations()) a.cancel();
        d.classList.remove('is-moving');
        d.classList.toggle('is-closing', !open);
        d.open = true;
        const s = d.querySelector('summary');
        const to = open ? d.offsetHeight : s.offsetHeight + d.offsetHeight - d.clientHeight;
        d.classList.add('is-moving');
        const a = d.animate(
          { height: [`${from}px`, `${to}px`] },
          { duration: 400, easing: 'cubic-bezier(0.4,0,0.2,1)' },
        );
        a.onfinish = () => {
          d.open = open;
          want.delete(d);
          d.classList.remove('is-moving', 'is-closing');
          a.cancel();
        };
      };
      for (const d of $$(rows))
        d.querySelector('summary')?.addEventListener('click', (e) => {
          e.preventDefault();
          run(d, !(want.get(d) ?? d.open));
        });
    }

    // A jump lands true: its target, and what is in it, are revealed at once
    // (a waiting heading would rise 30px under the header after the jump),
    // and a row it is in opens at once.
    const instant = (hash) => {
      const t = hash.length > 1 && document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!t) return;
      for (const el of [...pending]) if (t.contains(el)) show(el);
      const d = t.closest(rows);
      if (!d) return;
      d.classList.add('instant');
      setTimeout(() => d.classList.remove('instant'), 600);
    };
    instant(location.hash);
    document.addEventListener(
      'click',
      (e) => {
        const a = e.target.closest?.('a[href*="#"]');
        if (a && a.pathname === location.pathname) instant(a.hash);
      },
      true,
    );

    document.addEventListener('keydown', (e) => {
      const d = e.key === 'Escape' && e.target.closest?.(rows);
      if (d?.open && want.get(d) !== false) {
        run(d, false);
        d.querySelector('summary')?.focus();
      }
    });
  };

  // A back or forward step glides the other way (pages.ts).
  const back = (e) => {
    const t = (e.activation ?? window.navigation?.activation)?.navigationType === 'traverse';
    root.classList.toggle('vt-back', t);
    if (t) e.viewTransition?.types?.add('back');
  };
  addEventListener('pageswap', back);
  addEventListener('pagereveal', back);

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
