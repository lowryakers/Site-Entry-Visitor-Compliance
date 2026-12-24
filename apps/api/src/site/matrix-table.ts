// The feature comparison's words and tables (decision 0066), shared by /compare
// and /es/compare (compare-matrix.ts) and the four alternative pages
// (compare.ts), which show the same price row and core rows for one vendor.
//
// Every cell comes from MATRIX (feature-matrix.ts) and every Entrisa figure
// from PRICES and TRIAL_DAYS: nothing here types a price, a status or a
// vendor's address. A cell shows its status as a word; a symbol beside it is
// hidden from screen readers, and meaning never rests on colour or symbol.
// Vendors' own words (names, plans, notes, price text) stay English on the
// Spanish page, marked lang="en".
import { COMPANY } from '@app/shared/legal';
import { PRICES } from '@app/shared/plans';
import type { Pair } from './competitors.ts';
import {
  type GroupId,
  MATRIX,
  type MatchStatus,
  type MatrixCompetitor,
  type MatrixFeature,
} from './feature-matrix.ts';
import { dollars, euros } from './format.ts';
import { escapeHtml, type Lang } from './pages.ts';

/** The feature comparison's own words. `{monthly}`-style placeholders are
 * filled per page; values are HTML already. A test keeps every pair whole. */
export const MATRIX_TEXT = {
  title: {
    en: 'Visitor Sign-In Software Comparison ({year}) | Entrisa',
    // es: needs a native read
    es: 'Comparativa de registro de visitantes ({year}) | Entrisa',
  },
  description: {
    en: 'Entrisa beside Envoy, Sign In App, Greetly, FacilityOS and Vizito: what one site costs a year and what each plan includes, every cell dated and linked.',
    // es: needs a native read
    es: 'Entrisa junto a Envoy, Sign In App, Greetly, FacilityOS y Vizito: lo que cuesta un sitio al año y lo que incluye cada plan, con fecha y enlace.',
  },
  h1: {
    en: 'Every feature, one price: {monthly} a month per location',
    // es: needs a native read
    es: 'Todas las funciones, un solo precio: {monthly} al mes por ubicación',
  },
  lead: {
    en: '{yearly} billed yearly. Here is what five other visitor sign-in products say they include, plan by plan, and the day we read each page.',
    // es: needs a native read
    es: '{yearly} facturados al año. Esto es lo que otros cinco productos de registro de visitantes dicen incluir, plan por plan, y el día en que leímos cada página.',
  },
  otherLang: {
    en: 'Leer en español',
    // es: needs a native read
    es: 'Read in English',
  },
  caption: {
    en: 'What one site costs per year, and what each plan includes. Prices and features as published on {date}.',
    // es: needs a native read
    es: 'Lo que cuesta un sitio al año y lo que incluye cada plan. Precios y funciones según lo publicado el {date}.',
  },
  hint: {
    en: 'Swipe sideways to see every vendor.',
    // es: needs a native read
    es: 'Deslice hacia los lados para ver a todos los proveedores.',
  },
  colFeature: {
    en: 'Feature',
    // es: needs a native read
    es: 'Función',
  },
  priceRow: {
    en: 'What one site costs per year',
    // es: needs a native read
    es: 'Lo que cuesta un sitio al año',
  },
  entrisaMonthly: {
    en: 'or {monthly} a month, billed monthly',
    // es: needs a native read
    es: 'o {monthly} al mes, con facturación mensual',
  },
  from: {
    en: 'from {price}',
    // es: needs a native read
    es: 'desde {price}',
  },
  noFigure: {
    en: 'See their pricing page',
    // es: needs a native read
    es: 'Consulte su página de precios',
  },
  aboutHeading: {
    en: 'About these prices',
    // es: needs a native read
    es: 'Sobre estos precios',
  },
  sourceLink: {
    en: '{product} pricing page',
    // es: needs a native read
    es: 'Página de precios de {product}',
  },
  asPublished: {
    en: 'as published on {date}',
    // es: needs a native read
    es: 'según lo publicado el {date}',
  },
  statusNote: {
    en: 'Status is for the plan named in the price row. Not listed means we did not find it on their public pages; it does not mean they lack it.',
    // es: needs a native read
    es: 'El estado corresponde al plan indicado en la fila de precios. No indicado significa que no lo encontramos en sus páginas públicas; no significa que el proveedor no lo tenga.',
  },
  summary: {
    en: 'See all {count} features and sources',
    // es: needs a native read
    es: 'Ver las {count} funciones y las fuentes',
  },
  fullCaption: {
    en: 'All {count} features, plan by plan. Prices and features as published on {date}.',
    // es: needs a native read
    es: 'Las {count} funciones, plan por plan. Precios y funciones según lo publicado el {date}.',
  },
  groupSignin: {
    en: 'Signing in',
    // es: needs a native read
    es: 'Registro',
  },
  groupAgreements: {
    en: 'Screening and agreements',
    // es: needs a native read
    es: 'Preguntas de salud y acuerdos',
  },
  groupRecords: {
    en: 'Contractors, safety and records',
    // es: needs a native read
    es: 'Contratistas, seguridad y registros',
  },
  groupGaps: {
    en: 'Where others offer more today (Entrisa does not)',
    // es: needs a native read
    es: 'Donde otros ofrecen más hoy (Entrisa no)',
  },
  detailsHeading: {
    en: 'Details and sources for each row',
    // es: needs a native read
    es: 'Detalles y fuentes de cada fila',
  },
  cellSource: {
    en: 'source, checked {date}',
    // es: needs a native read
    es: 'fuente, revisada el {date}',
  },
  sourcesLead: {
    en: 'Prices and features as published on {date}. Sources:',
    // es: needs a native read
    es: 'Precios y funciones según lo publicado el {date}. Fuentes:',
  },
  caveat: {
    en: 'Not listed means we did not find the feature on the public pages we checked on that date; it does not mean the vendor lacks it. Check their pages before you decide.',
    // es: needs a native read
    es: 'No indicado significa que no encontramos la función en las páginas públicas que revisamos en esa fecha; no significa que el proveedor no la tenga. Consulte sus páginas antes de decidir.',
  },
  download: {
    en: 'Download the full comparison data: {json} · {md}. Written to be read by people and pasted into an AI tool; every cell has its status, plan, source and the date we checked.',
    // es: needs a native read
    es: 'Descargue los datos completos de la comparación: {json} · {md}. Pensados para leerse y para pegarse en una herramienta de inteligencia artificial; cada celda tiene su estado, plan, fuente y la fecha de revisión.',
  },
  whyHeading: {
    en: 'Why sites pick Entrisa',
    // es: needs a native read
    es: 'Por qué los sitios eligen Entrisa',
  },
  why1: {
    en: '<strong>One price, nothing to unlock.</strong> {monthly} a month per location ({yearly} billed yearly) covers every row marked Included, with no tiers, no add-ons today and no cap on sign-ins.',
    // es: needs a native read
    es: '<strong>Un precio, nada que desbloquear.</strong> {monthly} al mes por ubicación ({yearly} facturados al año) cubre cada fila marcada como Incluido, sin niveles, sin complementos hoy y sin límite de registros.',
  },
  why2: {
    en: '<strong>Built for the audit.</strong> Signed wording kept by revision, a one-click PDF audit packet, certificate-of-insurance tracking and an evacuation roll call, with ready-made industry templates for food plants and warehouses.',
    // es: needs a native read
    es: '<strong>Hecha para la auditoría.</strong> El texto firmado se guarda por revisión, un paquete de auditoría en PDF con un clic, seguimiento de certificados de seguro y un pase de lista de evacuación, con plantillas por industria listas para plantas de alimentos y almacenes.',
  },
  why3: {
    en: '<strong>Nothing to install.</strong> Visitors scan a QR code on their own phone, in English or Spanish. No app, no tablet, no per-visitor limit.',
    // es: needs a native read
    es: '<strong>Nada que instalar.</strong> Los visitantes escanean un código QR en su propio teléfono, en inglés o en español. Sin aplicación, sin tableta y sin límite por visitante.',
  },
  moreHeading: {
    en: 'More comparisons',
    // es: needs a native read
    es: 'Más comparaciones',
  },
  altLink: {
    en: '{name} alternative',
    // es: needs a native read
    es: 'Alternativa a {name} (en inglés)',
  },
  costLink: {
    en: 'What visitor management software costs',
    // es: needs a native read
    es: 'Cuánto cuesta un software de gestión de visitantes',
  },
  quickstartLink: {
    en: 'Quickstart, step by step',
    // es: needs a native read
    es: 'Guía rápida, paso a paso (en inglés)',
  },
  noteAtSource: {
    en: 'See the source for the details.',
    // es: needs a native read
    es: 'Consulte la fuente para ver los detalles.',
  },
  // The alternative pages' two-column table (served in English, decision 0052).
  vendorCaption: {
    en: '{entrisa} and {name}, feature by feature',
    // es: needs a native read
    es: '{entrisa} y {name}, función por función',
  },
  seeAll: {
    en: 'See all five vendors',
    // es: needs a native read
    es: 'Ver a los cinco proveedores',
  },
} as const satisfies Record<string, Pair>;

