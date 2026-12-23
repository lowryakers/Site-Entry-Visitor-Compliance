// Our own check-in record (decision 0075): the public page /record. Across
// every site, for the last 30 full days (UTC): check-ins started, finished,
// and answers to a visitor's phone that were a server error. Nothing about any
// one site or visitor: the page is built from app.check_in_record's three sums
// and the count of sites behind them, which is never printed.
//
// Served in English (decision 0043); the Spanish waits in RECORD_TEXT, and a
// test keeps every pair whole.
import { COMPANY } from '@app/shared/legal';
import type { Pair } from './competitors.ts';
import { publishedOn } from './format.ts';
import { escapeHtml, layout } from './pages.ts';

/** The page's address. */
export const RECORD_PATH = '/record';

/** The window: this many full days (UTC), ending yesterday. */
export const RECORD_DAYS = 30;
/** Check-ins started in the window before the numbers are published. */
export const MIN_CHECK_INS = 1000;
/** Sites with a check-in in the window before the numbers are published, so
 * no one site's numbers can be read from the total. */
export const MIN_SITES = 5;

/** The page's own words, English and Spanish. `{n}`, `{from}` and the like
 * are filled in per day. */
export const RECORD_TEXT = {
  title: {
    en: 'Our check-in record',
    // es: needs a native read
    es: 'Nuestro registro de entradas',
  },
  description: {
    en: 'Check-ins started and finished on {product} in the last 30 days, and how many ended on a server error. Totals across all sites, updated daily.',
    // es: needs a native read
    es: 'Entradas iniciadas y terminadas en {product} en los últimos 30 días, y cuántas terminaron en un error del servidor. Totales de todos los sitios, actualizados cada día.',
  },
  lead: {
    en: 'Every day we count, across all sites, the check-ins visitors started, the ones they finished and the ones that ended on an error on our side. This page shows the last 30 days.',
    // es: needs a native read
    es: 'Cada día contamos, en todos los sitios, las entradas que los visitantes iniciaron, las que terminaron y las que acabaron en un error de nuestra parte. Esta página muestra los últimos 30 días.',
  },
  pending: {
    en: 'We publish this once there are at least 1,000 check-ins in 30 days.',
    // es: needs a native read
    es: 'Publicamos esto cuando haya al menos 1,000 entradas en 30 días.',
  },
  caption: {
    en: '{from} to {to} (UTC)',
    // es: needs a native read
    es: 'Del {from} al {to} (UTC)',
  },
  started: { en: 'Started', es: 'Iniciadas' }, // es: needs a native read
  finished: { en: 'Finished', es: 'Terminadas' }, // es: needs a native read
  errors: {
    en: 'Ended on a server error',
    // es: needs a native read
    es: 'Terminadas en un error del servidor',
  },
  updated: {
    en: 'Updated daily. These numbers run to the end of {to} (UTC).',
    // es: needs a native read
    es: 'Se actualiza cada día. Estas cifras llegan al final del {to} (UTC).',
  },
  unavailable: {
    en: 'The record could not be read just now. Please try again later.',
    // es: needs a native read
    es: 'No pudimos leer el registro en este momento. Inténtelo más tarde.',
  },
  definitionsHeading: {
    en: 'What each number means',
    // es: needs a native read
    es: 'Qué significa cada cifra',
  },
  defStarted: {
    en: 'Started: a visitor’s phone or a kiosk sent a filled-in check-in to us. A check-in sent again after an error, or after the site changed an agreement, counts again.',
    // es: needs a native read
    es: 'Iniciada: el teléfono de un visitante o un quiosco nos envió una entrada completa. Una entrada enviada de nuevo después de un error, o después de que el sitio cambió un acuerdo, cuenta otra vez.',
  },
  defFinished: {
    en: 'Finished: we saved the visit and sent back the visitor’s pass.',
    // es: needs a native read
    es: 'Terminada: guardamos la visita y enviamos el pase del visitante.',
  },
  defErrors: {
    en: 'Ended on a server error: our server answered a visitor’s phone or a kiosk with an error of its own (a status of 500 or above) at any step, from opening the form to signing out. A visitor who tries again and gets in is counted as finished as well.',
    // es: needs a native read
    es: 'Terminada en un error del servidor: nuestro servidor respondió al teléfono de un visitante o a un quiosco con un error propio (un estado de 500 o más) en cualquier paso, desde abrir el formulario hasta registrar la salida. Un visitante que lo intenta de nuevo y entra se cuenta también como terminada.',
  },
  defStopped: {
    en: 'Stopped by the site: a visitor the site’s own questions or document rules stopped is counted as started, and neither as finished nor as an error. The site’s rules did what they were set to do.',
    // es: needs a native read
    es: 'Detenida por el sitio: un visitante detenido por las preguntas o las reglas de documentos del propio sitio se cuenta como iniciada, y no como terminada ni como error. Las reglas del sitio hicieron lo que debían.',
  },
  defLeftOut: {
    en: 'Left out: the live demo, and any error that came before we could tell which site a phone was for.',
    // es: needs a native read
    es: 'No se cuentan: la demostración en vivo, y cualquier error ocurrido antes de saber para qué sitio era el teléfono.',
  },
  notHeading: {
    en: 'What these numbers aren’t',
    // es: needs a native read
    es: 'Lo que estas cifras no son',
  },
  notPromise: {
    en: 'This is a count of what happened. It is not an uptime figure, and it is not a promise about any day to come.',
    // es: needs a native read
    es: 'Esto es un recuento de lo que pasó. No es una cifra de disponibilidad ni una promesa sobre ningún día por venir.',
  },
  privacyHeading: {
    en: 'What it never shows',
    // es: needs a native read
    es: 'Lo que nunca muestra',
  },
  privacy: {
    en: 'No names, no answers and no site’s own numbers. The totals add up every site, and we wait until at least {sites} sites have check-ins in the 30 days, so no one site can be read from them.',
    // es: needs a native read
    es: 'Ni nombres, ni respuestas, ni las cifras de un sitio. Los totales suman todos los sitios, y esperamos a que al menos {sites} sitios tengan entradas en los 30 días, para que no se pueda leer ningún sitio en ellos.',
  },
  help: {
    en: 'Questions about this page: see <a href="/support">Support</a>.',
    // es: needs a native read
    es: 'Preguntas sobre esta página: consulte <a href="/support">Soporte</a>.',
  },
} as const satisfies Record<string, Pair>;

