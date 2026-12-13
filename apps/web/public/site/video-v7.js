// "See how it works" (decisions 0050, 0059, 0061; version 7). The <video> has native
// controls and no <source> children. This script picks its file once, before
// anything loads: the tall one on a screen up to 640px wide, the wide one
// otherwise (data-src-tall, data-src-wide), and sets video.src. The visitor's
// own tap on the native play control starts it: no script calls play().
//
// It also watches. If the video fails (a media error), never gets a source
// (still nothing 3 s after load), or a press of play has not started it 8 s
// later, it shows a link to the chosen file in the live region below the
// player, with a short code saying why (also on the player as
// data-start-error), so a visitor can report it. It hides the link if the
// video starts late, and never reacts to an abort.
(() => {
  const video = document.querySelector('video.how-video');
  const status = document.querySelector('.how-status');
  if (!video || !status) return;
  const player = video.closest('.how-player') || video.parentElement;
  const es = (document.documentElement.lang || 'en').toLowerCase().startsWith('es');
  const text = (key) => status.dataset[key + (es ? 'Es' : 'En')] || '';

  // One file, chosen once. Version 5's <source media> made an iPhone report
  // "no source" while it was still loading the tall file.
  const tall = window.matchMedia('(max-width:640px)').matches;
  const chosen = (tall ? video.dataset.srcTall : video.dataset.srcWide) || '';
  if (chosen && !video.getAttribute('src')) video.src = chosen;

  let watchdog = 0;
  /**
   * The code a visitor can report, with the browser's own reason: "media-error-4
   * · <Safari's message, 80 characters at most> · ns3 rs0 · how-it-works-tall-v6.mp4".
   */
  const detail = (kind) => {
    const parts = [kind];
    const message = video.error && video.error.message ? video.error.message.trim() : '';
    if (message) parts.push(message.slice(0, 80));
    parts.push('ns' + String(video.networkState) + ' rs' + String(video.readyState));
    const file = (video.currentSrc || chosen).split('/').pop() || '';
    if (file) parts.push(file);
    return parts.join(' · ');
  };
  const show = (kind) => {
    const reason = detail(kind);
    window.clearTimeout(watchdog);
    player.dataset.startError = reason;
    // eslint-disable-next-line no-console
    console.warn('See how it works: the video did not start.', reason);
    const note = document.createElement('p');
    note.textContent = text('failed');
    const link = document.createElement('a');
    link.href = chosen;
    link.textContent = text('open');
    const code = document.createElement('small');
    code.textContent = text('code') + ' ' + reason;
    status.replaceChildren(note, link, code);
  };
  const started = () => {
    window.clearTimeout(watchdog);
    if (status.firstChild) status.replaceChildren();
    delete player.dataset.startError;
  };

  video.addEventListener('playing', started);
  video.addEventListener('timeupdate', () => {
    if (video.currentTime > 0.2) started();
  });
  video.addEventListener('play', () => {
    window.clearTimeout(watchdog);
    const from = video.currentTime;
    watchdog = window.setTimeout(() => {
      if (!(video.currentTime > from + 0.2)) show('stalled');
    }, 8000);
  });
  // The video's own error only: with no <source> children there is nothing
  // else to hear from.
  video.addEventListener('error', () => {
    if (video.error) show('media-error-' + String(video.error.code));
  });
  // A source that never arrived. Only once things have settled, and only when
  // the player has truly nothing: no data, and an error or no source at all.
  window.setTimeout(() => {
    if (
      !player.dataset.startError &&
      video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE &&
      video.readyState === 0 &&
      (video.error || !video.currentSrc)
    )
      show('no-source');
  }, 3000);
})();
