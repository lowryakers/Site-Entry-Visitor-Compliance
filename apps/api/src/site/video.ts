// "See how it works" (decisions 0050, 0059): a video right after "Three steps. No
// binder.", which it shows in motion, with an English voiceover and soft music.
// Its English lines are also in the picture, so it reads with the sound off on
// any screen. Two shapes: tall (4:5) for phones held upright, wide (16:9) for
// wider screens.
// The player is one visible <video> with native controls, playsinline and
// preload="metadata", and no <source> children (version 7). /site/video-v10.js
// picks the file once, before anything loads: the tall one when
// matchMedia('(max-width:640px)') matches, the wide one otherwise, from the
// player's data-src-tall and data-src-wide, and sets video.src. Why not
// <source media>: on an iPhone Safari skips the wide source, fires an error at
// it and reports NETWORK_NO_SOURCE while it moves on, so v5's watcher showed
// "no-source" over a video that was still loading; media-query source
// switching is also fragile on iOS. The visitor's own tap on the native play
// control starts it: no script calls play(). The script also watches: a media
// error, a source that never arrives (3 s after load), or a press of play that
// has not started it 8 s later fills the live region under the player
// (.how-status) with a link to the chosen file and a short code saying why,
// emptied again if the video starts. Without JavaScript a <noscript> player
// plays the wide file. The poster is a <picture> behind the player that picks
// its shape by the same width, so a page loads one poster. The spoken lines
// (scenes.ts, `voice`) are the caption tracks and the transcript; the picture
// shows only a short headline per shot, not the spoken words (decision 0118).
// English and Spanish caption tracks and the full transcript. The scripted
// player has no <track> in its HTML: on iOS 18.7 a <track> child makes the
// video fail with error 4 before it plays, so video-v10.js adds the tracks after
// the video's metadata loads (data-track-en, data-track-es): none on by
// default on an English page (decision 0118: each shot's headline carries the
// gist; a Captions button under the player turns them on), Spanish
// on by default on a Spanish one; if that still breaks playback it takes them off and
// reloads once (decision 0062). The <noscript> player keeps its <track>s. The cut follows SCHEDULING_ENABLED:
// booking is never shown while it is off for customers. The front page is
// English (decision 0046); each line's Spanish is kept here, guarded by the
// site tests.
import { HOW_IT_WORKS } from './how-it-works.gen.ts';
import { escapeHtml } from './pages.ts';