export type MatrixKey = keyof typeof MATRIX_TEXT;

/**
 * Phrases the public site never prints, on a page or in a file (Lowry's rule 1;
 * test/support/banned-phrases.ts is the check). A data note that contains one
 * stays in feature-matrix.ts word for word, and the page and the downloads show
 * "See the source for the details." with the cell's source link instead
 * (decision 0066). Today that is one cell: Envoy's certificate-of-insurance note.
 */
const NEVER_PRINTED =
  /SQF compliant|\bcertified\b|compliant with|guarantees compliance|audit-proof|approved by|\battorney|\blawyer|legal review|\bCPA\b|reviewed by counsel/i;

/** A data note as the site may print it, in English, or null when it may not. */
export const printableNote = (note: string): string | null =>
  NEVER_PRINTED.test(note) ? null : note;

/** A vendor's note as HTML: its own English words (lang="en" on the Spanish
 * page), or the pointer to its source when the site may not print them. */
export const noteHtml = (note: string, lang: Lang): string => {
  const printable = printableNote(note);
  return printable === null
    ? fill(MATRIX_TEXT.noteAtSource[lang])
    : `<span${lang === 'en' ? '' : ' lang="en"'}>${escapeHtml(printable)}</span>`;
};

/** A vendor's note as plain English text, for the downloads. */
export const noteText = (note: string): string =>
  printableNote(note) ?? MATRIX_TEXT.noteAtSource.en;