type Key = keyof typeof RECORD_TEXT;

/** One string in English, its placeholders filled. Values are HTML already. */
const t = (key: Key, values: Record<string, string> = {}) =>
  RECORD_TEXT[key].en.replace(/\{(\w+)\}/g, (m, name: string) => values[name] ?? m);

/** What app.check_in_record returned, or that it could not be read. */
export type RecordView =
  | {
      state: 'read';
      through: string;
      started: number;
      finished: number;
      errors: number;
      sites: number;
    }
  | { state: 'unavailable' };

/** The window's first day, for a window ending `through` (YYYY-MM-DD). */
export const windowStart = (through: string) =>
  new Date(Date.parse(`${through}T00:00:00Z`) - (RECORD_DAYS - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** Whether the numbers are published: enough check-ins, from enough sites. */
export const published = (view: RecordView): boolean =>
  view.state === 'read' && view.started >= MIN_CHECK_INS && view.sites >= MIN_SITES;

const RECORD_STYLE = `
.rec .lead{font-size:1.1rem;color:var(--muted)}
.rec .pending{font-size:1.15rem;font-weight:600;border-left:4px solid var(--line);padding:.75rem 1rem;margin:1.5rem 0}
.rec table{margin:1.5rem 0 .5rem;width:100%;border-collapse:collapse}
.rec caption{text-align:left;font-weight:600;padding:0 0 .5rem}
.rec th,.rec td{text-align:left;padding:.6rem .5rem;border-bottom:1px solid var(--line);overflow-wrap:break-word}
.rec td{text-align:right;font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
.rec .fine{color:var(--muted);font-size:.95rem}
`;

const count = (n: number) => n.toLocaleString('en-US');

export function recordPage(
  view: RecordView,
  appUrl: string,
  demo = false,
  scheduling = false,
): string {
  const values = { product: escapeHtml(COMPANY.product), sites: String(MIN_SITES) };
  let numbers: string;
  if (view.state === 'unavailable') {
    numbers = `<p class="pending">${t('unavailable')}</p>`;
  } else if (!published(view)) {
    numbers = `<p class="pending">${t('pending')}</p>`;
  } else {
    const to = escapeHtml(publishedOn(view.through));
    const from = escapeHtml(publishedOn(windowStart(view.through)));
    numbers = `<table>
<caption>${t('caption', { from, to })}</caption>
<tbody>
<tr><th scope="row">${t('started')}</th><td>${count(view.started)}</td></tr>
<tr><th scope="row">${t('finished')}</th><td>${count(view.finished)}</td></tr>
<tr><th scope="row">${t('errors')}</th><td>${count(view.errors)}</td></tr>
</tbody>
</table>
<p class="fine">${t('updated', { to })}</p>`;
  }
  const body = `<main class="doc rec">
<h1>${t('title')}</h1>
<p class="lead">${t('lead')}</p>
${numbers}
<h2>${t('definitionsHeading')}</h2>
<ul>
<li>${t('defStarted')}</li>
<li>${t('defFinished')}</li>
<li>${t('defErrors')}</li>
<li>${t('defStopped')}</li>
<li>${t('defLeftOut')}</li>
</ul>
<h2>${t('notHeading')}</h2>
<p>${t('notPromise')}</p>
<h2>${t('privacyHeading')}</h2>
<p>${t('privacy', values)}</p>
<p>${t('help')}</p>
</main>`;
  return layout(
    `${t('title')} | ${COMPANY.product}`,
    t('description', values),
    appUrl,
    body,
    RECORD_STYLE,
    { path: RECORD_PATH, demo, scheduling },
  );
}
