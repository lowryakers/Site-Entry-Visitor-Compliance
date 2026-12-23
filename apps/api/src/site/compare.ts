// The comparison pages (decision 0052): Entrisa beside one competitor, for a
// single plant or warehouse. Every price is dated and linked to the vendor's
// own page; every figure comes from COMPETITORS or PRICES. The words describe
// what Entrisa does today and what the other vendor's page offers, never what
// it lacks, with no adjectives about it.
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { COMPETITORS, type Competitor, type Pair } from './competitors.ts';
import { dollars, publishedOn } from './format.ts';
import { MATRIX_TABLE_STYLE, vendorFeatureTable } from './matrix-table.ts';
import { escapeHtml, layout } from './pages.ts';

export { dollars, publishedOn };

/** The pages' own words, English and Spanish. Served in English (decision
 * 0043); a test keeps every pair whole. `{name}`, `{product}` and the like are
 * filled in per page. */
export const COMPARE_TEXT = {
  h1: {
    en: '{name} alternative for plants and warehouses',
    // es: needs a native read
    es: 'Alternativa a {name} para plantas y almacenes',
  },
  lead: {
    en: '{entrisa} is QR sign-in for visitors, contractors and drivers at small plants and warehouses, at one price per location. Here is its price beside the published plans of {product}, for one site.',
    // es: needs a native read
    es: '{entrisa} es el registro por QR para visitantes, contratistas y conductores en plantas y almacenes pequeños, con un solo precio por ubicación. Aquí está su precio junto a los planes publicados de {product}, para un sitio.',
  },
  pricesHeading: {
    en: 'Price for one site, for one year',
    // es: needs a native read
    es: 'Precio para un sitio, por un año',
  },
  caption: {
    en: 'One site for one year, as published on {date}',
    // es: needs a native read
    es: 'Un sitio por un año, según lo publicado el {date}',
  },
  colPlan: { en: 'Product and plan', es: 'Producto y plan' }, // es: needs a native read
  colPublished: { en: 'Price as published', es: 'Precio publicado' }, // es: needs a native read
  colYear: { en: 'One site, one year', es: 'Un sitio, un año' }, // es: needs a native read
  entrisaYearly: { en: 'Yearly', es: 'Anual' }, // es: needs a native read
  entrisaMonthly: { en: 'Monthly', es: 'Mensual' }, // es: needs a native read
  entrisaYearlyPrice: {
    en: '{price} per location per year',
    // es: needs a native read
    es: '{price} por ubicación al año',
  },
  entrisaMonthlyPrice: {
    en: '{price} per location per month',
    // es: needs a native read
    es: '{price} por ubicación al mes',
  },
  from: { en: 'from {price}', es: 'desde {price}' }, // es: needs a native read
  seePricing: {
    en: 'See their pricing page',
    // es: needs a native read
    es: 'Consulte su página de precios',
  },
  byQuote: { en: 'Pricing by quote', es: 'Precio por cotización' }, // es: needs a native read
  source: {
    en: 'Source: {link}, as published on {date}.',
    // es: needs a native read
    es: 'Fuente: {link}, según lo publicado el {date}.',
  },
  sourceLink: {
    en: '{product} pricing page',
    // es: needs a native read
    es: 'página de precios de {product}',
  },
  entrisaSource: {
    en: '{link} are in US dollars, plus any tax that applies.',
    // es: needs a native read
    es: '{link} están en dólares estadounidenses, más los impuestos que correspondan.',
  },
  entrisaSourceLink: {
    en: '{entrisa}’s published prices',
    // es: needs a native read
    es: 'Los precios publicados de {entrisa}',
  },
  fromTheirPage: {
    en: 'From the {product} pricing page',
    // es: needs a native read
    es: 'De la página de precios de {product}',
  },
  includedHeading: {
    en: 'What’s included in {entrisa}’s price',
    // es: needs a native read
    es: 'Qué incluye el precio de {entrisa}',
  },
  inc1: {
    en: 'Sign-in for visitors, contractors and drivers on their own phone, from a QR poster at your entrance. No app to install. A tablet can be a kiosk too.',
    // es: needs a native read
    es: 'Registro para visitantes, contratistas y conductores en su propio teléfono, desde un póster con código QR en su entrada. Sin aplicación que instalar. Una tableta también puede servir de quiosco.',
  },
  inc2: {
    en: 'Screening questions. An illness answer can stop entry, with your site’s own message.',
    // es: needs a native read
    es: 'Preguntas de salud. Una respuesta sobre enfermedad puede detener la entrada, con el mensaje de su propio sitio.',
  },
  inc3: {
    en: 'Your agreements, signed by drawing or typing a name, in English and Spanish, with the exact wording that was signed kept on the record.',
    // es: needs a native read
    es: 'Sus acuerdos, firmados dibujando o escribiendo un nombre, en inglés y español, con el texto exacto que se firmó guardado en el registro.',
  },
  inc4: {
    en: 'Contractors’ certificates of insurance: uploaded at sign-in, flagged when out of date, with an email to you before one expires.',
    // es: needs a native read
    es: 'Certificados de seguro de los contratistas: se suben al registrarse, se marcan cuando están vencidos y usted recibe un correo antes de que uno venza.',
  },
  inc5: {
    en: 'Who’s on site now, printable, and an evacuation roll call that works without signal.',
    // es: needs a native read
    es: 'Quién está en el sitio ahora, para imprimir, y un pase de lista de evacuación que funciona sin señal.',
  },
  inc6: {
    en: 'An alert to the person a visitor came to see when they arrive: by email, and in Slack, Microsoft Teams or Google Chat if you connect one.',
    // es: needs a native read
    es: 'Un aviso a la persona que el visitante viene a ver cuando llega: por correo, y por Slack, Microsoft Teams o Google Chat si conecta uno.',
  },
  inc7: {
    en: 'An audit packet (PDF) and a spreadsheet (CSV) for any dates up to a year, in one tap each. It helps you keep the visitor records {sqf} ask for.',
    // es: needs a native read
    es: 'Un paquete para auditoría (PDF) y una hoja de cálculo (CSV) para cualquier rango de fechas de hasta un año, con un toque cada uno. Le ayuda a llevar los registros de visitantes que piden {sqf}.',
  },
  sqfLink: { en: 'SQF auditors', es: 'los auditores de SQF' }, // es: needs a native read
  inc8: {
    en: 'Ready-made questions and agreements for food, beverage and supplement plants, and for warehouses, 3PL and manufacturing.',
    // es: needs a native read
    es: 'Preguntas y acuerdos listos para plantas de alimentos, bebidas y suplementos, y para almacenes, operadores logísticos (3PL) y manufactura.',
  },
  extras: {
    en: 'Text-message alerts and printed badges are not part of {entrisa} today.',
    // es: needs a native read
    es: 'Los avisos por mensaje de texto y los gafetes impresos no forman parte de {entrisa} hoy.',
  },
  betterFitHeading: {
    en: 'Where {name} may be a better fit',
    // es: needs a native read
    es: 'En qué casos {name} puede convenir más',
  },
  switchingHeading: { en: 'Switching', es: 'Cómo cambiarse' }, // es: needs a native read
  switch1: {
    en: 'Export your visitor list from {product} (as a CSV file, where your plan offers it) and keep it with your records. {entrisa} doesn’t import it today; your {entrisa} records start with your first sign-in.',
    // es: needs a native read
    es: 'Exporte su lista de visitantes de {product} (como archivo CSV, si su plan lo permite) y guárdela con sus registros. {entrisa} no la importa hoy; sus registros en {entrisa} empiezan con su primer registro de entrada.',
  },
  switch2: {
    en: 'Set up {entrisa} in about ten minutes: your site, your questions and agreements (ready-made for your kind of site), and your team.',
    // es: needs a native read
    es: 'Configure {entrisa} en unos diez minutos: su sitio, sus preguntas y acuerdos (listos para su tipo de sitio) y su equipo.',
  },
  switch3: {
    en: 'Print the QR poster, in English and Spanish, and put it up where visitors arrive.',
    // es: needs a native read
    es: 'Imprima el póster con código QR, en inglés y español, y colóquelo donde llegan los visitantes.',
  },
  quickstartLink: {
    en: 'Read the Quickstart, step by step',
    // es: needs a native read
    es: 'Lea la guía rápida, paso a paso',
  },
  faqHeading: { en: 'Questions', es: 'Preguntas' }, // es: needs a native read
  q1: {
    en: 'How much does {entrisa} cost for one site?',
    // es: needs a native read
    es: '¿Cuánto cuesta {entrisa} para un sitio?',
  },
  a1: {
    en: '{monthly} a month or {yearly} a year per location, with everything above included. The {days}-day free trial needs a payment method; you are not charged until it ends, and not at all if you cancel before then.',
    // es: needs a native read
    es: '{monthly} al mes o {yearly} al año por ubicación, con todo lo anterior incluido. La prueba gratuita de {days} días requiere un método de pago; no se cobra hasta que termina, y nada si cancela antes.',
  },
  q2: {
    en: 'Do visitors need an app or an iPad?',
    // es: needs a native read
    es: '¿Los visitantes necesitan una aplicación o un iPad?',
  },
  a2: {
    en: 'No. Visitors scan the QR poster at your entrance and sign in on their own phone, in English or Spanish. If you want one, a tablet at the door can be a kiosk.',
    // es: needs a native read
    es: 'No. Los visitantes escanean el póster con código QR en su entrada y se registran en su propio teléfono, en inglés o español. Si lo desea, una tableta en la puerta puede servir de quiosco.',
  },
  q3: {
    en: 'Can I bring my visitor records from {product}?',
    // es: needs a native read
    es: '¿Puedo traer mis registros de visitantes de {product}?',
  },
  a3: {
    en: 'Not today. Keep the export from {product} with your records. Your {entrisa} records start with your first sign-in, and you can download them as a spreadsheet (CSV) at any time.',
    // es: needs a native read
    es: 'Hoy no. Guarde la exportación de {product} con sus registros. Sus registros en {entrisa} empiezan con su primer registro de entrada, y puede descargarlos como hoja de cálculo (CSV) en cualquier momento.',
  },
  cta: { en: 'Start free trial', es: 'Comenzar prueba gratis' }, // es: needs a native read
  ctaFine: {
    en: '{days}-day free trial · {monthly} a month per location · Cancel anytime',
    // es: needs a native read
    es: 'Prueba gratis de {days} días · {monthly} al mes por ubicación · Cancele cuando quiera',
  },
} as const satisfies Record<string, Pair>;

