// The feature comparison (decision 0066): Entrisa beside five visitor sign-in
// vendors, at /compare and /es/compare, and the same data to download at
// /compare.json and /compare.md, written for a person or an AI tool to read.
//
// Built like the cost guide (0063): rendered on the server with layout(), no
// app JavaScript (the full table is a native <details>), one JSON-LD graph.
// Every vendor cell, figure, date and source comes from MATRIX; Entrisa's
// prices and trial from PRICES and TRIAL_DAYS, so a price change needs no edit
// here. A test refuses any other number. The words never say a vendor lacks
// something: the only absence word is "Not listed", with its caveat.
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { COMPARE_TEXT } from './compare.ts';
import { COMPETITORS } from './competitors.ts';
import {
  type GroupId,
  MATRIX,
  type MatrixCompetitor,
  type MatrixFeature,
} from './feature-matrix.ts';
import { dollars, publishedOn } from './format.ts';
import {
  coreFeatures,
  fill,
  GROUP_TEXT,
  MATRIX_TABLE_STYLE,
  MATRIX_TEXT,
  matrixTable,
  mt,
  noteHtml,
  noteText,
  statusWord,
  vendorFigure,
} from './matrix-table.ts';
import { escapeHtml, type Lang, layout, WEBSITE } from './pages.ts';
import { COST_GUIDE_PATHS, MATRIX_DOWNLOADS, MATRIX_PATHS } from './registry.ts';

export { MATRIX_DOWNLOADS, MATRIX_PATHS, MATRIX_TEXT };

/** The sign-up link's `from`, for both languages. */
export const MATRIX_FROM = 'compare';

/** The day a vendor's price was read: its own date where the data has one. */
const priceCheckedOn = (c: MatrixCompetitor) => c.price_verified_on ?? MATRIX.checked_on;

const outbound = (href: string, text: string) =>
  `<a href="${escapeHtml(href)}" rel="nofollow">${text}</a>`;

