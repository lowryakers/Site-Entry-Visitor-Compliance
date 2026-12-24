// "Plain terms" (decision 0079): the Terms of Service on one page, in plain
// words, each line pointing at the section it comes from. The Terms are what
// count; this page says so. Server-rendered like the legal pages, no script.
//
// Every figure comes from the code (PRICES, TRIAL_DAYS); none is typed here.
// The page is English, like the legal pages. Each line's Spanish is kept here
// for a Spanish page later; a test keeps every pair whole and free of the
// banned words (test/api/banned-words.test.ts).
// es: needs a native read
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { escapeHtml, layout, legalSectionIds } from './pages.ts';

const n = String;

/** One line: what it says, and the Terms section it comes from. */
interface Line {
  en: string;
  es: string;
  section: number;
}

export const PLAIN_TERMS_TEXT = {
  title: { en: 'Plain terms', es: 'Términos en palabras sencillas' },
  intro: {
    en: 'Our Terms of Service, short. Each line names the section it comes from. If this page and the Terms ever differ, the Terms apply.',
    es: 'Nuestros Términos de servicio, en corto. Cada línea indica la sección de donde viene. Si esta página y los Términos llegan a diferir, se aplican los Términos.',
  },
  section: { en: 'Section', es: 'Sección' },
  full: { en: 'Read the full Terms of Service', es: 'Leer los Términos de servicio completos' },
  description: {
    en: `${COMPANY.product}'s Terms of Service in plain words: price, free trial, setup help, cancelling, the records promise, your data and your records after you cancel.`,
    es: `Los Términos de servicio de ${COMPANY.product} en palabras sencillas: precio, prueba gratis, ayuda con la configuración, cancelación, la promesa sobre los registros, sus datos y sus registros después de cancelar.`,
  },
} as const satisfies Record<string, { en: string; es: string }>;

export const PLAIN_TERMS_LINES: readonly Line[] = [
  {
    section: 3,
    en: `$${n(PRICES.monthly)} per location a month, or $${n(PRICES.yearly)} a year, plus any tax. Everything in ${COMPANY.product} is included. Text messages and printed badges would be priced separately if they are ever offered.`,
    es: `$${n(PRICES.monthly)} por ubicación al mes, o $${n(PRICES.yearly)} al año, más los impuestos que correspondan. Todo ${COMPANY.product} está incluido. Los mensajes de texto y los gafetes impresos tendrían un precio aparte si alguna vez se ofrecen.`,
  },
  {
    section: 3,
    en: `${n(TRIAL_DAYS)} days free. A payment method is needed to start. Cancel before the trial ends and you pay nothing.`,
    es: `${n(TRIAL_DAYS)} días gratis. Se necesita un método de pago para empezar. Si cancela antes de que termine la prueba, no paga nada.`,
  },
  {
    section: 3,
    en: 'If you subscribed at an earlier price, you keep it for as long as your subscription continues.',
    es: 'Si se suscribió a un precio anterior, lo conserva mientras su suscripción continúe.',
  },
  {
    section: 3,
    en: 'Ask and we set up one location from the forms you send us. You approve everything before it is used, the wording stays yours, and we delete our copies of your files within 30 days.',
    es: 'Si lo pide, configuramos una ubicación con los formularios que nos envíe. Usted aprueba todo antes de usarlo, el texto sigue siendo suyo y borramos nuestras copias de sus archivos en un plazo de 30 días.',
  },
  {
    section: 4,
    en: `Cancel any time from the Billing page, or email ${COMPANY.email}.`,
    es: `Cancele cuando quiera desde la página Facturación, o escriba a ${COMPANY.email}.`,
  },
  {
    section: 4,
    en: `To ask for a refund, email ${COMPANY.email} from your account’s email with your site name. Section 4 says when a payment is refunded. We reply within two business days.`,
    es: `Para pedir un reembolso, escriba a ${COMPANY.email} desde el correo de su cuenta con el nombre de su sitio. La sección 4 indica cuándo se reembolsa un pago. Respondemos en un plazo de dos días hábiles.`,
  },
  {
    section: 4,
    en: 'If an audit packet or spreadsheet leaves out a visit, signature or the wording signed that we captured, or we cannot produce it, we fix it within 5 business days or refund what you paid in the last 12 months. This covers records captured in Entrisa, not files from a previous system, what an auditor, insurer or regulator decides, or whether your own questions and agreements meet a standard.',
    es: 'Si un paquete de auditoría o una hoja de cálculo omite una visita, una firma o el texto firmado que registramos, o no podemos producirlo, lo corregimos en 5 días hábiles o le reembolsamos lo que pagó en los últimos 12 meses. Esto cubre los registros capturados en Entrisa, no los archivos de un sistema anterior, lo que decida un auditor, una aseguradora o una autoridad, ni si sus propias preguntas y acuerdos cumplen una norma.',
  },
  {
    section: 4,
    en: 'After you cancel, you can sign in and download your records for 30 days. Then your site’s data is deleted.',
    es: 'Después de cancelar, puede iniciar sesión y descargar sus registros durante 30 días. Luego se borran los datos de su sitio.',
  },
  {
    section: 6,
    en: 'Your data and your visitors’ data are yours. We use it to run Entrisa for you.',
    es: 'Sus datos y los de sus visitantes son suyos. Los usamos para hacer funcionar Entrisa para usted.',
  },
  {
    section: 1,
    en: 'You decide what your sign-in asks and what your agreements say. The industry templates are a starting point, not legal advice.',
    es: 'Usted decide qué pregunta su registro y qué dicen sus acuerdos. Las plantillas por industria son un punto de partida, no asesoría legal.',
  },
  {
    section: 9,
    en: 'If something goes wrong, our total liability is limited to what you paid us in the 12 months before the claim.',
    es: 'Si algo sale mal, nuestra responsabilidad total se limita a lo que nos pagó en los 12 meses anteriores al reclamo.',
  },
  {
    section: 11,
    en: 'We give at least 30 days’ notice of changes to the Terms that affect you.',
    es: 'Avisamos con al menos 30 días de anticipación de los cambios a los Términos que le afecten.',
  },
];

function sectionId(ids: Map<number, string>, section: number): string {
  const id = ids.get(section);
  if (!id) throw new Error(`the Terms have no section ${n(section)}`);
  return id;
}

export function plainTermsPage(appUrl: string, demo = false, scheduling = false): string {
  const t = PLAIN_TERMS_TEXT;
  const ids = legalSectionIds('terms');
  const items = PLAIN_TERMS_LINES.map(
    (line) =>
      `<li>${escapeHtml(line.en)} <a href="/terms#${sectionId(ids, line.section)}">${t.section.en} ${n(line.section)}</a></li>`,
  ).join('\n');
  const body = `<main class="doc">
<h1>${t.title.en}</h1>
<p>${escapeHtml(t.intro.en)}</p>
<ul class="plain-terms">
${items}
</ul>
<p><a href="/terms">${t.full.en}</a></p>
</main>`;
  return layout(
    `${t.title.en} | ${COMPANY.product}`,
    t.description.en,
    appUrl,
    body,
    '.plain-terms li{margin:0 0 .75rem}.plain-terms a{white-space:nowrap}',
    { path: '/plain-terms', demo, scheduling },
  );
}