type Key = keyof typeof COMPARE_TEXT;

/** Where the SQF statement points: the standard's owner, not a reading of it. */
export const SQF_SOURCE = 'https://www.sqfi.com/';

/** One string in English, its placeholders filled. Values are HTML already. */
const t = (key: Key, values: Record<string, string> = {}) =>
  COMPARE_TEXT[key].en.replace(/\{(\w+)\}/g, (m, name: string) => values[name] ?? m);

const outbound = (href: string, text: string) =>
  `<a href="${escapeHtml(href)}" rel="nofollow">${text}</a>`;

/** The FAQ: question and answer as HTML, used by the page and its JSON-LD. */
const faq = (c: Competitor, product: string) => {
  const values = {
    entrisa: escapeHtml(COMPANY.product),
    product,
    monthly: dollars(PRICES.monthly),
    yearly: dollars(PRICES.yearly),
    days: String(TRIAL_DAYS),
  };
  return (['1', '2', '3'] as const).map((n) => ({
    q: t(`q${n}`, values),
    a: t(`a${n}`, values),
  }));
};

const COMPARE_STYLE = `
.cmp .lead{font-size:1.1rem;color:var(--muted)}
.cmp table{margin:1rem 0 .75rem}
.cmp caption{text-align:left;font-weight:600;padding:0 0 .5rem}
.cmp th,.cmp td{overflow-wrap:break-word;hyphens:manual}
@media (max-width:480px){.cmp table{font-size:.875rem}.cmp th,.cmp td{padding:.4rem .35rem}}
.cmp tr.us th,.cmp tr.us td{background:var(--mint-100)}
.cmp .src{color:var(--muted);font-size:.95rem}
.cmp .src a,.cmp .tm a{display:inline-block;min-height:24px}
.cmp h3{margin-top:1.5rem}
.cmp details.faq{border-bottom:1px solid var(--line);padding:.25rem 0}
.cmp details.faq summary{cursor:pointer;font-weight:700;min-height:44px;display:flex;align-items:center;padding:.5rem 0}
.cmp details.faq p{margin:0 0 1rem}
.cmp .ctas{margin:2.5rem 0 1rem}
.cmp .fine{color:var(--muted);font-size:.95rem;margin:.75rem 0 0}
.cmp .tm{color:var(--muted);font-size:.9rem;border-top:1px solid var(--line);padding-top:1rem;margin-top:3rem}
`;

