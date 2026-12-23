// The QR sign-in poster maker (decision 0053): a plain form that posts to
// itself and answers with a printable poster. Nothing is stored and nothing is
// logged but the method and path; the poster's address cannot be shared (POST
// only), is never cached and is never indexed.
import { escapeHtml, layout } from '../pages.ts';
import { qrSvg } from '../try.ts';
import { TOOL_PATHS, TOOL_STYLE, phoneSection } from './pages.ts';
import { t, TOOLS_TEXT } from './text.ts';

export const POSTER_LIMITS = { siteName: 60, link: 300 } as const;
export type PosterLanguages = 'en' | 'en-es';

export interface PosterInput {
  siteName: string;
  link: string;
  languages: PosterLanguages;
}

type FieldError = 'siteName' | 'link';
export type PosterResult =
  | { ok: true; poster: PosterInput }
  | { ok: false; values: PosterInput; errors: Partial<Record<FieldError, string>> };

/**
 * Reads the form. The link must be https, with a host and no user name or
 * password, no spaces or control characters: so never javascript:, data: or
 * file:. It is kept exactly as typed (trimmed), so the code opens what is printed.
 */
export function readPosterForm(body: string): PosterResult {
  const form = new URLSearchParams(body);
  const siteName = (form.get('siteName') ?? '').trim();
  const link = (form.get('link') ?? '').trim();
  const languages: PosterLanguages = form.get('languages') === 'en-es' ? 'en-es' : 'en';
  const values = { siteName, link, languages };
  const errors: Partial<Record<FieldError, string>> = {};
  if (siteName.length > POSTER_LIMITS.siteName) errors.siteName = t('errorSiteLong');
  if (!link) errors.link = t('errorLinkRequired');
  else if (link.length > POSTER_LIMITS.link) errors.link = t('errorLinkLong');
  else if (!isPlainHttps(link)) errors.link = t('errorLinkHttps');
  return Object.keys(errors).length ? { ok: false, values, errors } : { ok: true, poster: values };
}