/** "envoy.com/pricing": a source address as link text. */
const shortUrl = (url: string) => url.replace(/^https:\/\//, '').replace(/\/$/, '');

const STYLE = `
main.doc.mx{max-width:calc(68rem + 64px)}
.mx>h1,.mx>p,.mx>ul,.mx>h2{max-width:42rem}
.mx .lead{font-size:1.1rem;color:var(--muted)}
.mx .lang a,.mx .more a{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
.mx .about li,.mx .srcs li{margin:.5rem 0}
.mx .about a,.mx .srcs a,.mx .dl a{display:inline-block;min-height:24px}
.mx .note{color:var(--muted);font-size:.95rem}
.mx .note,.mx .srcs,.mx .about{overflow-wrap:anywhere}
.mx details.mx-all{margin:1.5rem 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.mx details.mx-all>summary{display:list-item;cursor:pointer;font-weight:700;min-height:44px;padding:.6rem 0;line-height:1.6}
.mx details.mx-all h2{font-size:1.25rem}
.mx details.mx-all h3{font-size:1.05rem;margin:1.25rem 0 .25rem}
.mx details.mx-all>*:not(summary):not(.mx-scroll){max-width:42rem}
.mx .ctas{margin:2.5rem 0 1rem}
.mx .fine{color:var(--muted);font-size:.95rem;margin:.75rem 0 0}
.mx .tm{color:var(--muted);font-size:.9rem;border-top:1px solid var(--line);padding-top:1rem;margin-top:3rem}
@media (max-width:480px){main.doc.mx{padding-left:16px;padding-right:16px}}
@media print{.mx details.mx-all>summary{display:none}.mx .ctas{display:none}}
${MATRIX_TABLE_STYLE}`;

/** The page in one language. */
export function matrixPage(lang: Lang, appUrl: string, demo = false, scheduling = false): string {
  const t = (key: keyof typeof MATRIX_TEXT, values: Record<string, string> = {}) =>
    mt(key, lang, values);
  const vendorLang = lang === 'en' ? '' : ' lang="en"';
  const date = publishedOn(MATRIX.checked_on, lang);
  const values = {
    monthly: dollars(PRICES.monthly),
    yearly: dollars(PRICES.yearly),
    days: String(TRIAL_DAYS),
    date,
    count: String(MATRIX.features.length),
    // The title's year (decision 0107): the year the data was checked.
    year: MATRIX.checked_on.slice(0, 4),
  };
  const signup = `${escapeHtml(appUrl)}/signup?from=${MATRIX_FROM}`;
  const vendors: readonly MatrixCompetitor[] = MATRIX.competitors;
  const other: Lang = lang === 'en' ? 'es' : 'en';

  // Under the simple table: each vendor's price as published, dated and linked.
  const about = vendors.map((c) => {
    const figure = vendorFigure(c, lang);
    return `<li><strong${vendorLang}>${escapeHtml(c.product)}</strong>${figure === null ? '' : ` (${figure})`}: <span${vendorLang}>${escapeHtml(c.match.price_text)}.</span> ${noteHtml(c.match.note, lang)} ${outbound(c.match.source_url, t('sourceLink', { product: escapeHtml(c.product) }))}, ${t('asPublished', { date: publishedOn(priceCheckedOn(c), lang) })}.</li>`;
  });

  // Inside the details: every feature, each vendor's cell with its note and source.
  const details = MATRIX.features.map((f) => {
    const items = [
      `<li><strong>${escapeHtml(COMPANY.product)}</strong>: ${statusWord(f.entrisa.status, lang).replace(/<span class="w">([\s\S]*)<\/span>$/, '$1')}. ${escapeHtml(f.entrisa.note[lang])}</li>`,
      ...vendors.map((c) => {
        const cell = f.cells[c.id];
        const word = statusWord(cell.match_status, lang).replace(
          /<span class="w">([\s\S]*)<\/span>$/,
          '$1',
        );
        const plan = cell.plan ? ` (<span${vendorLang}>${escapeHtml(cell.plan)}</span>)` : '';
        return `<li><strong${vendorLang}>${escapeHtml(c.product)}</strong>: ${word}${plan}. ${noteHtml(cell.note, lang)} ${outbound(cell.source_url, t('cellSource', { date: publishedOn(cell.checked_on, lang) }))}</li>`;
      }),
    ];
    return `<h3 id="f-${f.id}">${escapeHtml(f.label[lang])}</h3>\n<ul class="srcs">\n${items.join('\n')}\n</ul>`;
  });

  // The footnote's sources: each vendor's distinct pages.
  const sources = vendors.map((c) => {
    const urls = [
      ...new Set([c.match.source_url, ...MATRIX.features.map((f) => f.cells[c.id].source_url)]),
    ];
    return `<span${vendorLang}>${escapeHtml(c.product)}</span>: ${urls.map((u) => outbound(u, escapeHtml(shortUrl(u)))).join(', ')}`;
  });

  // The alternative pages (decision 0052), the cost guide and the Quickstart.
  const more = [
    ...COMPETITORS.map(
      (c) =>
        `<li><a href="/${c.slug}"${lang === 'en' ? '' : ' hreflang="en"'}>${t('altLink', { name: `<span${vendorLang}>${escapeHtml(c.name)}</span>` })}</a></li>`,
    ),
    `<li><a href="${COST_GUIDE_PATHS[lang]}">${t('costLink')}</a></li>`,
    `<li><a href="/quickstart"${lang === 'en' ? '' : ' hreflang="en"'}>${t('quickstartLink')}</a></li>`,
  ];

  const body = `<main class="doc mx">
<h1>${t('h1', values)}</h1>
<p class="lead">${t('lead', values)}</p>
<p class="lang"><a href="${MATRIX_PATHS[other]}" hreflang="${other}" lang="${other}">${t('otherLang')}</a></p>
<p class="mx-hint">${t('hint')}</p>
${matrixTable({ lang, id: 'mx-cap', caption: t('caption', values), vendors })}
<h2 id="about-prices">${t('aboutHeading')}</h2>
<ul class="about">
${about.join('\n')}
</ul>
<p class="note">${t('statusNote')}</p>
<details class="mx-all">
<summary>${t('summary', values)}</summary>
<p class="mx-hint">${t('hint')}</p>
${matrixTable({ lang, id: 'mx-full-cap', caption: t('fullCaption', values), vendors, grouped: true })}
<h2 id="sources">${t('detailsHeading')}</h2>
${details.join('\n')}
<p class="note">${t('sourcesLead', values)} ${sources.join('; ')}.</p>
<p class="note">${escapeHtml(MATRIX.vendor_trademark_note[lang])}</p>
<p class="note">${t('caveat')}</p>
</details>
<p class="dl">${t('download', {
    json: `<a href="${MATRIX_DOWNLOADS.json}" type="application/json">JSON</a>`,
    md: `<a href="${MATRIX_DOWNLOADS.md}" type="text/markdown">Markdown</a>`,
  })}</p>
<h2 id="why">${t('whyHeading')}</h2>
<ul>
${(['why1', 'why2', 'why3'] as const).map((k) => `<li>${t(k, values)}</li>`).join('\n')}
</ul>
<h2 id="more">${t('moreHeading')}</h2>
<ul class="more">
${more.join('\n')}
</ul>
<div class="ctas">
<a class="cta" href="${signup}">${COMPARE_TEXT.cta[lang]}</a>
<p class="fine">${fill(COMPARE_TEXT.ctaFine[lang], values)}</p>
</div>
<p class="tm">${escapeHtml(MATRIX.vendor_trademark_note[lang])}</p>
</main>`;

  return layout(t('title', values), t('description'), appUrl, body, STYLE, {
    path: MATRIX_PATHS[lang],
    demo,
    scheduling,
    signupFrom: MATRIX_FROM,
    lang,
    alternates: MATRIX_PATHS,
  });
}

/** Both languages, by path. */
export const matrixPages = (appUrl: string, demo = false, scheduling = false) =>
  (['en', 'es'] as const).map(
    (lang) => [MATRIX_PATHS[lang], matrixPage(lang, appUrl, demo, scheduling)] as const,
  );

// ---------------------------------------------------------------------------
// The downloads. People paste these into AI tools to make their own judgment,
// so each cell carries its status, plan, source and the day it was read, and
// the caveat comes first.

/** The caveat both files carry near the top. */
export const DOWNLOAD_CAVEAT = {
  en: "Not listed means we didn't find it on their public pages; it doesn't mean they lack it.",
  // es: needs a native read
  es: 'No indicado significa que no lo encontramos en sus páginas públicas; no significa que el proveedor no lo tenga.',
} as const;

/** How to read the files, for a person or an AI tool. English. */
export const HOW_TO_READ = `Each feature has one cell per vendor. "status" is the vendor's own lowest-priced plan that has the feature (included, addon, higher_tier, listed_plan_unknown or not_listed), and "plan" names that plan. "status_at_priced_plan" judges the same feature at the plan named in the vendor's price (included, extra, plan_not_stated or not_listed); it is what the comparison page shows. ${DOWNLOAD_CAVEAT.en} Every cell names the page it was read from (source_url) and the day (checked_on): verify there before you rely on it. ${COMPANY.product}'s own prices are its prices on the day this file was served. Vizito's price is in euros, as published, and is not converted.`;

const MATCH_STATUSES = ['included', 'extra', 'plan_not_stated', 'not_listed'] as const;
const VENDOR_STATUSES = [
  'included',
  'addon',
  'higher_tier',
  'listed_plan_unknown',
  'not_listed',
] as const;

/** The vendor's price for one site, as the downloads list it. */
const vendorRow = (c: MatrixCompetitor) => ({
  id: c.id,
  name: c.name,
  product: c.product,
  alternative_page: c.alt_page,
  priced_plan: c.match.plan,
  price_text: c.match.price_text,
  price_per_year: c.match.year,
  currency: c.match.currency,
  price_is_a_starting_price: c.match.from,
  price_note: noteText(c.match.note),
  price_source_url: c.match.source_url,
  price_checked_on: priceCheckedOn(c),
});

/**
 * GET /compare.json. Its shape:
 * {
 *   name, url, last_checked (ISO date), how_to_read (English), caveat { en, es },
 *   definitions {
 *     vendor_status { <status>: { label { en, es }, meaning { en, es } } },
 *     status_at_priced_plan { <status>: { label { en, es } }, meaning { en, es } }
 *   },
 *   entrisa { name, currency "USD", price_per_location_per_month, price_per_location_per_year,
 *             trial_days, notes }                       (from PRICES and TRIAL_DAYS)
 *   vendors [ { id, name, product, alternative_page (path or null), priced_plan, price_text,
 *               price_per_year (number or null), currency, price_is_a_starting_price,
 *               price_note, price_source_url, price_checked_on } ],
 *   features [ { id, group, group_label { en, es }, label { en, es },
 *                entrisa { status, note { en, es } },
 *                vendors { <vendor id>: { status, plan, status_at_priced_plan, source_url,
 *                                         checked_on, note } } } ]
 * }
 * Rows not shown yet (MATRIX.pending_rows) are a note for us, not for readers:
 * they stay out of both downloads (decision 0079).
 */
export function matrixJson() {
  return {
    name: `${COMPANY.product} feature comparison`,
    url: `${WEBSITE}${MATRIX_PATHS.en}`,
    last_checked: MATRIX.checked_on,
    how_to_read: HOW_TO_READ,
    caveat: { en: DOWNLOAD_CAVEAT.en, es: DOWNLOAD_CAVEAT.es },
    definitions: {
      vendor_status: Object.fromEntries(
        VENDOR_STATUSES.map((s) => [
          s,
          { label: MATRIX.status_labels[s], meaning: MATRIX.status_help[s] },
        ]),
      ),
      status_at_priced_plan: {
        ...Object.fromEntries(MATCH_STATUSES.map((s) => [s, { label: MATRIX.match_labels[s] }])),
        meaning: MATRIX.match_help,
      },
    },
    entrisa: {
      name: COMPANY.product,
      currency: 'USD',
      price_per_location_per_month: PRICES.monthly,
      price_per_location_per_year: PRICES.yearly,
      trial_days: TRIAL_DAYS,
      notes:
        'One price per location covers every feature marked included: no tiers, no add-ons today and no cap on sign-ins. A payment method is required to start the free trial.',
    },
    vendors: MATRIX.competitors.map(vendorRow),
    features: MATRIX.features.map((f) => ({
      id: f.id,
      group: f.group,
      group_label: MATRIX_TEXT[GROUP_TEXT[f.group]],
      label: f.label,
      entrisa: { status: f.entrisa.status, note: f.entrisa.note },
      vendors: Object.fromEntries(
        MATRIX.competitors.map((c) => {
          const cell = f.cells[c.id];
          return [
            c.id,
            {
              status: cell.status,
              plan: cell.plan,
              status_at_priced_plan: cell.match_status,
              source_url: cell.source_url,
              checked_on: cell.checked_on,
              note: noteText(cell.note),
            },
          ];
        }),
      ),
    })),
  };
}

/** A Markdown table cell: no pipes or line breaks to break the row. */
const md = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

/** GET /compare.md: the same content as the JSON, for reading. */
export function matrixMarkdown(): string {
  const vendors: readonly MatrixCompetitor[] = MATRIX.competitors;
  const entrisa = COMPANY.product;
  const label = (s: keyof typeof MATRIX.match_labels) => MATRIX.match_labels[s].en;
  const cellText = (status: (typeof MATCH_STATUSES)[number], plan: string | null) =>
    `${label(status)}${(status === 'included' || status === 'extra') && plan ? ` (${plan})` : ''}`;
  const tableHead = `| Feature | ${entrisa} | ${vendors.map((c) => md(c.product)).join(' | ')} |\n|${' --- |'.repeat(vendors.length + 2)}`;
  const row = (f: MatrixFeature) =>
    `| ${md(f.label.en)} | ${label(f.entrisa.status)} | ${vendors
      .map((c) => md(cellText(f.cells[c.id].match_status, f.cells[c.id].plan)))
      .join(' | ')} |`;
  const priceCells = vendors.map((c) => {
    const figure = vendorFigure(c, 'en');
    return md(`${figure ?? MATRIX_TEXT.noFigure.en} (${c.match.plan})`);
  });
  const priceRow = `| ${MATRIX_TEXT.priceRow.en} | ${dollars(PRICES.yearly)} (${fill(MATRIX_TEXT.entrisaMonthly.en, { monthly: dollars(PRICES.monthly) })}) | ${priceCells.join(' | ')} |`;

  const groups = (Object.keys(GROUP_TEXT) as GroupId[]).map(
    (g) =>
      `| **${MATRIX_TEXT[GROUP_TEXT[g]].en}** |${' |'.repeat(vendors.length + 1)}\n${MATRIX.features
        .filter((f) => f.group === g)
        .map(row)
        .join('\n')}`,
  );

  const notes = MATRIX.features.map((f) => {
    const lines = [
      `- ${entrisa}: ${label(f.entrisa.status)}. ${f.entrisa.note.en}`,
      ...vendors.map((c) => {
        const cell = f.cells[c.id];
        return `- ${c.product}: ${label(cell.match_status)} at the priced plan (${c.match.plan}); vendor status ${MATRIX.status_labels[cell.status].en}${cell.plan ? `, plan ${cell.plan}` : ''}. ${noteText(cell.note)} Source: <${cell.source_url}> (checked ${cell.checked_on})`;
      }),
    ];
    return `### ${f.label.en}\n\n${lines.join('\n')}`;
  });

  return `# ${entrisa} feature comparison

${WEBSITE}${MATRIX_PATHS.en} · Last checked ${MATRIX.checked_on}

> ${DOWNLOAD_CAVEAT.en}

## How to read this

${HOW_TO_READ}

Status at the priced plan: ${MATRIX.match_help.en}

## Prices for one site, for one year

| Product | Plan priced | Price as published | One site, one year | Source | Checked |
| --- | --- | --- | --- | --- | --- |
| ${entrisa} | One price per location | ${dollars(PRICES.monthly)} per location per month, or ${dollars(PRICES.yearly)} per location per year; ${String(TRIAL_DAYS)}-day free trial | ${dollars(PRICES.yearly)} | ${WEBSITE}/#pricing | current |
${vendors
  .map((c) => {
    const v = vendorRow(c);
    return `| ${md(v.product)} | ${md(v.priced_plan)} | ${md(v.price_text)}. ${md(v.price_note)} | ${md(vendorFigure(c, 'en') ?? MATRIX_TEXT.noFigure.en)} | <${v.price_source_url}> | ${v.price_checked_on} |`;
  })
  .join('\n')}

## The ${String(coreFeatures().length)} core rows

${tableHead}
${priceRow}
${coreFeatures().map(row).join('\n')}

## All ${String(MATRIX.features.length)} features

${tableHead}
${priceRow}
${groups.join('\n')}

## Every cell, with its source

${notes.join('\n\n')}

## Names

${MATRIX.vendor_trademark_note.en}
`;
}
