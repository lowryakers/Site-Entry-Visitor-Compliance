// The front page's motion (decision 0114, addendum 2026-12-27): headings and
// product pictures sharpen and rise into place as they come into view, the
// hero's headline does once on arrival, and the header lifts off the page once
// it is scrolled. Nothing ever fades: every element is at full opacity
// throughout. With reduced motion this file changes nothing; without it, the
// page reads as it always did.
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver)
    return;
  const root = document.documentElement;
  const header = document.querySelector('header.top');
  const items = [
    ...document.querySelectorAll('main h2.display,.panel,.how-player,.stop-ui,.plan.rec'),
  ];
  const show = (el) => el.classList.add('is-visible');
  // What is on screen already is shown at once, never hidden and brought back.
  for (const el of items) {
    const r = el.getBoundingClientRect();
    if (r.height && r.top < innerHeight * 0.92 && r.bottom > 0) show(el);
  }
  // The headline only if the page has not been painted yet, so it never blurs again.
  if (!performance.getEntriesByName('first-contentful-paint').length) root.classList.add('hero-in');
  root.classList.add('motion-on');

  let heard = false;
  const io = new IntersectionObserver(
    (entries) => {
      heard = true;
      for (const e of entries)
        if (e.isIntersecting) {
          show(e.target);
          io.unobserve(e.target);
        }
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  for (const el of items) if (!el.classList.contains('is-visible')) io.observe(el);
  // If the observer has said nothing in 2.5s, it never will: show everything.
  setTimeout(() => {
    if (heard) return;
    io.disconnect();
    items.forEach(show);
  }, 2500);

  if (!header) return;
  const lift = () => header.classList.toggle('nav-scrolled', scrollY > 80);
  addEventListener('scroll', lift, { passive: true });
  lift();
})();
