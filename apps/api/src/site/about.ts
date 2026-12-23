// /about (decision 0107): the company's facts in one place, for people, search
// engines and AI tools. Every fact comes from a constant: COMPANY, PRICES and
// TRIAL_DAYS. The page is English (decision 0043); every string has its
// Spanish waiting, and a test keeps each pair whole.
//
// The name line says plainly which Entrisa this is. It names no other company
// and links nowhere else: an unrelated iPhone app shares the name.
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { escapeHtml, layout } from './pages.ts';
import { PUBLIC_PAGES } from './registry.ts';

export const ABOUT_PATH = '/about';

const P = COMPANY.product;
const MONTHLY = `$${String(PRICES.monthly)}`;
const YEARLY = `$${String(PRICES.yearly)}`;
const TRIAL = String(TRIAL_DAYS);
const email = escapeHtml(COMPANY.email);
const mail = `<a href="mailto:${email}">${email}</a>`;

/** The page's words. Values are HTML. */
// es: needs a native read
export const ABOUT_TEXT = {
  title: {
    en: `About ${P}: Company, Price and Contact | ${P}`,
    es: `Acerca de ${P}: empresa, precio y contacto | ${P}`,
  },
  description: {
    en: `${P} is visitor, contractor and driver sign-in for small plants and warehouses, made by ${COMPANY.legalName}: what it includes, its price, how to reach us.`,
    es: `${P} es el registro de visitantes, contratistas y conductores para plantas y almacenes pequeños, de ${COMPANY.legalName}: qué incluye, su precio y contacto.`,
  },
  h1: { en: `About ${P}`, es: `Acerca de ${P}` },
  lead: {
    en: `${P} is visitor, contractor and driver sign-in for small food, supplement and manufacturing plants and warehouses. Visitors scan a QR code and sign in on their own phone, in English or Spanish.`,
    es: `${P} es el registro de visitantes, contratistas y conductores para plantas pequeñas de alimentos, suplementos y manufactura, y para almacenes. Los visitantes escanean un código QR y se registran en su propio teléfono, en inglés o en español.`,
  },
  includesH: { en: 'What it includes', es: 'Qué incluye' },
  includes: [
    {
      en: '<strong>Screening questions</strong> that can stop sign-in, with your site’s own message.',
      es: '<strong>Preguntas de control</strong> que pueden detener el registro, con el mensaje de su sitio.',
    },
    {
      en: '<strong>Signed site rules</strong>, in English or Spanish, with the exact words kept.',
      es: '<strong>Reglas del sitio firmadas</strong>, en inglés o en español, con las palabras exactas guardadas.',
    },
    {
      en: '<strong>Certificates of insurance</strong> from contractors, flagged when expired or missing.',
      es: '<strong>Certificados de seguro</strong> de los contratistas, señalados cuando están vencidos o faltan.',
    },
    {
      en: '<strong>Who is on site</strong>, live, from any staff phone.',
      es: '<strong>Quién está en el sitio</strong>, en vivo, desde cualquier teléfono del personal.',
    },
    {
      en: '<strong>Evacuation roll call</strong>, shared across staff phones.',
      es: '<strong>Pase de lista de evacuación</strong>, compartido entre los teléfonos del personal.',
    },
    {
      en: '<strong>The audit PDF</strong>: your visit records for any range up to a year.',
      es: '<strong>El PDF de auditoría</strong>: sus registros de visitas para cualquier periodo de hasta un año.',
    },
  ],
  priceH: { en: 'Price', es: 'Precio' },
  price: {
    en: `<strong>${MONTHLY} per location per month, or ${YEARLY} per location per year.</strong> Everything above is included.`,
    es: `<strong>${MONTHLY} USD por ubicación al mes, o ${YEARLY} USD por ubicación al año.</strong> Todo lo anterior está incluido.`,
  },
  trial: {
    en: `${TRIAL}-day free trial. A payment method is required to start it.`,
    es: `Prueba gratis de ${TRIAL} días. Se requiere un método de pago para empezarla.`,
  },
  pricing: { en: 'See pricing details', es: 'Ver los detalles del precio' },
  makerH: { en: 'Who makes it', es: 'Quién lo hace' },
  maker: {
    en: `${P} is made by ${COMPANY.legalName}, ${COMPANY.mailingAddress}.`,
    es: `${P} es de ${COMPANY.legalName}, ${COMPANY.mailingAddress}.`,
  },
  contact: { en: `Contact: ${mail}.`, es: `Contacto: ${mail}.` },
  nameH: { en: 'The name', es: 'El nombre' },
  name: {
    en: `${P} at entrisa.com is visitor and contractor sign-in software for plants and warehouses, made by ${COMPANY.legalName}. It is not connected to the ${P} ticket app for iPhone.`,
    es: `${P}, en entrisa.com, es un software de registro de visitantes y contratistas para plantas y almacenes, de ${COMPANY.legalName}. No tiene relación con la app de boletos ${P} para iPhone.`,
  },
  moreH: { en: 'Read more', es: 'Más información' },
  support: { en: 'Support', es: 'Soporte' },
} as const satisfies Record<
  string,
  { en: string; es: string } | readonly { en: string; es: string }[]
>;

export function aboutPage(appUrl: string, demo = false, scheduling = false): string {
  const t = ABOUT_TEXT;
  // The solution pages, from the registry, so a new one is linked here too.
  const solutions = PUBLIC_PAGES.filter((p) => p.group === 'solutions')
    .map((p) => `<li><a href="${escapeHtml(p.path)}">${escapeHtml(p.title)}</a></li>`)
    .join('\n');
  const body = `<main class="doc about">
<h1>${t.h1.en}</h1>
<p class="lead">${t.lead.en}</p>
<h2 id="includes">${t.includesH.en}</h2>
<ul>
${t.includes.map((line) => `<li>${line.en}</li>`).join('\n')}
</ul>
<h2 id="price">${t.priceH.en}</h2>
<p>${t.price.en}</p>
<p>${t.trial.en}</p>
<p><a class="more" href="/#pricing">${t.pricing.en}</a></p>
<h2 id="maker">${t.makerH.en}</h2>
<p>${t.maker.en}</p>
<p>${t.contact.en}</p>
<h2 id="name">${t.nameH.en}</h2>
<p>${t.name.en}</p>
<h2 id="more">${t.moreH.en}</h2>
<ul class="more">
${solutions}
<li><a href="/support">${t.support.en}</a></li>
</ul>
</main>`;
  return layout(t.title.en, t.description.en, appUrl, body, STYLE, {
    path: ABOUT_PATH,
    about: true,
    demo,
    scheduling,
  });
}

const STYLE = `
.about .lead{font-size:1.15rem;color:var(--muted)}
.about a.more,.about ul.more a{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
`;