function isPlainHttps(link: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (!/^https:\/\/[^/?#]/i.test(link) || /[\s\u0000-\u001f\u007f]/.test(link)) return false;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && url.hostname !== '' && !url.username && !url.password;
  } catch {
    return false;
  }
}

const POSTER_STYLE = `${TOOL_STYLE}
.poster-form label,.poster-form legend{display:block;font-weight:700;margin:0 0 4px}
.poster-form .hint{display:block;color:var(--muted);font-size:.95rem;margin:0 0 8px}
.poster-form .field{margin:0 0 20px}
.poster-form input[type=text],.poster-form input[type=url]{width:100%;min-height:48px;padding:10px 14px;font:inherit;border:1.5px solid #76878F;border-radius:12px;background:#fff;color:var(--ink)}
.poster-form input[aria-invalid=true]{border-color:#B42318}
.poster-form .error{display:block;color:#B42318;font-weight:600;margin:0 0 8px}
.poster-form fieldset{border:0;padding:0;margin:0 0 20px}
.poster-form .choice{display:flex;align-items:center;gap:10px;min-height:44px;font-weight:500}
.poster-form .choice input{width:24px;height:24px;margin:0;accent-color:var(--teal)}
.poster-form .summary{border:2px solid #B42318;border-radius:12px;padding:12px 16px;margin:0 0 20px;background:#fff}
.poster-form .summary h2{margin:0 0 4px;font-size:1.1rem}
.poster-bar{display:flex;flex-wrap:wrap;align-items:center;gap:12px 20px;margin-bottom:24px}
.poster-bar h1{margin:0 auto 0 0}
.poster-bar p{margin:0}
.poster-bar a{display:inline-flex;align-items:center;min-height:44px}
.poster{background:#fff;color:#000;border:1px solid var(--line);border-radius:16px;padding:32px 24px;text-align:center}
.poster p{margin:0}
.poster .p-head{font:600 clamp(34px,8vw,56px)/1.05 var(--display);letter-spacing:-.015em}
.poster .p-head+.p-head{margin-top:6px}
.poster svg{display:block;width:min(100%,320px);height:auto;margin:24px auto 16px;background:#fff}
.poster .p-site{font-size:1.5rem;font-weight:700}
.poster .p-scan{margin-top:8px;font-size:1.05rem}
.poster .p-link{margin-top:16px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.95rem;overflow-wrap:anywhere}
.poster .p-foot{margin-top:24px;font-size:.8rem;color:#44565F}
.after{margin-top:32px}
.poster-bar [hidden]{display:none!important}
@page{size:auto;margin:14mm}
@media print{
  body{background:#fff}
  header.top,.foot,.poster-bar,.after{display:none!important}
  main.doc{padding:0;max-width:none}
  .poster{border:0;padding:0}
  .poster .p-head{font-size:44pt}
  .poster svg{width:10cm;height:10cm;margin:10mm auto 6mm}
  .poster .p-site{font-size:20pt}
  .poster .p-scan{font-size:14pt}
  .poster .p-link{font-size:11pt}
  .poster .p-foot{font-size:8pt;margin-top:10mm}
}
`;

const TITLE = 'Free QR Code Sign-In Poster Maker | Entrisa';
const DESCRIPTION =
  "Make a printable 'Sign in here' QR poster for your entrance in seconds. Free, no account. Works with any https link.";

const HOW = ['posterHow1', 'posterHow2', 'posterHow3'] as const;

/** The empty form (GET), or the form again with what was wrong (a refused POST). */
export function posterFormPage(
  appUrl: string,
  demo = false,
  refused?: { values: PosterInput; errors: Partial<Record<FieldError, string>> },
  scheduling = false,
): string {
  const v = refused?.values ?? { siteName: '', link: '', languages: 'en' as const };
  const e = refused?.errors ?? {};
  const describedBy = (id: string, error: boolean) =>
    `aria-describedby="${id}-hint${error ? ` ${id}-error` : ''}"${error ? ' aria-invalid="true"' : ''}`;
  const summary = refused
    ? `<div class="summary" role="alert"><h2>${t('errorSummary')}</h2><ul>${Object.entries(e)
        .map(([field, message]) => `<li><a href="#${field}">${escapeHtml(message)}</a></li>`)
        .join('')}</ul></div>`
    : '';
  const body = `<main class="doc tool">
<h1>${t('posterH1')}</h1>
<p class="lead">${t('posterLead')}</p>
<p class="free">${t('noEmail')}</p>
<form class="poster-form" method="post" action="${TOOL_PATHS.poster}">
${summary}
<div class="field">
<label for="link">${t('linkLabel')}</label>
<span class="hint" id="link-hint">${t('linkHint')}</span>
${e.link ? `<span class="error" id="link-error">${escapeHtml(e.link)}</span>` : ''}
<input type="url" id="link" name="link" required maxlength="${String(POSTER_LIMITS.link)}" inputmode="url" autocomplete="url" placeholder="https://" value="${escapeHtml(v.link)}" ${describedBy('link', Boolean(e.link))}>
</div>
<div class="field">
<label for="siteName">${t('siteNameLabel')}</label>
<span class="hint" id="siteName-hint">${t('siteNameHint')}</span>
${e.siteName ? `<span class="error" id="siteName-error">${escapeHtml(e.siteName)}</span>` : ''}
<input type="text" id="siteName" name="siteName" maxlength="${String(POSTER_LIMITS.siteName)}" autocomplete="organization" value="${escapeHtml(v.siteName)}" ${describedBy('siteName', Boolean(e.siteName))}>
</div>
<fieldset>
<legend>${t('languagesLegend')}</legend>
<label class="choice"><input type="radio" name="languages" value="en"${v.languages === 'en' ? ' checked' : ''}> ${t('langEn')}</label>
<label class="choice"><input type="radio" name="languages" value="en-es"${v.languages === 'en-es' ? ' checked' : ''}> ${t('langEnEs')}</label>
</fieldset>
<button class="cta" type="submit">${t('makePoster')}</button>
</form>
<h2>${t('howHeading')}</h2>
<ol class="how">${HOW.map((k) => `<li>${t(k)}</li>`).join('')}</ol>
${phoneSection(appUrl, TOOL_PATHS.poster)}
</main>`;
  return layout(TITLE, DESCRIPTION, appUrl, body, POSTER_STYLE, {
    path: TOOL_PATHS.poster,
    demo,
    scheduling,
  });
}

/** The printable poster: the code, the words, the link in full. */
export function posterResultPage(
  appUrl: string,
  poster: PosterInput,
  demo = false,
  scheduling = false,
): string {
  const es = poster.languages === 'en-es';
  const both = (key: keyof typeof TOOLS_TEXT, cls: string) =>
    `<p class="${cls}">${TOOLS_TEXT[key].en}</p>${es ? `\n<p class="${cls}" lang="es">${TOOLS_TEXT[key].es}</p>` : ''}`;
  const body = `<main class="doc tool">
<div class="poster-bar">
<h1>${t('resultH1')}</h1>
<button class="cta" type="button" data-print hidden>${t('printButton')}</button>
<p data-print-hint>${t('printFallback')}</p>
<a href="${TOOL_PATHS.poster}">${t('makeAnother')}</a>
</div>
<section class="poster" aria-label="${escapeHtml(t('resultH1'))}">
${both('signInHere', 'p-head')}
${qrSvg(poster.link, escapeHtml(t('qrLabel')))}
${poster.siteName ? `<p class="p-site">${escapeHtml(poster.siteName)}</p>` : ''}
${both('scanLine', 'p-scan')}
<p class="p-link">${escapeHtml(poster.link)}</p>
<p class="p-foot">${t('posterFooter')}</p>
</section>
<div class="after">
${phoneSection(appUrl, TOOL_PATHS.poster, t('posterUpsell'))}
</div>
</main>`;
  // Not the form's canonical page: no path, so no canonical link; noindex in the header.
  return layout(TITLE, DESCRIPTION, appUrl, body, POSTER_STYLE, {
    demo,
    scheduling,
    scripts: ['/site/print-v1.js'],
  });
}
