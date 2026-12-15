// The one text after sign-up (decision 0023), as Lowry wrote it. ASCII only:
// one accented letter switches the whole message to the 70-character
// encoding, so the Spanish is written without accents, and names are folded
// to ASCII before they go in.
import type { Language } from '@app/shared';

export const SMS_TEXT: Record<Language, string> = {
  en: 'Hi {first}, Lowry at Entrisa. I just emailed you about {org}. If you have a question about setting up, reply here. Reply STOP to opt out.',
  // NEEDS NATIVE REVIEW. As written this is 173 characters before the name
  // and company, so it goes as two segments. A shorter version that fits one
  // (134 characters before them), for the reviewer to accept or reword:
  // "Hola {first}, soy Lowry de Entrisa. Le escribi sobre {org}. Si tiene
  //  preguntas sobre la configuracion, responda aqui. Responda STOP para
  //  cancelar."
  es: 'Hola {first}, soy Lowry de Entrisa. Le acabo de enviar un correo sobre {org}. Si tiene alguna pregunta sobre la configuracion, responda aqui. Responda STOP para no recibir mas mensajes.',
};

/** How many segments each language's text may use: one, but see the Spanish note. */
export const MAX_SEGMENTS: Record<Language, number> = { en: 1, es: 2 };

/** GSM-7 characters per segment: 160 alone, 153 each when split. */
export const segmentsOf = (text: string): number =>
  text.length <= 160 ? 1 : Math.ceil(text.length / 153);

/** Accents folded (José → Jose), anything else outside printable ASCII dropped. */
export const toAscii = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The text for a lead, within its segment budget: a long company name is shortened. */
export function renderSms(language: Language, first: string, org: string): string {
  const template = SMS_TEXT[language];
  const name = toAscii(first) || 'there';
  const budget = MAX_SEGMENTS[language] === 1 ? 160 : 153 * MAX_SEGMENTS[language];
  const room = budget - template.replace('{first}', name).replace('{org}', '').length;
  let company = toAscii(org);
  if (company.length > room) company = `${company.slice(0, Math.max(0, room - 3)).trimEnd()}...`;
  return template.replace('{first}', name).replace('{org}', company);
}

/** The short answer to HELP, unless the provider answers it itself. */
export const SMS_HELP: Record<Language, string> = {
  en: 'Entrisa: questions about your setup? Email hello@entrisa.com. Reply STOP to opt out.',
  es: 'Entrisa: preguntas sobre su configuracion? Escriba a hello@entrisa.com. Responda STOP para no recibir mas mensajes.',
};
