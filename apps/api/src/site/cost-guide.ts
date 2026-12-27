// The cost guide (decision 0063): what visitor management software costs for
// one site for a year, in English at /visitor-management-software-cost and in
// Spanish at /es/visitor-management-software-cost.
//
// Every competitor figure, date and source comes from COMPETITORS (decision
// 0052), and Entrisa's from PRICES and TRIAL_DAYS: a test refuses any other
// number on the page. A vendor with no verified US-dollar figure shows none.
// The words say what drives the cost and what Entrisa does today, never what
// another vendor lacks. Price text quoted from a vendor's page stays in the
// vendor's English on the Spanish page, marked lang="en".
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { COMPARE_TEXT, dollars, publishedOn, SQF_SOURCE } from './compare.ts';
import { type Competitor, type CompetitorPlan, COMPETITORS, type Pair } from './competitors.ts';
import { escapeHtml, type Lang, layout } from './pages.ts';
import { COST_GUIDE_PATHS } from './registry.ts';

export { COST_GUIDE_PATHS };

/** The sign-up link's `from`, for both languages. */
export const COST_GUIDE_FROM = 'cost-guide';

/** The page's own words. `{name}`-style placeholders are filled per page;
 * values are HTML already. A test keeps every pair whole. */
export const COST_TEXT = {
  title: {
    en: 'Visitor Management Software Cost ({year}) | Entrisa',
    // es: needs a native read
    es: 'Costo del software de gestión de visitantes ({year}) | Entrisa',
  },
  description: {
    en: 'What visitor management software costs for one site for a year: published prices from the main vendors, each dated and linked, and what drives the cost.',
    // es: needs a native read
    es: 'Cuánto cuesta al año un software de gestión de visitantes para un sitio: precios publicados de los proveedores, con fecha y enlace, y qué hace subir el costo.',
  },
  h1: {
    en: 'How much does visitor management software cost?',
    // es: needs a native read
    es: '¿Cuánto cuesta un software de gestión de visitantes?',
  },
  lead: {
    en: 'Prices for visitor sign-in software for one site, as each vendor publishes them, with the day they were read and a link to the vendor’s page. {entrisa} is one of the products in the table; it is ours.',
    // es: needs a native read
    es: 'Precios de software de registro de visitantes para un sitio, tal como cada proveedor los publica, con el día en que se consultaron y un enlace a la página del proveedor. {entrisa} es uno de los productos de la tabla; es el nuestro.',
  },
  otherLang: {
    en: 'Leer en español',
    // es: needs a native read
    es: 'Read in English',
  },
  tableHeading: {
    en: 'Published prices for one site, for one year',
    // es: needs a native read
    es: 'Precios publicados para un sitio, por un año',
  },
  caption: {
    en: 'One site for one year. Each price is as published on the date beside it.',
    // es: needs a native read
    es: 'Un sitio por un año. Cada precio es el publicado en la fecha que lo acompaña.',
  },
  colProduct: {
    en: 'Product and plan',
    // es: needs a native read
    es: 'Producto y plan',
  },
  colPublished: {
    en: 'Price as published',
    // es: needs a native read
    es: 'Precio publicado',
  },
  colYear: {
    en: 'One site, one year',
    // es: needs a native read
    es: 'Un sitio, un año',
  },
  colSource: {
    en: 'Source',
    // es: needs a native read
    es: 'Fuente',
  },
  entrisaYearly: {
    en: 'Yearly',
    // es: needs a native read
    es: 'Anual',
  },
  entrisaMonthly: {
    en: 'Monthly',
    // es: needs a native read
    es: 'Mensual',
  },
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
  entrisaSource: {
    en: 'Our current price',
    // es: needs a native read
    es: 'Nuestro precio actual',
  },
  from: {
    en: 'from {price}',
    // es: needs a native read
    es: 'desde {price}',
  },
  notVerified: {
    en: 'Currency varies; not verified in US dollars',
    // es: needs a native read
    es: 'La moneda varía; no verificado en dólares estadounidenses',
  },
  byQuote: {
    en: 'By quote',
    // es: needs a native read
    es: 'Por cotización',
  },
  pricingPage: {
    en: '{product} pricing page',
    // es: needs a native read
    es: 'Página de precios de {product}',
  },
  asPublished: {
    en: 'as published on {date}',
    // es: needs a native read
    es: 'según lo publicado el {date}',
  },
  currency: {
    en: 'Prices are in US dollars, before any tax. A price nobody has verified in US dollars shows no figure. Prices change; check each vendor’s page.',
    // es: needs a native read
    es: 'Los precios están en dólares estadounidenses, antes de impuestos. Un precio que nadie ha verificado en dólares estadounidenses no muestra cifra. Los precios cambian; consulte la página de cada proveedor.',
  },
  freePlan: {
    en: '{product} has a free plan. {text}',
    // es: needs a native read
    es: '{product} tiene un plan gratuito. {text}',
  },
  driversHeading: {
    en: 'What drives the cost',
    // es: needs a native read
    es: 'Qué determina el costo',
  },
  driverUnit: {
    en: '<strong>Per location or per sign-in.</strong> Most published plans are priced per location (or site), by the month or the year. Some free or entry plans limit how many sign-ins you get a month.',
    // es: needs a native read
    es: '<strong>Por ubicación o por registro.</strong> La mayoría de los planes publicados tienen precio por ubicación (o sitio), al mes o al año. Algunos planes gratuitos o básicos limitan cuántos registros recibe al mes.',
  },
  driverBilling: {
    en: '<strong>Monthly or yearly.</strong> Many prices are quoted per month but billed yearly, so compare the total for a year, as the table does.',
    // es: needs a native read
    es: '<strong>Mensual o anual.</strong> Muchos precios se indican por mes pero se facturan por año, así que compare el total de un año, como lo hace la tabla.',
  },
  driverAddOns: {
    en: '<strong>Add-ons and higher plans.</strong> QR or touchless sign-in, printed badges, text-message alerts and ID checks can sit on a higher plan or be sold as an add-on. Check what is in the plan you are pricing.',
    // es: needs a native read
    es: '<strong>Complementos y planes superiores.</strong> El registro por QR o sin contacto, los gafetes impresos, los avisos por mensaje de texto y la verificación de identificación pueden estar en un plan superior o venderse como complemento. Revise qué incluye el plan que está cotizando.',
  },
  driverHardware: {
    en: '<strong>Hardware.</strong> A front-desk kiosk needs a tablet such as an iPad, and printed badges need a printer. Some plans include an iPad. Visitors who sign in on their own phone need no hardware.',
    // es: needs a native read
    es: '<strong>Equipo.</strong> Un quiosco en la recepción necesita una tableta, como un iPad, y los gafetes impresos necesitan una impresora. Algunos planes incluyen un iPad. Los visitantes que se registran en su propio teléfono no necesitan equipo.',
  },
  driverSites: {
    en: '<strong>Number of sites.</strong> A price per location is paid once for each site. Enterprise plans are often priced by quote.',
    // es: needs a native read
    es: '<strong>Número de sitios.</strong> Un precio por ubicación se paga una vez por cada sitio. Los planes empresariales suelen tener precio por cotización.',
  },
  entrisaModel: {
    en: '{entrisa} is one price per location, with no tiers. QR sign-in on the visitor’s own phone is included.',
    // es: needs a native read
    es: '{entrisa} tiene un solo precio por ubicación, sin niveles. El registro por QR en el teléfono del visitante está incluido.',
  },
  getHeading: {
    en: 'What you get for {yearly} a year',
    // es: needs a native read
    es: 'Lo que recibe por {yearly} al año',
  },
  faqHeading: {
    en: 'Questions',
    // es: needs a native read
    es: 'Preguntas',
  },
  q1: {
    en: 'How much does visitor management software cost?',
    // es: needs a native read
    es: '¿Cuánto cuesta un software de gestión de visitantes?',
  },
  a1: {
    en: 'For one site for a year, the first paid plan by price that each other vendor in the table publishes runs from {low} to {high}; {quote} price by quote. {entrisa} is {yearly} a year, or {monthly} a month, per location. The dates and sources are in the table.',
    // es: needs a native read
    es: 'Para un sitio por un año, el primer plan de pago por precio que publica cada uno de los demás proveedores de la tabla va de {low} a {high}; {quote} tienen precio por cotización. {entrisa} cuesta {yearly} al año, o {monthly} al mes, por ubicación. Las fechas y las fuentes están en la tabla.',
  },
  q2: {
    en: 'Is there a free plan?',
    // es: needs a native read
    es: '¿Hay un plan gratuito?',
  },
  a2: {
    en: '{free}{entrisa} has no free plan; it has a {days}-day free trial. A payment method is needed to start it; you are not charged until it ends, and not at all if you cancel before then.',
    // es: needs a native read
    es: '{free}{entrisa} no tiene plan gratuito; tiene una prueba gratis de {days} días. Se necesita un método de pago para empezarla; no se cobra hasta que termina, y nada si cancela antes.',
  },
  q3: {
    en: 'Do I need an iPad or other hardware?',
    // es: needs a native read
    es: '¿Necesito un iPad u otro equipo?',
  },
  a3: {
    en: 'Not for {entrisa}. Visitors scan the QR poster at your entrance and sign in on their own phone, in English or Spanish. If you want one, a tablet at the door can be a kiosk. Some vendors’ plans include an iPad; check their pages.',
    // es: needs a native read
    es: 'No para {entrisa}. Los visitantes escanean el póster con código QR en su entrada y se registran en su propio teléfono, en inglés o español. Si lo desea, una tableta en la puerta puede servir de quiosco. Algunos planes de otros proveedores incluyen un iPad; consulte sus páginas.',
  },
  q4: {
    en: 'Does {entrisa} charge per visitor?',
    // es: needs a native read
    es: '¿{entrisa} cobra por visitante?',
  },
  a4: {
    en: 'No. {entrisa} is one price per location, with no tiers, so the price does not change with the number of sign-ins. Text-message alerts and printed badges are not part of {entrisa} today.',
    // es: needs a native read
    es: 'No. {entrisa} tiene un solo precio por ubicación, sin niveles, así que el precio no cambia con el número de registros. Los avisos por mensaje de texto y los gafetes impresos no forman parte de {entrisa} hoy.',
  },
  cta: {
    en: 'Start free trial',
    // es: needs a native read
    es: 'Comenzar prueba gratis',
  },
  ctaFine: {
    en: '{days}-day free trial · {monthly} a month per location · Cancel anytime',
    // es: needs a native read
    es: 'Prueba gratis de {days} días · {monthly} al mes por ubicación · Cancele cuando quiera',
  },
  trademarks: {
    en: '{names} are trademarks of their owners. {entrisa} is not affiliated with any of them.',
    // es: needs a native read
    es: '{names} son marcas de sus respectivos dueños. {entrisa} no está afiliada con ninguno de ellos.',
  },
  and: {
    en: 'and',
    // es: needs a native read
    es: 'y',
  },
} as const satisfies Record<string, Pair>;

