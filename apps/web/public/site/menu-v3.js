// The public header's phone menu (details.menu) closes by itself when the
// visitor picks a link in it, scrolls, presses Escape or taps outside it, and its
// button says whether it is open (aria-expanded, decision 0117). Without this
// file the menu still opens and closes with its button (decision 0029).
//
// Version 3: it fades as it closes. A tap outside or Escape fades the panel out
// and lifts it 8px (220ms, ease-out, the .menu-closing rules) before it closes;
// Escape then puts focus back on the button. A scroll fades it with the page:
// fully gone, and closed, 120px from where it opened, and back if the visitor
// scrolls back first. A link still closes it at once, so the jump lands under
// the header. With reduced motion everything closes at once. The tap that
// starts a fade, and any tap during it, never reaches the page underneath.
(() => {
  const menu = document.querySelector('details.menu');
  if (!menu) return;
  const summary = menu.querySelector('summary');
  const panel = menu.querySelector('.menu-panel');
  if (!summary || !panel) return;
  const FADE_MS = 220;
  const SCROLL_FADE_PX = 120;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let openedAt = window.scrollY;
  let fading = null; // the timer of a fade under way
  let swallowUntil = 0; // a click before then follows a tap outside: dropped

  const setExpanded = (open) => summary.setAttribute('aria-expanded', String(open));
  setExpanded(menu.open);

  const clearFade = () => {
    if (fading !== null) clearTimeout(fading);
    fading = null;
    menu.classList.remove('menu-closing');
    panel.style.removeProperty('opacity');
  };

  /** Close now, with no fade. */
  const close = () => {
    clearFade();
    if (menu.open) menu.open = false;
    setExpanded(false);
  };

  /** Fade out, then close; at once with reduced motion. */
  const fadeClose = (then) => {
    if (!menu.open || fading !== null) return;
    setExpanded(false);
    if (reduced.matches) {
      close();
      if (then) then();
      return;
    }
    panel.style.removeProperty('opacity');
    menu.classList.add('menu-closing');
    fading = setTimeout(() => {
      fading = null;
      close();
      if (then) then();
    }, FADE_MS);
  };

  // Close straight away when a link in the menu is chosen. Closing before the
  // browser starts the jump restores scroll-padding-top to 84px, so a jump to
  // #pricing or #how-it-works lands the heading just under the header.
  menu.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.menu-panel a')) close();
    // The button during a fade reads "closed" (aria-expanded): a tap opens it again.
    else if (fading !== null && target?.closest('summary')) {
      event.preventDefault();
      clearFade();
      setExpanded(true);
      openedAt = window.scrollY;
    }
  });

  // Follow the open attribute itself, not the toggle event: that event comes
  // later, a task after the change (even after the next key press), and would
  // undo a fade that has just begun.
  new MutationObserver((records) => {
    for (const record of records) {
      const wasOpen = record.oldValue !== null;
      if (menu.open && !wasOpen) {
        clearFade();
        openedAt = window.scrollY;
      }
      if (!menu.open) clearFade();
    }
    if (fading === null) setExpanded(menu.open);
  }).observe(menu, { attributes: true, attributeFilter: ['open'], attributeOldValue: true });

  // A scroll with the menu open fades it with the distance scrolled, and closes
  // it at 120px. Scrolling back before then brings it back.
  window.addEventListener(
    'scroll',
    () => {
      if (!menu.open || fading !== null) return;
      const moved = Math.abs(window.scrollY - openedAt);
      if (reduced.matches) {
        // Small moves (rubber-banding) are ignored.
        if (moved > 24) close();
        return;
      }
      if (moved >= SCROLL_FADE_PX) close();
      else if (moved > 0) panel.style.opacity = String(1 - moved / SCROLL_FADE_PX);
      else panel.style.removeProperty('opacity');
    },
    { passive: true },
  );

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) fadeClose(() => summary.focus());
  });

  // A tap outside the open menu, or anywhere during its fade (the fading panel
  // lets taps through), only closes it: the click it makes is dropped.
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!menu.open || !(event.target instanceof Node)) return;
      const inside = menu.contains(event.target);
      // Inside the open menu, or on its button during a fade (which reopens it).
      if (inside && (fading === null || summary.contains(event.target))) return;
      swallowUntil = performance.now() + 1000;
      fadeClose();
    },
    true,
  );
  // A tap that turns into a scroll makes no click: forget it.
  document.addEventListener('pointercancel', () => {
    swallowUntil = 0;
  });
  document.addEventListener(
    'click',
    (event) => {
      if (performance.now() >= swallowUntil) return;
      swallowUntil = 0;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
})();
