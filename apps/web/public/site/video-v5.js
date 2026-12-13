// "See how it works" (decision 0050). The player is plain HTML: one <video>
// with native controls and two <source>s picked by a media query, so the
// browser itself fetches one shape and the visitor's own tap on the native
// play control starts it. No script calls play(). This script only watches:
// if the video fails (a media error, or no source it can use) or a press of
// play has not started it 8 s later, it shows a link to open the file itself
// in the live region below the player, with a short code saying why (also on
// the player as data-start-error), so a visitor can report it. It hides the
// link if the video starts late, and never reacts to an abort.
(() => {
  const video = document.querySelector('video.how-video');
  const status = document.querySelector('.how-status');
  if (!video || !status) return;
  const player = video.closest('.how-player') || video.parentElement;
  const es = (document.documentElement.lang || 'en').toLowerCase().startsWith('es');
  const text = (key) => status.dataset[key + (es ? 'Es' : 'En')] || '';
  let watchdog = 0;

  const show = (reason) => {
    window.clearTimeout(watchdog);
    player.dataset.startError = reason;
    // eslint-disable-next-line no-console
    console.warn('See how it works: the video did not start.', reason);
    const first = video.querySelector('source');
    const note = document.createElement('p');
    note.textContent = text('failed');
    const link = document.createElement('a');
    link.href = video.currentSrc || (first && first.src) || '';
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
      if (!(video.currentTime > from + 0.2))
        show('stalled-rs' + String(video.readyState) + '-ns' + String(video.networkState));
    }, 8000);
  });
  // <source> errors do not bubble, so listen in the capture phase.
  video.addEventListener(
    'error',
    (event) => {
      if (event.target === video && video.error) {
        show('media-error-' + String(video.error.code));
        return;
      }
      window.setTimeout(() => {
        if (video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) show('no-source');
      }, 0);
    },
    true,
  );
  // It may have failed before this script ran (a fast 404). An error shows at
  // once. "No source" is checked again after a moment, since the player also
  // reports it for an instant while it is still choosing a source.
  if (video.error) show('media-error-' + String(video.error.code));
  else
    window.setTimeout(() => {
      if (
        !player.dataset.startError &&
        video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE &&
        video.readyState === 0
      )
        show('no-source');
    }, 1500);
})();
