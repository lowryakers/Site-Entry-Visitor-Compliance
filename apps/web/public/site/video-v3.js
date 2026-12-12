// "See how it works" (decision 0050): a play button over the poster. On a
// press, the player gets the one file that fits this screen and starts. The
// page names no file before then, so no browser fetches a video before play
// (WebKit does not keep to preload="none") or the other shape at all. Without
// this script, the page's <noscript> player has the wide file.
(() => {
  const video = document.querySelector('video.how-video[data-wide]');
  if (!video) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'how-play';
  button.setAttribute('aria-label', video.dataset.play || 'Play the video');
  button.addEventListener(
    'click',
    () => {
      const tall = window.matchMedia('(max-width:640px)').matches;
      const source = document.createElement('source');
      source.src = tall ? video.dataset.tall : video.dataset.wide;
      source.type = 'video/mp4';
      video.prepend(source);
      video.hidden = false;
      button.remove();
      video.load();
      void video.play();
      video.focus();
    },
    { once: true },
  );
  video.parentElement.append(button);
})();
