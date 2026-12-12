// "See how it works" (decision 0050): a muted, captioned video right after
// "Three steps. No binder.", which it shows in motion. A native <video> that
// never plays by itself (so reduced motion is respected), English and Spanish
// caption tracks, the full transcript, and a link to the file. No script. The
// cut follows SCHEDULING_ENABLED: booking is never shown while it is off for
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

export function videoSection(scheduling: boolean): string {
  const cut = scheduling ? HOW_IT_WORKS.full : HOW_IT_WORKS.core;
  const media = (file: string) => `/media/${file}`;
  return `<section class="sec how" aria-labelledby="how-h">
  <div class="wrap">
    <div class="sec-head">
      <h2 id="how-h" class="display">${en('heading')}</h2>
      <p>${en('line')}</p>
    </div>
    <video class="how-video" controls playsinline muted preload="none" poster="${media(HOW_IT_WORKS.poster)}" width="1280" height="720">
      <source src="${media(cut.mp4)}" type="video/mp4">
      <track kind="captions" srclang="en" label="English" src="${media(cut.en)}" default>
      <track kind="captions" srclang="es" label="Español" src="${media(cut.es)}">
      <p>${en('fallback')} <a href="${media(cut.mp4)}">${en('download')}</a></p>
    </video>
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
.how-video{display:block;width:100%;height:auto;aspect-ratio:16/9;border-radius:16px;background:#0b1f2a}
.how-transcript{margin-top:16px}
.how-transcript summary{display:inline-flex;align-items:center;min-height:44px;cursor:pointer;font-weight:600;color:var(--teal-900);text-decoration:underline;text-underline-offset:4px}
.how-transcript ol{margin:8px 0 0;padding-left:1.4em;color:var(--ink)}
`;