export const VIDEO_TEXT = {
  heading: { en: 'See how it works', es: 'Vea cómo funciona' },
  // What the cut shows: with SCHEDULING_ENABLED off it is the core cut, with
  // no booking scenes, so the line does not name booking.
  line: {
    en: 'Setup and visitor check-in, start to finish.',
    es: 'Configuración y registro de visitantes, de principio a fin.',
  },
  lineScheduling: {
    en: 'Setup, visitor check-in, appointment booking, start to finish.',
    es: 'Configuración, registro de visitantes y reserva de citas, de principio a fin.',
  },
  transcript: { en: 'Transcript', es: 'Transcripción' },
  // The Captions button under the player (/site/video-v10.js, decision 0118).
  captions: { en: 'Captions', es: 'Subtítulos' },
  fallback: {
    en: 'This browser does not play the video here.',
    es: 'Este navegador no reproduce el video aquí.',
  },
  download: { en: 'Download it (MP4)', es: 'Descárguelo (MP4)' },
  // Shown under the player if the video does not start (/site/video-v10.js).
  failed: { en: 'The video did not start here.', es: 'El video no se inició aquí.' },
  open: { en: 'Open the video (MP4)', es: 'Abrir el video (MP4)' },
  code: { en: 'Code:', es: 'Código:' },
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
  return `<section class="sec how" id="how-it-works" aria-labelledby="how-h">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="how-h" class="display">${en('heading')}</h2>
      <p>${en(scheduling ? 'lineScheduling' : 'line')}</p>
    </div>
    <div class="how-player">
      <picture class="how-poster" aria-hidden="true">
        <source media="(max-width:640px)" srcset="${media(HOW_IT_WORKS.posterTall)}" width="1080" height="1350">
        <img src="${media(HOW_IT_WORKS.poster)}" alt="" width="1920" height="1080">
      </picture>
      <video class="how-video" controls playsinline preload="metadata" poster="${CLEAR}" aria-labelledby="how-h" data-src-wide="${media(cut.mp4)}" data-src-tall="${media(cut.mp4Tall)}" data-track-en="${media(cut.en)}" data-track-es="${media(cut.es)}">
        <p>${en('fallback')} <a href="${media(cut.mp4)}">${en('download')}</a></p>
      </video>
      <noscript>
        <style>.how-player video.how-video:not(.how-nojs){display:none}</style>
        <video class="how-video how-nojs" controls playsinline preload="metadata" poster="${CLEAR}" aria-labelledby="how-h" src="${media(cut.mp4)}">
${tracks}
          <p>${en('fallback')} <a href="${media(cut.mp4)}">${en('download')}</a></p>
        </video>
      </noscript>
    </div>
    <div class="how-tools">
      <button type="button" class="how-cc" aria-pressed="false" hidden ${both('captions')}><span class="how-cc-badge" aria-hidden="true">CC</span><span class="how-cc-label">${en('captions')}</span></button>
    </div>
    <div class="how-status" role="status" ${both('failed')} ${both('open')} ${both('code')}></div>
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
.how-player{position:relative;aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#cdeae3;box-shadow:var(--lift)}
/* Never taller than the screen below the site's header (72px), so a phone held
   sideways shows it whole, controls included. */
.how-player{max-width:calc((100svh - 96px) * 16 / 9);margin:0 auto}
.how-poster img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.how-video{position:relative;display:block;width:100%;height:100%;background:transparent}
/* Under the player, a live region /site/video-v10.js fills if the video does not
   start. While empty it stays in the accessibility tree, just out of sight. */
.how-status:not(:empty){display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;margin-top:12px;padding:8px 16px;border-radius:12px;background:#fff;color:var(--ink);box-shadow:0 10px 30px -12px rgba(11,31,42,.5)}
.how-status:not(:empty) p{margin:0}
.how-status:not(:empty) a{display:inline-flex;align-items:center;min-height:44px;font-weight:600;color:var(--teal-900);text-decoration:underline;text-underline-offset:4px}
.how-status small{display:block;font-size:.875rem;color:var(--ink-2, inherit)}
.how-status:empty{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media (max-width:640px){
  .how-player{aspect-ratio:4/5;max-width:min(540px, calc((100svh - 96px) * 4 / 5));margin:0 auto}
}
/* The Captions button: under the player, right-aligned, so it never covers the
   picture (the headline is top or left in every shot) or the native controls.
   44px tall at every width; pressed, it fills Deep Teal. */
.how-tools{display:flex;justify-content:flex-end;margin-top:12px}
.how-cc{display:inline-flex;align-items:center;gap:10px;min-height:44px;min-width:44px;padding:0 18px 0 12px;border:2px solid var(--teal);border-radius:999px;background:#fff;color:var(--teal);font:inherit;font-weight:600;cursor:pointer}
.how-cc[hidden]{display:none}
.how-cc-badge{display:inline-flex;align-items:center;justify-content:center;min-width:30px;height:22px;padding:0 4px;border:2px solid currentColor;border-radius:5px;font-size:.75rem;font-weight:800;letter-spacing:.04em;line-height:1}
.how-cc[aria-pressed="true"]{background:var(--teal);color:#fff}
.how-cc:focus-visible{outline:3px solid #C84314;outline-offset:3px}
.how-transcript{margin-top:16px}
.how-transcript summary{display:inline-flex;align-items:center;min-height:44px;cursor:pointer;font-weight:600;color:var(--teal-900);text-decoration:underline;text-underline-offset:4px}
.how-transcript ol{margin:8px 0 0;padding-left:1.4em;color:var(--ink)}
`;
