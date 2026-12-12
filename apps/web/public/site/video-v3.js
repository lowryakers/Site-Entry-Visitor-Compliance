// "See how it works" (decision 0050): gives the player the one file that fits
// this screen. The page names no file until now, so no browser can fetch the
// other shape. Without this script, the page's <noscript> player has the wide
// file.
(() => {
  const video = document.querySelector('video.how-video[data-wide]');
  if (!video) return;
  const tall = window.matchMedia('(max-width:640px)').matches;
  const source = document.createElement('source');
  source.src = tall ? video.dataset.tall : video.dataset.wide;
  source.type = 'video/mp4';
  video.prepend(source);
  video.hidden = false;
})();
