// The front page's motion, v2 (decision 0114, addendum 2026-12-29): classes
// only; home.ts moves things with translate, scale and stroke-dashoffset,
// never opacity or blur. With reduced motion this file changes nothing.
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver)
    return;
  const root = document.documentElement;
  const ease = 'cubic-bezier(0.22,1,0.36,1)';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const items = $$(
    'main h2.display,.lvl,.stakes li,.facts li,.how-grid .step,.how-player,.tile.ind,.panel,.plan,.price-facts>div',
  );
  const settle = (el, ms) =>
    setTimeout(() => {
      el.style.removeProperty('--i');
      el.classList.add('is-settled');
    }, ms);
  const show = (el, i = -1) => {
    if (i < 0) el.classList.add('is-settled');
    else {
      el.style.setProperty('--i', String(i));
      settle(el, 900 + i * 65);
    }
    el.classList.add('is-visible');
  };
  const inView = (el, at = 0.92) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top < innerHeight * at && r.bottom > 0;
  };
  for (const el of items) if (inView(el)) show(el);
  const wide = matchMedia('(min-width: 768px)');
  const hero = $('.hero');
  const stage = $('.hero .stage');
  const sig = $('.hero .sig');
  const path = $('.hero .sig path');
  const chapters = $$('section.story.on-dark,section.closer.on-dark');
  for (const c of chapters)
    if (c.getBoundingClientRect().top < innerHeight * 0.32) c.classList.add('chapter-flat');
  // The entrance only at the top, and only if nothing is painted yet.
  if (scrollY < 120 && !performance.getEntriesByName('first-contentful-paint').length)
    root.classList.add('hero-in');
  if (path) sig.style.setProperty('--sig-len', String(Math.ceil(path.getTotalLength())));
  // A signature on screen and painted stays drawn: it never jumps back.
  if (sig && !root.classList.contains('hero-in') && inView(sig, 1)) sig.classList.add('sig-on');
  root.classList.add('motion-on');

  let heard = false;
  const io = new IntersectionObserver(
    (entries) => {
      heard = true;
      const seen = new Map();
      for (const e of entries)
        if (e.isIntersecting) {
          io.unobserve(e.target);
          if (e.target === sig) {
            requestAnimationFrame(() => sig.classList.add('sig-on'));
            continue;
          }
          const n = seen.get(e.target.parentNode) ?? 0;
          seen.set(e.target.parentNode, n + 1);
          show(e.target, Math.min(n, 4));
        }
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  for (const el of items) if (!el.classList.contains('is-visible')) io.observe(el);
  if (sig && !sig.classList.contains('sig-on')) io.observe(sig);
  // If the observer has said nothing in 2.5s, it never will: show everything.
  setTimeout(() => {
    if (heard) return;
    io.disconnect();
    items.forEach((el) => show(el));
    sig?.classList.add('sig-on');
  }, 2500);

  const header = $('header.top');
  let queued = false;
  const frame = () => {
    queued = false;
    header?.classList.toggle('nav-scrolled', scrollY > 80);
    for (const c of chapters)
      if (c.getBoundingClientRect().top < innerHeight * 0.32) c.classList.add('chapter-flat');
    if (!stage || !hero) return;
    const on = wide.matches;
    stage.classList.toggle('par', on);
    if (on) {
      const p = Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / hero.offsetHeight));
      stage.style.setProperty('--par', p.toFixed(3));
    } else stage.style.removeProperty('--par');
  };
  const queue = () => {
    if (!queued) requestAnimationFrame(frame);
    queued = true;
  };
  addEventListener('scroll', queue, { passive: true });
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
      const from = d.offsetHeight;
      for (const a of d.getAnimations()) a.cancel();
      d.open = true;
      const s = d.querySelector('summary');
      const to = open ? d.offsetHeight : s.offsetHeight + d.offsetHeight - d.clientHeight;
      d.classList.add('is-moving');
      const a = d.animate({ height: [`${from}px`, `${to}px`] }, { duration: 320, easing: ease });
      a.onfinish = () => {
        d.open = open;
        want.delete(d);
        d.classList.remove('is-moving');
        a.cancel();
      };
    };
    for (const d of $$(rows))
      d.querySelector('summary')?.addEventListener('click', (e) => {
        e.preventDefault();
        run(d, !(want.get(d) ?? d.open));
      });
  }

  // A link into a row opens it at once, so the jump lands true.
  const instant = (hash) => {
    const d =
      hash.length > 1 && document.getElementById(decodeURIComponent(hash.slice(1)))?.closest(rows);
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

  // A back or forward step glides the other way (pages.ts).
  const back = (e) => {
    const t = (e.activation ?? window.navigation?.activation)?.navigationType === 'traverse';
    root.classList.toggle('vt-back', t);
    if (t) e.viewTransition?.types?.add('back');
  };
  addEventListener('pageswap', back);
  addEventListener('pagereveal', back);
})();