type Key = keyof typeof COST_TEXT;

/** The "What you get" lines: the comparison pages' reviewed list of what
 * Entrisa does today (docs/brief.md), not a second copy of it. */
const GET_KEYS = ['inc1', 'inc2', 'inc3', 'inc4', 'inc5', 'inc7'] as const;

const fill = (s: string, values: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (m, name: string) => values[name] ?? m);

const outbound = (href: string, text: string) =>
  `<a href="${escapeHtml(href)}" rel="nofollow">${text}</a>`;

/** "A, B and C". */
const list = (items: readonly string[], and: string) =>
  items.length > 1
    ? `${items.slice(0, -1).join(', ')} ${and} ${items.at(-1) ?? ''}`
    : (items[0] ?? '');

/** A competitor's lowest-priced paid plan with a published US-dollar figure. */
export const cheapestPaid = (c: Competitor): CompetitorPlan | undefined =>
  c.plans
    .filter((p) => p.perYearForOneSite !== null && p.perYearForOneSite > 0)
    .sort((a, b) => (a.perYearForOneSite ?? 0) - (b.perYearForOneSite ?? 0))[0];

/** The title's year (decision 0107): the year of the newest price on the
 * page, so the title says how current the prices are, not today's year. */
export const costGuideYear = () =>
  [...COMPETITORS.map((c) => c.checkedOn), ...quoteVendors().map((v) => v.checkedOn)]
    .sort()
    .at(-1)
    ?.slice(0, 4) ?? '';