/** One comparison page. */
export function comparePage(
  c: Competitor,
  appUrl: string,
  demo = false,
  scheduling = false,
): string {
  const name = escapeHtml(c.name);
  const product = escapeHtml(c.product);
  const entrisa = escapeHtml(COMPANY.product);
  const date = publishedOn(c.checkedOn);
  const signup = `${escapeHtml(appUrl)}/signup?from=${c.slug}`;

  const yearCell = (perYear: number | null, from = false) =>
    perYear === null
      ? t('seePricing')
      : from
        ? t('from', { price: dollars(perYear) })
        : dollars(perYear);

  const rows = [
    `<tr class="us"><th scope="row">${entrisa} ${t('entrisaYearly')}</th><td>${t('entrisaYearlyPrice', { price: dollars(PRICES.yearly) })}</td><td class="n">${dollars(PRICES.yearly)}</td></tr>`,
    `<tr class="us"><th scope="row">${entrisa} ${t('entrisaMonthly')}</th><td>${t('entrisaMonthlyPrice', { price: dollars(PRICES.monthly) })}</td><td class="n">${dollars(PRICES.monthly * 12)}</td></tr>`,
    ...c.plans.map(
      (plan) =>
        `<tr data-plan><th scope="row">${product} ${escapeHtml(plan.name)}</th><td>${escapeHtml(plan.price.en).replace(/\//g, '/<wbr>')}</td><td class="n">${yearCell(plan.perYearForOneSite, plan.from)}</td></tr>`,
    ),
    ...(c.byQuote ?? []).map(
      (v) =>
        `<tr data-plan><th scope="row">${escapeHtml(v.name)}</th><td>${t('byQuote')}</td><td class="n">${t('seePricing')}</td></tr>`,
    ),
  ];
  const sources = [
    t('source', {
      link: outbound(c.sourceUrl, t('sourceLink', { product })),
      date,
    }),
    ...(c.byQuote ?? []).map((v) =>
      t('source', {
        link: outbound(v.sourceUrl, t('sourceLink', { product: escapeHtml(v.name) })),
        date: publishedOn(v.checkedOn),
      }),
    ),
    t('entrisaSource', { link: `<a href="/#pricing">${t('entrisaSourceLink', { entrisa })}</a>` }),
  ];
  const notes = [c.freePlan, ...c.notes];
  const questions = faq(c, product);

  const body = `<main class="doc cmp">
<h1>${t('h1', { name })}</h1>
<p class="lead">${t('lead', { entrisa, product })}</p>
<h2 id="prices">${t('pricesHeading')}</h2>
<table>
<caption>${t('caption', { date })}</caption>
<thead><tr><th scope="col">${t('colPlan')}</th><th scope="col">${t('colPublished')}</th><th scope="col">${t('colYear')}</th></tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>
${sources.map((s) => `<p class="src">${s}</p>`).join('\n')}
<h3>${t('fromTheirPage', { product })}</h3>
<ul>
${notes.map((n) => `<li>${escapeHtml(n.en)}</li>`).join('\n')}
</ul>
<h2 id="included">${t('includedHeading', { entrisa })}</h2>
<ul>
${(['inc1', 'inc2', 'inc3', 'inc4', 'inc5', 'inc6', 'inc7', 'inc8'] as const)
  .map((k) => `<li>${t(k, { sqf: outbound(SQF_SOURCE, t('sqfLink')) })}</li>`)
  .join('\n')}
</ul>
<p>${t('extras', { entrisa })}</p>
${vendorFeatureTable(`/${c.slug}`, name)}
<h2 id="better-fit">${t('betterFitHeading', { name })}</h2>
<ul>
${c.betterFit.map((line) => `<li>${escapeHtml(line.en)}</li>`).join('\n')}
</ul>
<h2 id="switching">${t('switchingHeading')}</h2>
<ol>
<li>${t('switch1', { entrisa, product })}</li>
<li>${t('switch2', { entrisa })}</li>
<li>${t('switch3')}</li>
</ol>
<p><a href="/quickstart">${t('quickstartLink')}</a></p>
<h2 id="faq">${t('faqHeading')}</h2>
${questions.map((x) => `<details class="faq"><summary>${x.q}</summary><p>${x.a}</p></details>`).join('\n')}
<div class="ctas">
<a class="cta" href="${signup}">${t('cta')}</a>
<p class="fine">${t('ctaFine', { days: String(TRIAL_DAYS), monthly: dollars(PRICES.monthly) })}</p>
</div>
<p class="tm">${escapeHtml(c.trademarkNote.en)}</p>
</main>`;

  const path = `/${c.slug}`;
  const plain = (html: string) =>
    html
      .replace(/<[^>]+>/g, '')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  return layout(c.title, c.description.en, appUrl, body, COMPARE_STYLE + MATRIX_TABLE_STYLE, {
    path,
    demo,
    scheduling,
    signupFrom: c.slug,
    // The page's own node; layout() adds the Organization, the WebPage and
    // the breadcrumb around it (decision 0054).
    jsonLd: [
      {
        '@type': 'FAQPage',
        url: `${COMPANY.website.replace(/\/+$/, '')}${path}`,
        mainEntity: questions.map((x) => ({
          '@type': 'Question',
          name: plain(x.q),
          acceptedAnswer: { '@type': 'Answer', text: plain(x.a) },
        })),
      },
    ],
  });
}

/** Every comparison page, by path. */
export const comparePages = (appUrl: string, demo = false, scheduling = false) =>
  COMPETITORS.map((c) => [`/${c.slug}`, comparePage(c, appUrl, demo, scheduling)] as const);
