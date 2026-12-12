// "See how it works" (decision 0050): a muted video right after "Three steps.
// No binder.", which it shows in motion. Its English lines are in the picture,
// so it reads with the sound off on any screen. Two shapes: tall (4:5) for
// phones, wide (16:9) for wider screens. Each is a native <video> with
// preload="none" and no poster of its own, and CSS shows one. The poster is a
// <picture> behind them that picks its shape by the same query, so a page
// loads one poster (a hidden <video>'s poster would still be fetched) and,
// only on play, one file.
// English and Spanish caption tracks (English not on by default: it is already
// on screen), the full transcript, and a link to the file. No script. The cut
// follows SCHEDULING_ENABLED: booking is never shown while it is off for
// customers. The front page is English (decision 0046); each line's Spanish is
// kept here, guarded by the site tests.
import { HOW_IT_WORKS } from './how-it-works.gen.ts';
import { escapeHtml } from './pages.ts';

export const VIDEO_TEXT = {
  heading: { en: 'See how it works', es: 'Vea cómo funciona' },
  line: {
    en: 'About a minute, start to finish. Muted, with captions.',
    es: 'Alrededor de un minuto, de principio a fin. Sin sonido, con subtítulos.',
  },
  transcript: { en: 'Transcript', es: 'Transcripción' },
  fallback: {
    en: 'This browser does not play the video here.',
    es: 'Este navegador no reproduce el video aquí.',
  },
  download: { en: 'Download it (MP4)', es: 'Descárguelo (MP4)' },
} as const;

const en = (key: keyof typeof VIDEO_TEXT) => VIDEO_TEXT[key].en;

/** A clear one-pixel poster: nothing to fetch, and the player shows the
 * <picture> behind it until it plays (with no poster at all, browsers paint a
 * <video> dark). Inline images are allowed (img-src data:). */
const CLEAR = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function videoSection(scheduling: boolean): string {
  const cut = scheduling ? HOW_IT_WORKS.full : HOW_IT_WORKS.core;
  const media = (file: string) => `/media/${file}`;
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
${(
  [
    ['wide', cut.mp4, 1920, 1080],
    ['tall', cut.mp4Tall, 1080, 1350],
  ] as const
)
  .map(
    ([
      shape,
      file,
      w,
      h,
    ]) => `      <video class="how-video how-${shape}" controls playsinline muted preload="none" poster="${CLEAR}" width="${String(w)}" height="${String(h)}">
        <source src="${media(file)}" type="video/mp4">
        <track kind="captions" srclang="en" label="English" src="${media(cut.en)}">
        <track kind="captions" srclang="es" label="Español" src="${media(cut.es)}">
        <p>${en('fallback')} <a href="${media(file)}">${en('download')}</a></p>
      </video>`,
  )
  .join('\n')}
    </div>
    <details class="how-transcript">
      <summary>${en('transcript')}</summary>
      <ol>
${cut.transcript.map((line) => `        <li>${escapeHtml(line)}</li>`).join('\n')}
      </ol>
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
.how-tall{display:none}
@media (max-width:640px){
  .how-player{aspect-ratio:4/5;max-width:min(540px, calc((100svh - 96px) * 4 / 5));margin:0 auto}
  .how-wide{display:none}
  .how-tall{display:block}
}
.how-transcript{margin-top:16px}
.how-transcript summary{display:inline-flex;align-items:center;min-height:44px;cursor:pointer;font-weight:600;color:var(--teal-900);text-decoration:underline;text-underline-offset:4px}
.how-transcript ol{margin:8px 0 0;padding-left:1.4em;color:var(--ink)}
`;
