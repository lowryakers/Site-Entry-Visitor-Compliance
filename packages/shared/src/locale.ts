// Plain values and helpers with no validation library, safe for the browser
// bundle. The web app imports values only from '@app/shared/locale'; everything
// else from '@app/shared' is imported as types.

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface LocalizedValue {
  en: string;
  es?: string | undefined;
}

/** The text to show in a language, falling back to English. */
export function localize(value: LocalizedValue, language: Language): string {
  return (language === 'es' ? value.es : undefined) ?? value.en;
}

/** A drawn signature is SVG path data in a box of this size. */
export const SIGNATURE_VIEWBOX = { width: 600, height: 200 } as const;

/** A phone number as a tel: link: its digits, with a leading + when it was typed. */
export const telHref = (phone: string): string =>
  `tel:${phone.trim().startsWith('+') ? '+' : ''}${phone.replace(/\D/g, '')}`;

/** An invite link works until the end of this many days after its date, at the site (decision 0083). */
export const INVITE_DAYS_AFTER = 1;