export const fill = (s: string, values: Record<string, string> = {}) =>
  s.replace(/\{(\w+)\}/g, (m, name: string) => values[name] ?? m);

/** One string of MATRIX_TEXT in a language, its placeholders filled. */
export const mt = (key: MatrixKey, lang: Lang, values: Record<string, string> = {}) =>
  fill(MATRIX_TEXT[key][lang], values);

/** Each group's heading, in the data's order. */
export const GROUP_TEXT: Record<GroupId, MatrixKey> = {
  signin: 'groupSignin',
  agreements: 'groupAgreements',
  records: 'groupRecords',
  gaps: 'groupGaps',
};

/** The features the simple tables show, in MATRIX.core_rows' order. */
export const coreFeatures = (): MatrixFeature[] =>
  MATRIX.core_rows.map((id) => {
    const feature = MATRIX.features.find((f) => f.id === id);
    if (!feature) throw new Error(`core row ${id} is not a feature`);
    return feature;
  });

/** A vendor's figure for one site for a year, as published: "$4,344", "from
 * $2,700", "€1,199.40"; null when the data has none. */
export const vendorFigure = (c: MatrixCompetitor, lang: Lang): string | null => {
  const { year, currency, from } = c.match;
  if (year === null) return null;
  const price = currency === 'EUR' ? euros(year) : dollars(year);
  return from ? mt('from', lang, { price }) : price;
};

/** The aria-hidden symbol beside each status word. */
const SYMBOL: Record<MatchStatus | 'not_offered', string> = {
  included: '✓',
  extra: '+',
  plan_not_stated: '?',
  not_listed: '–',
  not_offered: '–',
};

