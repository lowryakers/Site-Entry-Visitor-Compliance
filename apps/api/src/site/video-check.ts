// A temporary diagnostic page for the iPhone video problem: nine players with
// different markup, each with a live log of its media events
// (/site/video-check-v1.js). Served twice: /video-check under the site's
// normal headers, CSP included, and /video-check-nocsp with no CSP header, to
// tell a CSP problem from anything else. Not linked from any page, noindex,
// not in the sitemap. To be removed once the cause is known.

const TALL = '/media/how-it-works-tall-v6.mp4';
const WIDE = '/media/how-it-works-v6.mp4';
const EN7 = '/media/how-it-works-captions-en-v7.vtt';
const ES7 = '/media/how-it-works-captions-es-v7.vtt';
const TRACKS = [
  '<track kind="captions" srclang="en" label="English" src="/media/how-it-works-captions-en-v6.vtt">',
  '<track kind="captions" srclang="es" label="Español" src="/media/how-it-works-captions-es-v6.vtt">',
].join('\n      ');
/** The home page's clear one-pixel poster (apps/api/src/site/video.ts, CLEAR). */
const CLEAR = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const CARDS: readonly { title: string; video: string }[] = [
  { title: 'Bare', video: `<video src="${TALL}" controls playsinline></video>` },
  {
    title: 'Bare + preload="metadata"',
    video: `<video src="${TALL}" controls playsinline preload="metadata"></video>`,
  },
  {
    title: 'Bare + the home page’s data: GIF poster',
    video: `<video src="${TALL}" controls playsinline poster="${CLEAR}"></video>`,
  },
  {
    title: 'Bare + the two caption tracks (en, es v6)',
    video: `<video src="${TALL}" controls playsinline>\n      ${TRACKS}\n    </video>`,
  },
  {
    title: 'The home page’s player, src set by script as video-v7.js does',
    video: `<video class="how-video" controls playsinline preload="metadata" poster="${CLEAR}" aria-labelledby="how-h" data-src-wide="${WIDE}" data-src-tall="${TALL}" data-set-src>\n      ${TRACKS}\n    </video>`,
  },
  { title: 'Bare, wide file', video: `<video src="${WIDE}" controls playsinline></video>` },
  {
    title: 'Bare + only the English track in the HTML (v7 file)',
    video: `<video src="${TALL}" controls playsinline>\n      <track kind="captions" srclang="en" label="English" src="${EN7}">\n    </video>`,
  },
  {
    title: 'Bare + both tracks in the HTML (v7 files, served like the videos)',
    video: `<video src="${TALL}" controls playsinline>\n      <track kind="captions" srclang="en" label="English" src="${EN7}">\n      <track kind="captions" srclang="es" label="Español" src="${ES7}">\n    </video>`,
  },
  {
    title:
      'Bare, tracks added by script after loadedmetadata (v7 files, as the home page now does)',
    video: `<video src="${TALL}" controls playsinline data-add-tracks data-track-en="${EN7}" data-track-es="${ES7}"></video>`,
  },
];

export function videoCheckPage(withCsp: boolean): string {
  const cards = CARDS.map(
    (card, i) => `<section class="card" data-card="${i + 1}">
    <h2${i === 4 ? ' id="how-h"' : ''}>${i + 1}. ${card.title}</h2>
    ${card.video}
    <ol class="log" aria-live="off"></ol>
  </section>`,
  ).join('\n  ');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Video check (${withCsp ? 'with CSP' : 'no CSP'})</title>
<style>
body{font:18px/1.4 system-ui,sans-serif;margin:0;padding:12px;background:#fff;color:#111}
h1{font-size:1.4rem;margin:0 0 8px}
.top{border:2px solid #111;padding:8px;margin-bottom:12px;word-break:break-word}
.violations li{color:#a00;font-weight:600}
.card{border:1px solid #888;border-radius:8px;padding:8px;margin:0 0 16px}
.card h2{font-size:1.1rem;margin:0 0 6px}
video{display:block;width:100%;max-width:420px;max-height:60vh;background:#ddd}
.log{font:16px/1.35 ui-monospace,monospace;margin:6px 0 0;padding-left:1.6em;word-break:break-word}
.log .bad{color:#a00;font-weight:600}
.log .good{color:#060;font-weight:600}
</style>
</head>
<body>
  <h1>Video check: ${withCsp ? 'with the site’s CSP' : 'NO Content-Security-Policy'}</h1>
  <div class="top">
    <p><strong>User agent:</strong> <span id="ua"></span></p>
    <p><strong>CSP violations:</strong></p>
    <ol class="violations" id="violations"><li>none yet</li></ol>
  </div>
  ${cards}
  <script src="/site/video-check-v1.js" defer></script>
</body>
</html>
`;
}
