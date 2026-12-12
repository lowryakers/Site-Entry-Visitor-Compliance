// "See how it works" (decision 0050): a video right after "Three steps. No
// binder.", which it shows in motion, with an English voiceover and soft music.
// Its English lines are also in the picture, so it reads with the sound off on
// any screen. Two shapes: tall (4:5) for phones held upright, wide (16:9) for
// wider screens.
// The page names no video file until someone presses play: the player has the
// two files' addresses in data attributes and no source. /site/video-v4.js
// (deferred, same origin) puts a play button over the poster, and on a press
// sets the player's src to the one file that fits the screen and plays it,
// with sound (the press allows it; muted if the browser still refuses). If it
// has not started 5 s later, the player offers a link to open the file
// itself. A browser can only fetch what it is given, so none fetches a video
// before play (WebKit does not keep to preload="none") or the other shape at
// all. Without JavaScript, a <noscript> player has the wide file, and the
// transcript links to it. The poster is a <picture> behind the player that
// picks its shape by the same query, so a page loads one poster.
// English and Spanish caption tracks (English not on by default: it is already
// on screen) and the full transcript. The cut follows SCHEDULING_ENABLED:
// booking is never shown while it is off for customers. The front page is
// English (decision 0046); each line's Spanish is kept here, guarded by the
// site tests.
import { HOW_IT_WORKS } from './how-it-works.gen.ts';
import { escapeHtml } from './pages.ts';

export const VIDEO_TEXT = {
  heading: { en: 'See how it works', es: 'Vea cómo funciona' },
  line: {
    en: 'About a minute, start to finish. With sound, and captions in English and Spanish.',
    es: 'Alrededor de un minuto, de principio a fin. Con sonido y subtítulos en inglés y español.',
  },
  transcript: { en: 'Transcript', es: 'Transcripción' },
  fallback: {
    en: 'This browser does not play the video here.',
    es: 'Este navegador no reproduce el video aquí.',
  },
  download: { en: 'Download it (MP4)', es: 'Descárguelo (MP4)' },
  play: { en: 'Play the video', es: 'Reproducir el video' },
  // Shown in the player if the video does not start (/site/video-v4.js).
  failed: { en: 'The video did not start here.', es: 'El video no se inició aquí.' },
  open: { en: 'Open the video (MP4)', es: 'Abrir el video (MP4)' },
} as const;

const en = (key: keyof typeof VIDEO_TEXT) => VIDEO_TEXT[key].en;
/** A line in both languages, for the script to pick by the page's language. */
const both = (key: keyof typeof VIDEO_TEXT) =>
  `data-${key}-en="${escapeHtml(VIDEO_TEXT[key].en)}" data-${key}-es="${escapeHtml(VIDEO_TEXT[key].es)}"`;

/** A clear one-pixel poster: nothing to fetch, and the player shows the
 * <picture> behind it until it plays (with no poster at all, browsers paint a
 * <video> dark). Inline images are allowed (img-src data:). */
const CLEAR = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function videoSection(scheduling: boolean): string {
  const cut = scheduling ? HOW_IT_WORKS.full : HOW_IT_WORKS.core;
  const media = (file: string) => `/media/${file}`;
  const tracks = [
    `<track kind="captions" srclang="en" label="English" src="${media(cut.en)}">`,
    `<track kind="captions" srclang="es" label="Español" src="${media(cut.es)}">`,
  ]
    .map((t) => `        ${t}`)
    .join('\n');
  return `<section class="sec how" aria-labelledby="how-h">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="how-h" class="display">${en('heading')}</h2>
      <p>${en('line')}</p>
    </div>
    <div class="how-player">
      <picture class="how-poster" aria-hidden="true">
        <source media="(max-width:640px)" srcset="${media(HOW_IT_WORKS.posterTall)}" width="1080" height="1350">
        <img src="${media(HOW_IT_WORKS.poster)}" alt="" width="1920" height="1080">
      </picture>
      <video class="how-video" controls playsinline preload="none" poster="${CLEAR}" hidden data-tall="${media(cut.mp4Tall)}" data-wide="${media(cut.mp4)}" ${both('play')} ${both('failed')} ${both('open')}>
${tracks}
      </video>
      <noscript>
        <video class="how-video" controls playsinline preload="none" poster="${CLEAR}">
          <source src="${media(cut.mp4)}" type="video/mp4">
${tracks}
          <p>${en('fallback')} <a href="${media(cut.mp4)}">${en('download')}</a></p>
        </video>
      </noscript>
    </div>
    <details class="how-transcript">
      <summary>${en('transcript')}</summary>
      <ol>
${cut.transcript.map((line) => `        <li>${escapeHtml(line)}</li>`).join('\n')}
      </ol>
      <p><a href="${media(cut.mp4)}">${en('download')}</a></p>
    </details>
  </div>
</section>`;
}

export const CSS_VIDEO = `
.how-player{position:relative;aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#cdeae3}
/* Never taller than the screen below the site's header (72px), so a phone held
   sideways shows it whole, controls included. */
.how-player{max-width:calc((100svh - 96px) * 16 / 9);margin:0 auto}
.how-poster img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.how-video{position:relative;display:block;width:100%;height:100%;background:transparent}
.how-video[hidden]{display:none}
/* The play button /site/video-v4.js puts over the poster until the video is chosen. */
.how-play{position:absolute;inset:0;margin:auto;width:88px;height:88px;border:0;border-radius:50%;background:rgba(11,31,42,.88);cursor:pointer;box-shadow:0 10px 30px -10px rgba(11,31,42,.6)}
.how-play::before{content:"";position:absolute;left:36px;top:28px;border-style:solid;border-width:16px 0 16px 26px;border-color:transparent transparent transparent #fff}
.how-play:hover{background:#0B1F2A}
.how-play:focus-visible{outline:3px solid #0F766E;outline-offset:4px}
/* If the video does not start (/site/video-v4.js): a way to open the file itself. */
.how-fallback{position:absolute;left:16px;right:16px;top:16px;z-index:2;display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;padding:8px 16px;border-radius:12px;background:#fff;color:var(--ink);box-shadow:0 10px 30px -12px rgba(11,31,42,.5)}
.how-fallback p{margin:0}
.how-fallback a{display:inline-flex;align-items:center;min-height:44px;font-weight:600;color:var(--teal-900);text-decoration:underline;text-underline-offset:4px}
@media (max-width:640px){
  .how-player{aspect-ratio:4/5;max-width:min(540px, calc((100svh - 96px) * 4 / 5));margin:0 auto}
}
.how-transcript{margin-top:16px}
.how-transcript summary{display:inline-flex;align-items:center;min-height:44px;cursor:pointer;font-weight:600;color:var(--teal-900);text-decoration:underline;text-underline-offset:4px}
.how-transcript ol{margin:8px 0 0;padding-left:1.4em;color:var(--ink)}
`;