/** The status word, with its symbol hidden from screen readers. */
export const statusWord = (status: MatchStatus | 'not_offered', lang: Lang) =>
  `<span class="w"><span aria-hidden="true">${SYMBOL[status]}</span> ${escapeHtml(MATRIX.match_labels[status][lang])}</span>`;

const vendorLang = (lang: Lang) => (lang === 'en' ? '' : ' lang="en"');

/** A line under a cell's word: a plan name, the vendor's own words. */
const planLine = (plan: string | null, lang: Lang) =>
  plan ? `<span class="p"${vendorLang(lang)}>${escapeHtml(plan)}</span>` : '';

/** One vendor's cell for a feature: the word for its status at the priced
 * plan, and (where it is included or costs extra) the plan it first appears in. */
export const vendorCell = (f: MatrixFeature, c: MatrixCompetitor, lang: Lang) => {
  const cell = f.cells[c.id];
  const plan = cell.match_status === 'included' || cell.match_status === 'extra' ? cell.plan : null;
  return `<td class="s-${cell.match_status}">${statusWord(cell.match_status, lang)}${planLine(plan, lang)}</td>`;
};

const entrisaCell = (f: MatrixFeature, lang: Lang) =>
  `<td class="us s-${f.entrisa.status}">${statusWord(f.entrisa.status, lang)}</td>`;

const featureRow = (f: MatrixFeature, vendors: readonly MatrixCompetitor[], lang: Lang) =>
  `<tr><th scope="row">${escapeHtml(f.label[lang])}</th>${entrisaCell(f, lang)}${vendors.map((c) => vendorCell(f, c, lang)).join('')}</tr>`;

/** The price row: Entrisa's yearly price from PRICES, and each vendor's figure
 * with the plan it is for. */
const priceRow = (vendors: readonly MatrixCompetitor[], lang: Lang) => {
  const entrisa = `<td class="us"><span class="fig">${dollars(PRICES.yearly)}</span><span class="p">${mt('entrisaMonthly', lang, { monthly: dollars(PRICES.monthly) })}</span></td>`;
  const cells = vendors.map((c) => {
    const figure = vendorFigure(c, lang);
    return `<td>${figure === null ? `<span class="fig-none">${mt('noFigure', lang)}</span>` : `<span class="fig">${figure}</span>`}${planLine(c.match.plan, lang)}</td>`;
  });
  return `<tr class="price"><th scope="row">${mt('priceRow', lang)}</th>${entrisa}${cells.join('')}</tr>`;
};

/** A comparison table in its own scroll region (WCAG 1.4.10 allows a
 * two-dimensional table to scroll inside its region; the page never does). */
export function matrixTable(options: {
  lang: Lang;
  id: string;
  caption: string;
  vendors: readonly MatrixCompetitor[];
  /** Grouped: every feature, a tbody per group. Otherwise the core rows. */
  grouped?: boolean;
}): string {
  const { lang, id, caption, vendors, grouped = false } = options;
  const columns = 2 + vendors.length;
  const head = `<thead><tr><th scope="col">${mt('colFeature', lang)}</th><th scope="col" class="us">${escapeHtml(COMPANY.product)}</th>${vendors
    .map((c) => `<th scope="col"${vendorLang(lang)}>${escapeHtml(c.product)}</th>`)
    .join('')}</tr></thead>`;
  const bodies = grouped
    ? [
        `<tbody>${priceRow(vendors, lang)}</tbody>`,
        ...(Object.keys(GROUP_TEXT) as GroupId[]).map((group) => {
          const rows = MATRIX.features.filter((f) => f.group === group);
          return `<tbody><tr class="grp"><th scope="rowgroup" colspan="${String(columns)}"><span>${mt(GROUP_TEXT[group], lang)}</span></th></tr>${rows.map((f) => featureRow(f, vendors, lang)).join('')}</tbody>`;
        }),
      ]
    : [
        `<tbody>${priceRow(vendors, lang)}${coreFeatures()
          .map((f) => featureRow(f, vendors, lang))
          .join('')}</tbody>`,
      ];
  return `<div class="mx-scroll" role="region" aria-labelledby="${id}" tabindex="0">
<table class="mx-table">
<caption id="${id}"><span>${caption}</span></caption>
${head}
${bodies.join('\n')}
</table>
</div>`;
}