/** Vendors priced by quote, each once, from every competitor's byQuote. */
export const quoteVendors = () => {
  const seen = new Map<string, { name: string; sourceUrl: string; checkedOn: string }>();
  for (const c of COMPETITORS)
    for (const v of c.byQuote ?? []) if (!seen.has(v.name)) seen.set(v.name, v);
  return [...seen.values()];
};

/** Every name the page uses that belongs to someone else. */
const trademarkNames = () => [
  ...new Set([
    ...COMPETITORS.flatMap((c) => [c.name, c.product]),
    ...quoteVendors().map((v) => v.name),
  ]),
];

const STYLE = `
.cost .lead{font-size:1.1rem;color:var(--muted)}
.cost .lang a{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
.cost table{margin:1rem 0 .75rem}
.cost caption{text-align:left;font-weight:600;padding:0 0 .5rem}
.cost th,.cost td{overflow-wrap:break-word;hyphens:manual}
.cost tr.us th,.cost tr.us td{background:var(--mint-100)}
.cost td.src{font-size:.875rem;color:var(--muted)}
.cost .note{color:var(--muted);font-size:.95rem}
.cost ul.drivers li{margin:.5rem 0}
.cost details.faq{border-bottom:1px solid var(--line);padding:.25rem 0}
.cost details.faq summary{cursor:pointer;font-weight:700;min-height:44px;display:flex;align-items:center;padding:.5rem 0}
.cost details.faq p{margin:0 0 1rem}
.cost .ctas{margin:2.5rem 0 1rem}
.cost .fine{color:var(--muted);font-size:.95rem;margin:.75rem 0 0}
.cost .tm{color:var(--muted);font-size:.9rem;border-top:1px solid var(--line);padding-top:1rem;margin-top:3rem}
@media (max-width:600px){
  .cost table,.cost tbody,.cost tr,.cost th,.cost td{display:block;width:100%}
  .cost table{background:none;border:0}
  .cost caption{display:block;width:100%}
  .cost thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .cost tbody tr{background:#fff;border:1px solid var(--line);border-radius:12px;margin:0 0 .75rem;padding:.25rem 0}
  .cost tbody th,.cost tbody td{border:0;padding:.3rem .75rem}
  .cost tbody td::before{content:attr(data-label);display:block;font-size:.8rem;font-weight:700;color:var(--muted)}
  .cost tr.us{background:var(--mint-100)}
}
`;

