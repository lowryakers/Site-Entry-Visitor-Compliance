// The diagnostic video page (/video-check, /video-check-nocsp). For each card,
// a live log of its <video>'s media events with milliseconds since page load,
// and at the top the user agent and every CSP violation. Card 5 gets its file
// the way video-v7.js does: matchMedia, then video.src. Temporary.
(() => {
  const t = () => Math.round(performance.now());
  const ua = document.getElementById('ua');
  if (ua) ua.textContent = navigator.userAgent;

  const violations = document.getElementById('violations');
  let first = true;
  document.addEventListener('securitypolicyviolation', (e) => {
    if (!violations) return;
    if (first) violations.replaceChildren();
    first = false;
    const li = document.createElement('li');
    li.textContent =
      t() +
      ' ms · violated ' +
      e.violatedDirective +
      ' · effective ' +
      e.effectiveDirective +
      ' · blocked ' +
      (e.blockedURI || '(none)') +
      ' · source ' +
      (e.sourceFile || '(none)');
    violations.append(li);
  });

  const EVENTS = [
    'loadstart',
    'loadedmetadata',
    'canplay',
    'playing',
    'stalled',
    'suspend',
    'abort',
    'emptied',
    'error',
  ];
  for (const card of document.querySelectorAll('.card')) {
    const video = card.querySelector('video');
    const log = card.querySelector('.log');
    if (!video || !log) continue;
    const write = (text, kind) => {
      const li = document.createElement('li');
      li.textContent = t() + ' ms ' + text;
      if (kind) li.className = kind;
      log.append(li);
    };
    const state = () =>
      'ns' +
      String(video.networkState) +
      ' rs' +
      String(video.readyState) +
      ' · ' +
      (video.currentSrc ? video.currentSrc.split('/').pop() : '(no currentSrc)');
    for (const name of EVENTS) {
      video.addEventListener(name, () => {
        if (name === 'error') {
          const err = video.error;
          write(
            'error · code ' +
              (err ? String(err.code) : '?') +
              ' · ' +
              (err && err.message ? err.message : '(no message)') +
              ' · ' +
              state(),
            'bad',
          );
        } else {
          write(name + ' · ' + state(), name === 'playing' || name === 'canplay' ? 'good' : '');
        }
      });
    }
    if (video.hasAttribute('data-set-src')) {
      const tall = window.matchMedia('(max-width:640px)').matches;
      const chosen = (tall ? video.dataset.srcTall : video.dataset.srcWide) || '';
      write('script sets src = ' + chosen.split('/').pop() + (tall ? ' (tall)' : ' (wide)'));
      if (chosen && !video.getAttribute('src')) video.src = chosen;
    }
    // Card 9: the tracks are added once metadata has loaded, as video-v8.js does.
    if (video.hasAttribute('data-add-tracks')) {
      video.addEventListener(
        'loadedmetadata',
        () => {
          for (const [language, label] of [
            ['en', 'English'],
            ['es', 'Español'],
          ]) {
            const track = document.createElement('track');
            track.kind = 'captions';
            track.srclang = language;
            track.label = label;
            track.src = video.dataset[language === 'en' ? 'trackEn' : 'trackEs'] || '';
            if (language === 'en') track.default = true;
            video.append(track);
            track.track.mode = language === 'en' ? 'showing' : 'disabled';
          }
          write('script added the en and es tracks · ' + state());
        },
        { once: true },
      );
    }
    // Every track's own load result, so a caption file that fails shows here.
    video.addEventListener('loadedmetadata', () => {
      for (const t of video.querySelectorAll('track')) {
        t.addEventListener('load', () => write('track ' + t.srclang + ' loaded'), { once: true });
        t.addEventListener('error', () => write('track ' + t.srclang + ' error', 'bad'), {
          once: true,
        });
      }
    });
    write('watching · ' + state());
  }
})();