/** The matrix vendor shown on an alternative page (by its alt_page), if any. */
export const matrixVendorFor = (path: string): MatrixCompetitor | undefined =>
  MATRIX.competitors.find((c) => c.alt_page === path);

/** An alternative page's table: Entrisa and that one vendor, the price row and
 * the core rows, and a link to every vendor. English, as those pages are. */
export function vendorFeatureTable(path: string, name: string): string {
  const vendor = matrixVendorFor(path);
  if (!vendor) return '';
  const lang = 'en';
  return `<p class="mx-hint">${mt('hint', lang)}</p>
${matrixTable({
  lang,
  id: 'mx-vendor-cap',
  caption: mt('vendorCaption', lang, { entrisa: escapeHtml(COMPANY.product), name }),
  vendors: [vendor],
})}
<p class="mx-all-link"><a href="/compare">${mt('seeAll', lang)}</a></p>`;
}

/** The tables' rules, for /compare and the alternative pages. Colours are
 * each 4.5:1 or more against their cell (axe checks them). */
export const MATRIX_TABLE_STYLE = `
.mx-hint{display:none;font-size:15px;color:var(--muted);margin:1rem 0 .25rem}
@media (max-width:1100px){.mx-hint{display:block}}
.mx-scroll{overflow-x:auto;max-width:100%;margin:.5rem 0 1rem;border:1px solid var(--line);border-radius:8px;background:#fff;-webkit-overflow-scrolling:touch}
.mx-scroll:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
.mx-scroll table{width:100%;border-collapse:separate;border-spacing:0;font-size:15px;line-height:1.4;background:#fff;margin:0}
.mx-scroll caption{text-align:left;font-weight:600;padding:.75rem .75rem .5rem;caption-side:top}
.mx-scroll caption span{display:inline-block;position:sticky;left:.75rem;max-width:min(100%,calc(100vw - 64px))}
.mx-scroll th,.mx-scroll td{border:0;border-top:1px solid var(--line);border-left:1px solid var(--line);padding:.55rem .6rem;text-align:left;vertical-align:top;overflow-wrap:break-word;min-width:7.5rem}
.mx-scroll tr>:first-child{border-left:0}
.mx-scroll thead th{background:#14352d;color:#fff;font-weight:700;border-top:0}
.mx-scroll thead th.us{background:#0b6b4f}
.mx-scroll th[scope=row],.mx-scroll thead th:first-child{position:sticky;left:0;z-index:1;min-width:9.5rem;max-width:12rem;background:#fff;font-weight:600;box-shadow:1px 0 0 var(--line)}
.mx-scroll thead th:first-child{z-index:2;background:#14352d}
.mx-scroll td.us{background:#e5f5ee}
.mx-scroll tr.price th[scope=row],.mx-scroll tr.price td{background:#fff8e1}
.mx-scroll tr.price td.us{background:#ffeeb0}
.mx-scroll tr.grp th{background:#dfeae6;font-weight:700;font-size:15px}
.mx-scroll tr.grp th span{position:sticky;left:.6rem}
.mx-scroll .w{display:block;font-weight:600}
.mx-scroll .p{display:block;font-size:12.5px;color:var(--muted);margin-top:2px}
.mx-scroll .fig{display:block;font-weight:700;font-size:16px}
.mx-scroll .s-included .w{color:#0b6b4f}
.mx-scroll .s-extra .w{color:#a1360c}
.mx-scroll .s-plan_not_stated .w{color:#2d4f8a}
.mx-scroll .s-not_listed .w{color:#4b5563}
.mx-scroll .s-not_offered .w{color:#6b2a2a}
@media (min-width:1024px){.mx-scroll th[scope=row],.mx-scroll thead th:first-child{min-width:14rem;max-width:18rem}}
.mx-all-link a{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
@media print{
  .mx-hint{display:none}
  .mx-scroll{overflow:visible;border:0}
  .mx-scroll table{font-size:9pt}
  .mx-scroll th,.mx-scroll td{min-width:0;max-width:none;position:static;padding:3px 4px}
  .mx-scroll .p{font-size:8pt}
}
`;
