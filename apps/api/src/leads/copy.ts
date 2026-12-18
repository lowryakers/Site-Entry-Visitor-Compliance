// The follow-up emails (decision 0023), word for word as Lowry wrote them,
// in English and Spanish. Spanish copy needs a native speaker's review.
// Plain text only: no images, no tracking pixels, no link tracking. No price,
// ever (a test enforces it).
import type { Language } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import type { EmailKey } from './rules.ts';

export interface CopyVars {
  first: string;
  org: string;
  login_url: string;
  setup_url: string;
  qr_url: string;
  billing_url: string;
  unsubscribe_url: string;
}

interface Email {
  subject: string;
  body: string;
}

const SIGNATURE = '\n\nLowry\nEntrisa';

export const EMAILS: Record<EmailKey, Record<Language, Email>> = {
  'V1-E1': {
    en: {
      subject: 'Quick question about {org}',
      body: `Hi {first},

I'm Lowry, I built Entrisa. Thanks for setting up {org}.

Quick question: what do you need visitors to do when they arrive? Sign your rules, answer screening questions, hand over an insurance certificate, or something else?

Just hit reply. I read every answer.${SIGNATURE}`,
    },
    es: {
      subject: 'Una pregunta rápida sobre {org}',
      body: `Hola {first}:

Soy Lowry, el creador de Entrisa. Gracias por configurar {org}.

Una pregunta rápida: ¿qué necesita que hagan sus visitantes al llegar? ¿Firmar sus reglas, responder preguntas de salud, entregar un certificado de seguro, u otra cosa?

Solo responda a este correo. Leo todas las respuestas.${SIGNATURE}`,
    },
  },
  'V1-E2': {
    en: {
      subject: 'Did your Entrisa sign-in link arrive?',
      body: `Hi {first},

Your site {org} is set up, but the email isn't confirmed yet. The link we sent works once and lasts 15 minutes, so it may have expired or landed in spam.

Get a fresh one here: {login_url}

If something looks off, just reply and I'll help.${SIGNATURE}`,
    },
    es: {
      subject: '¿Le llegó su enlace para entrar a Entrisa?',
      body: `Hola {first}:

Su sitio {org} está configurado, pero el correo aún no está confirmado. El enlace que le enviamos funciona una sola vez y vence en 15 minutos, así que puede haber vencido o haber llegado a spam.

Pida uno nuevo aquí: {login_url}

Si algo no funciona, responda y le ayudo.${SIGNATURE}`,
    },
  },
  'V1-E3': {
    en: {
      subject: '{org}: one step from a live QR code',
      body: `Hi {first},

{org} is set up. The last step is starting your free trial, which turns on the QR code for your door. It takes a couple of minutes.

Finish here: {setup_url}

Questions? Reply to this email.${SIGNATURE}`,
    },
    es: {
      subject: '{org}: a un paso de tener su código QR activo',
      body: `Hola {first}:

{org} está configurado. El último paso es iniciar su prueba gratuita, que activa el código QR de su entrada. Toma un par de minutos.

Termine aquí: {setup_url}

¿Preguntas? Responda a este correo.${SIGNATURE}`,
    },
  },
  'V1-E4': {
    en: {
      subject: 'Ready for the first visitor at {org}?',
      body: `Hi {first},

Your QR code and poster for {org} are ready to print: {qr_url}

Try it yourself first: scan the code with your phone and sign in as a visitor. It takes about a minute. Then put it where visitors check in.

Stuck anywhere? Reply and I'll help.${SIGNATURE}`,
    },
    es: {
      subject: '¿Listo para el primer visitante en {org}?',
      body: `Hola {first}:

Su código QR y su cartel para {org} están listos para imprimir: {qr_url}

Pruébelo usted primero: escanee el código con su teléfono y regístrese como visitante. Toma alrededor de un minuto. Luego colóquelo donde se registran los visitantes.

¿Algún problema? Responda y le ayudo.${SIGNATURE}`,
    },
  },
  'V1-E5': {
    en: {
      subject: 'Your Entrisa trial ends in 3 days',
      body: `Hi {first},

Your Entrisa trial for {org} ends in 3 days. You can review your plan or cancel any time here: {billing_url}

If there's anything you'd like help with before then, just reply.${SIGNATURE}`,
    },
    es: {
      subject: 'Su prueba de Entrisa termina en 3 días',
      body: `Hola {first}:

Su prueba de Entrisa para {org} termina en 3 días. Puede revisar su plan o cancelar en cualquier momento aquí: {billing_url}

Si necesita ayuda antes, solo responda.${SIGNATURE}`,
    },
  },
};

/**
 * DRAFT, FOR LOWRY TO APPROVE before lead email is switched on
 * (docs/leads-setup.md). Appended to every lead email: the sender's postal
 * address and a working unsubscribe link. Approved wording replaces these lines.
 */
const POSTAL_ADDRESS = `${COMPANY.legalName}, ${COMPANY.mailingAddress}`;

export const UNSUBSCRIBE_FOOTER: Record<Language, string> = {
  en: `--
${POSTAL_ADDRESS}
Don't want these emails? Unsubscribe: {unsubscribe_url}`,
  es: `--
${POSTAL_ADDRESS}
¿No quiere recibir estos correos? Darse de baja: {unsubscribe_url}`,
};

const fill = (text: string, vars: CopyVars) =>
  text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? vars[name as keyof CopyVars] : match,
  );

/** The email as sent: subject, and body with the footer. */
export function renderLeadEmail(
  key: EmailKey,
  language: Language,
  vars: CopyVars,
): { subject: string; text: string } {
  const email = EMAILS[key][language];
  return {
    subject: fill(email.subject, vars),
    text: `${fill(email.body, vars)}\n\n${fill(UNSUBSCRIBE_FOOTER[language], vars)}\n`,
  };
}

/** The first word of the name given at sign-up, for "Hi {first}". */
export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] ?? name.trim();
