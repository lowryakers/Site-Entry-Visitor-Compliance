// "See how it works" (decisions 0050, 0059, 0061, 0062, 0118, 0128; version 11). The <video>
// has native controls and no <source> or <track> children. This script picks its file once, before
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
//
// Captions (version 8, decision 0062): a <track> in the HTML makes the video
// fail with error 4 on iOS 18.7, so the English and Spanish tracks
// (data-track-en, data-track-es) are added here once the video's metadata has
// loaded. On an English page none is on by default (the pictures carry a
// headline per shot, decision 0118); on a Spanish page the Spanish track is on
// (v9).
//
// A media error once the metadata had loaded (version 11, decision 0128): a
// weak signal mid-play (network error 2) is not the captions' fault. The
// tracks are taken off, the same file reloaded, and once its metadata is back
// the tracks go on again as they were (the person's choice, or the page's
// default) and the player is put back where it stopped, paused: the visitor's
// tap plays it again. A pending press of play is forgotten, so no "did not
// start" note follows the reload. It reloads again after each later error as
// long as the video moved on since the last reload. Only when a reload with
// the tracks fails again before the video moved at all (iOS 18.7's error with
// tracks, decision 0062) is it tried once more without them: the player then
// carries data-captions="off", the Captions button is hidden, and any note's
// code says "captions-off". A failure after that with no progress shows the note.
//
// The Captions button (v10, decision 0118), under the player: the native CC
// control differs between browsers and iPhone Safari's inline player has none,
// so this one turns the page language's track on and off. aria-pressed says
// whether any track is showing, also when the native control changed it.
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

  // The Captions button, hidden in the HTML so it never shows without this script.
  const cc = document.querySelector('.how-cc');
  const ccLabel = cc && cc.querySelector('.how-cc-label');
  if (cc && ccLabel)
    ccLabel.textContent = cc.dataset['captions' + (es ? 'Es' : 'En')] || ccLabel.textContent;
  // Whether captions should show: wanted before the tracks exist is applied once they do.
  let wanted = es;
  const showing = () => [...video.textTracks].some((t) => t.mode === 'showing');
  const syncButton = () => {
    if (cc) cc.setAttribute('aria-pressed', String(showing()));
  };
  const apply = () => {
    for (const t of video.textTracks)
      t.mode = wanted && t.language === (es ? 'es' : 'en') ? 'showing' : 'disabled';
    syncButton();
  };
  if (cc) {
    cc.hidden = false;
    cc.setAttribute('aria-pressed', String(wanted));
    // A <button>: Enter and Space press it.
    cc.addEventListener('click', () => {
      wanted = !(video.textTracks.length ? showing() : wanted);
      if (video.textTracks.length) apply();
      else cc.setAttribute('aria-pressed', String(wanted));
    });
  }
  video.textTracks.addEventListener('change', syncButton);

  let watchdog = 0;
  // Captions: added after each loadedmetadata (decision 0062), taken off for a
  // reload after a media error and added again once it is back. Off for good
  // (captionsOff) only once they stopped the video from playing at all.
  let tracksAdded = false;
  let captionsOff = false;
  // The track on by default: Spanish on a Spanish page; none on an English one.
  const onByDefault = es ? 'es' : '';
  const addTracks = () => {
    if (tracksAdded || captionsOff) return;
    tracksAdded = true;
    for (const [language, label] of [
      ['en', 'English'],
      ['es', 'Español'],
    ]) {
      const src = video.dataset[language === 'en' ? 'trackEn' : 'trackEs'];
      if (!src) continue;
      const track = document.createElement('track');
      track.kind = 'captions';
      track.srclang = language;
      track.label = label;
      track.src = src;
      if (language === onByDefault) track.default = true;
      video.append(track);
    }
    // A default set after the fact is not always honoured, and the browser's
    // own track selection, which runs after this, can switch on every track it
    // was given (Chromium does). So set every mode once that has run.
    // The button's choice, if pressed before the tracks came, wins.
    window.setTimeout(() => {
      if (cc) apply();
      else
        for (const t of video.textTracks)
          t.mode = t.language === onByDefault ? 'showing' : 'disabled';
    }, 0);
  };

  // Reloads after a media error (version 11). The metadata has loaded at least
  // once (else the file itself is at fault, and the note says so at once);
  // where to put the player back; whether this load had tracks on; and whether
  // the video moved on since the last (re)load.
  let metadataSeen = false;
  let resumeAt = 0;
  let reloads = 0;
  let tracksThisLoad = false;
  let moved = false;
  const reload = (withCaptions) => {
    window.clearTimeout(watchdog);
    if (video.currentTime > 0) resumeAt = video.currentTime;
    if (!withCaptions) {
      captionsOff = true;
      player.dataset.captions = 'off';
      if (cc) cc.hidden = true;
    }
    tracksAdded = false;
    tracksThisLoad = false;
    moved = false;
    reloads++;
    for (const track of video.querySelectorAll('track')) track.remove();
    // eslint-disable-next-line no-console
    console.warn(
      withCaptions
        ? 'See how it works: media error; reloading, captions back once it loads.'
        : 'See how it works: the video fails with captions; reloading without them.',
    );
    video.src = chosen;
  };
  video.addEventListener('loadedmetadata', () => {
    metadataSeen = true;
    // Back where it stopped, paused: the visitor's tap plays it on (no script calls play()).
    if (resumeAt > 0 && Math.abs(video.currentTime - resumeAt) > 0.2) video.currentTime = resumeAt;
    tracksThisLoad = !captionsOff;
  });
  video.addEventListener('loadedmetadata', addTracks);
  /**
   * The code a visitor can report, with the browser's own reason: "media-error-4
   * · <Safari's message, 80 characters at most> · ns3 rs0 · how-it-works-tall-v6.mp4".
   */
  const detail = (kind) => {
    const parts = [kind];
    if (captionsOff) parts.push('captions-off');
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
  // The video moved on since it was (re)loaded: a later error may reload again.
  video.addEventListener('timeupdate', () => {
    if (!video.seeking && video.currentTime > resumeAt + 0.2) moved = true;
  });
  // The video's own error only: with no <source> children there is nothing
  // else to hear from.
  video.addEventListener('error', () => {
    if (!video.error) return;
    if (metadataSeen) {
      // A first error, or one after the video moved on: reload, captions as they were.
      if (reloads === 0 || moved) {
        reload(true);
        return;
      }
      // Failed again with the tracks before moving at all (decision 0062): once without them.
      if (tracksThisLoad) {
        reload(false);
        return;
      }
    }
    show('media-error-' + String(video.error.code));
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