/** The guide in one language. `competitors` is the data file; a test passes
 * its own list to reach a row no real vendor has today (no verified figure). */
export function costGuidePage(
  lang: Lang,
  appUrl: string,
  demo = false,
  competitors: readonly Competitor[] = COMPETITORS,
  scheduling = false,
): string {
  const t = (key: Key, values: Record<string, string> = {}) => fill(COST_TEXT[key][lang], values);
  const pair = (p: Pair, values: Record<string, string> = {}) => fill(p[lang], values);
  // A vendor's own words: English on either page, and marked so on the Spanish one.
  const vendorLang = lang === 'en' ? '' : ' lang="en"';
  const entrisa = escapeHtml(COMPANY.product);
  const date = (iso: string) => publishedOn(iso, lang);
  const signup = `${escapeHtml(appUrl)}/signup?from=${COST_GUIDE_FROM}`;
  const label = (key: Key) => ` data-label="${escapeHtml(t(key))}"`;
  const source = (href: string, product: string, checkedOn: string) =>
    `${outbound(href, t('pricingPage', { product }))}, ${t('asPublished', { date: date(checkedOn) })}`;

  const row = (cls: string, name: string, published: string, year: string, src: string) =>
    `<tr ${cls}><th scope="row">${name}</th><td${label('colPublished')}>${published}</td><td class="n"${label('colYear')}>${year}</td><td class="src"${label('colSource')}>${src}</td></tr>`;

  const entrisaSource = `<a href="/#pricing">${t('entrisaSource')}</a>`;
  const rows = [
    row(
      'class="us"',
      `${entrisa} ${t('entrisaYearly')}`,
      t('entrisaYearlyPrice', { price: dollars(PRICES.yearly) }),
      dollars(PRICES.yearly),
      entrisaSource,
    ),
    row(
      'class="us"',
      `${entrisa} ${t('entrisaMonthly')}`,
      t('entrisaMonthlyPrice', { price: dollars(PRICES.monthly) }),
      dollars(PRICES.monthly * 12),
      entrisaSource,
    ),
    ...competitors.map((c) => {
      const product = escapeHtml(c.product);
      const aka = c.name === c.product ? '' : ` (${escapeHtml(c.name)})`;
      const src = source(c.sourceUrl, product, c.checkedOn);
      const plan = cheapestPaid(c);
      if (!plan) {
        // No verified US-dollar figure: the vendor's own words, and none of ours.
        const words = c.plans[0]?.price.en ?? '';
        return row(
          'data-price',
          `${product}${aka}`,
          `<span${vendorLang}>${escapeHtml(words)}</span>`,
          t('notVerified'),
          src,
        );
      }
      const perYear = dollars(plan.perYearForOneSite ?? 0);
      return row(
        'data-price',
        `${product} ${escapeHtml(plan.name)}${aka}`,
        `<span${vendorLang}>${escapeHtml(plan.price.en).replace(/\//g, '/<wbr>')}</span>`,
        plan.from ? t('from', { price: perYear }) : perYear,
        src,
      );
    }),
    ...quoteVendors().map((v) => {
      const name = escapeHtml(v.name);
      return row(
        'data-price',
        name,
        t('byQuote'),
        t('byQuote'),
        source(v.sourceUrl, name, v.checkedOn),
      );
    }),
  ];

  const free = competitors.filter((c) => c.plans.some((p) => p.perYearForOneSite === 0));
  const freeLines = free.map((c) =>
    t('freePlan', { product: escapeHtml(c.product), text: escapeHtml(pair(c.freePlan)) }),
  );

  const paid = competitors
    .map(cheapestPaid)
    .map((p) => p?.perYearForOneSite ?? null)
    .filter((n): n is number => n !== null);
  const values = {
    entrisa,
    yearly: dollars(PRICES.yearly),
    monthly: dollars(PRICES.monthly),
    days: String(TRIAL_DAYS),
    low: dollars(Math.min(...paid)),
    high: dollars(Math.max(...paid)),
    quote: list(
      quoteVendors().map((v) => escapeHtml(v.name)),
      t('and'),
    ),
    free: freeLines.map((l) => `${l} `).join(''),
  };
  const questions = (['1', '2', '3', '4'] as const).map((n) => ({
    q: t(`q${n}`, values),
    a: t(`a${n}`, values),
  }));

  const other: Lang = lang === 'en' ? 'es' : 'en';
  const body = `<main class="doc cost">
<h1>${t('h1')}</h1>
<p class="lead">${t('lead', { entrisa })}</p>
<p class="lang"><a href="${COST_GUIDE_PATHS[other]}" hreflang="${other}" lang="${other}">${t('otherLang')}</a></p>
<h2 id="prices">${t('tableHeading')}</h2>
<table>
<caption>${t('caption')}</caption>
<thead><tr><th scope="col">${t('colProduct')}</th><th scope="col">${t('colPublished')}</th><th scope="col">${t('colYear')}</th><th scope="col">${t('colSource')}</th></tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>
<p class="note">${t('currency')}</p>
${freeLines.map((l) => `<p class="note">${l}</p>`).join('\n')}
<h2 id="drivers">${t('driversHeading')}</h2>
<ul class="drivers">
${(['driverUnit', 'driverBilling', 'driverAddOns', 'driverHardware', 'driverSites'] as const)
  .map((k) => `<li>${t(k)}</li>`)
  .join('\n')}
</ul>
<p>${t('entrisaModel', { entrisa })} ${fill(COMPARE_TEXT.extras[lang], { entrisa })}</p>
<h2 id="included">${t('getHeading', { yearly: dollars(PRICES.yearly) })}</h2>
<ul>
${GET_KEYS.map(
  (k) =>
    `<li>${fill(COMPARE_TEXT[k][lang], { sqf: outbound(SQF_SOURCE, COMPARE_TEXT.sqfLink[lang]) })}</li>`,
).join('\n')}
</ul>
<h2 id="faq">${t('faqHeading')}</h2>
${questions.map((x) => `<details class="faq"><summary>${x.q}</summary><p>${x.a}</p></details>`).join('\n')}
<div class="ctas">
<a class="cta" href="${signup}">${t('cta')}</a>
<p class="fine">${t('ctaFine', values)}</p>
</div>
<p class="tm">${t('trademarks', { names: list(trademarkNames().map(escapeHtml), t('and')), entrisa })}</p>
</main>`;

  const path = COST_GUIDE_PATHS[lang];
  const plain = (html: string) =>
    html
      .replace(/<[^>]+>/g, '')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  return layout(t('title', { year: costGuideYear() }), t('description'), appUrl, body, STYLE, {
    path,
    demo,
    scheduling,
    signupFrom: COST_GUIDE_FROM,
    lang,
    alternates: COST_GUIDE_PATHS,
    jsonLd: [
      {
        '@type': 'FAQPage',
        url: `${COMPANY.website.replace(/\/+$/, '')}${path}`,
        inLanguage: lang,
        mainEntity: questions.map((x) => ({
          '@type': 'Question',
          name: plain(x.q),
          acceptedAnswer: { '@type': 'Answer', text: plain(x.a) },
        })),
      },
    ],
  });
}

/** Both languages, by path. */
export const costGuidePages = (appUrl: string, demo = false, scheduling = false) =>
  (['en', 'es'] as const).map(
    (lang) =>
      [COST_GUIDE_PATHS[lang], costGuidePage(lang, appUrl, demo, COMPETITORS, scheduling)] as const,
  );
