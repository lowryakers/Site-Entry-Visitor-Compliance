// "See how it works" (decision 0050): a play button over the poster. On a
// press, the player gets the one file that fits this screen and plays it, with
// sound. Everything happens in the press itself, as iOS Safari needs: src is
// set directly (no <source>, no load()), then play(). If the browser still
// refuses sound, it plays muted (the captions are on screen). If it has not
// started 5 s after the press, or fails, the player offers a link to open the
// file itself. The page names no file before the press, so no browser fetches
// a video before play or the other shape at all. Without this script, the
// page's <noscript> player has the wide file.
(() => {
  const video = document.querySelector('video.how-video[data-wide]');
  if (!video) return;
  const language = (document.documentElement.lang || 'en').toLowerCase().startsWith('es')
    ? 'es'
    : 'en';
  const text = (key) => video.dataset[key + (language === 'es' ? 'Es' : 'En')] || '';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'how-play';
  button.setAttribute('aria-label', text('play'));

  let src = '';
  let watchdog = 0;
  let shown = false;
  const fallback = (reason, error) => {
    window.clearTimeout(watchdog);
    // The one console line on the public site: why a visitor's video did not start.
    // eslint-disable-next-line no-console
    console.warn('See how it works: the video did not start.', {
      reason,
      name: error && error.name,
      message: error && error.message,
      code: video.error && video.error.code,
      readyState: video.readyState,
      networkState: video.networkState,
    });
    if (shown) return;
    shown = true;
    const box = document.createElement('div');
    box.className = 'how-fallback';
    const note = document.createElement('p');
    note.textContent = text('failed');
    const link = document.createElement('a');
    link.href = src;
    link.target = '_self';
    link.textContent = text('open');
    box.append(note, link);
    video.parentElement.append(box);
  };
  const failed = (error) => {
    if (error && error.name === 'AbortError') return;
    fallback('play() was refused', error);
  };

  video.addEventListener('playing', () => window.clearTimeout(watchdog));
  video.addEventListener('error', () => {
    if (src) fallback('the video failed to load');
  });

  button.addEventListener(
    'click',
    () => {
      src = window.matchMedia('(max-width:640px)').matches
        ? video.dataset.tall
        : video.dataset.wide;
      video.playsInline = true;
      video.preload = 'auto';
      video.muted = false;
      video.src = src;
      video.hidden = false;
      button.remove();
      watchdog = window.setTimeout(() => {
        if (!(video.currentTime > 0.1)) fallback('not playing 5 s after the press');
      }, 5000);
      video.play().catch((error) => {
        if (error && error.name === 'NotAllowedError') {
          video.muted = true;
          video.play().catch(failed);
        } else failed(error);
      });
    },
    { once: true },
  );
  video.parentElement.append(button);
})();
