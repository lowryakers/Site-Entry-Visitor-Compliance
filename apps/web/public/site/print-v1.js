// The poster maker's Print button (decision 0053). Without this file the
// button stays hidden and the page says to use the browser's Print command.
(() => {
  const button = document.querySelector('button[data-print]');
  if (!button) return;
  button.hidden = false;
  const hint = document.querySelector('[data-print-hint]');
  if (hint) hint.hidden = true;
  button.addEventListener('click', () => {
    window.print();
  });
})();
