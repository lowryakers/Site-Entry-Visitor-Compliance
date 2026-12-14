// The front page's industry cards (decision 0046): one open at a time. Each
// card's heading becomes a button that opens its card; a tap anywhere on a
// card does the same. Without this file the page reads as it always did.
(() => {
  const root = document.querySelector('[data-industries]');
  if (!root) return;
  const cards = [...root.querySelectorAll('.ind')];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const buttons = cards.map((card) => {
    const heading = card.querySelector('.ind-h');
    const panel = card.querySelector('.ind-panel');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ind-btn';
    button.setAttribute('aria-controls', panel.id);
    button.setAttribute('aria-expanded', String(card.classList.contains('is-active')));
    button.append(...heading.childNodes);
    heading.append(button);
    button.addEventListener('click', () => open(card));
    return button;
  });

  const open = (card) => {
    if (card.classList.contains('is-active')) return;
    const swap = () => {
      cards.forEach((c, i) => {
        const on = c === card;
        c.classList.toggle('is-active', on);
        buttons[i].setAttribute('aria-expanded', String(on));
        c.querySelector('.ind-panel').hidden = !on;
      });
    };
    if (document.startViewTransition && !still.matches) document.startViewTransition(swap);
    else swap();
  };
})();
