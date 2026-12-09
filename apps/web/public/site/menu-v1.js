// The public header's phone menu (details.menu) closes by itself when the
// visitor picks a link in it, scrolls, presses Escape or taps outside it.
// Without this file the menu still opens and closes with its button (decision 0029).
(() => {
  const menu = document.querySelector('details.menu');
  if (!menu) return;
  const summary = menu.querySelector('summary');
  let openedAt = window.scrollY;

  const close = () => {
    if (menu.open) menu.open = false;
  };

  // Close straight away when a link in the menu is chosen. Closing before the
  // browser starts the jump restores scroll-padding-top to 84px, so a jump to
  // #pricing lands the heading just under the header, with the menu closed.
  menu.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('.menu-panel a') : null;
    if (link) close();
  });

  menu.addEventListener('toggle', () => {
    openedAt = window.scrollY;
  });

  // A scroll with the menu open closes it. Small moves (rubber-banding) are ignored.
  window.addEventListener(
    'scroll',
    () => {
      if (menu.open && Math.abs(window.scrollY - openedAt) > 24) close();
    },
    { passive: true },
  );

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      close();
      summary.focus();
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (menu.open && event.target instanceof Node && !menu.contains(event.target)) close();
  });
})();
