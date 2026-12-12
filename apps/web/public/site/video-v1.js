// The front page's "See how it works" video (decision 0050): English captions
// on from the first play. The video is muted, so without captions it says
// nothing, and Safari (WebKit) ignores the English track's `default` unless the
// visitor turned captions on in their own settings. A track the visitor chose
// is left alone. Without this file the video still plays, with its controls.
(() => {
  for (const video of document.querySelectorAll('video.how-video')) {
    video.addEventListener(
      'play',
      () => {
        const tracks = [...video.textTracks];
        if (tracks.some((t) => t.mode === 'showing')) return;
        const english = tracks.find((t) => t.language === 'en');
        if (english) english.mode = 'showing';
      },
      { once: true },
    );
  }
})();
