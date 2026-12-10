// Lead follow-up (decision 0023): what the sign-up form and the server share.
// No zod here, so the web app can import it as a value.

/**
 * DRAFT, FOR LOWRY TO APPROVE before texts are switched on
 * (docs/leads-setup.md). The SMS consent sentence shown next to the unticked
 * box on the sign-up form. Approved wording replaces `text`, with a new
 * `version`: the server refuses a sign-up that consented to a
 * version that is no longer current (the same rule as the Terms).
 */
export const SMS_CONSENT = {
  version: 'draft-0',
  text: {
    en: 'Text me about my Entrisa setup at this number. One message. Message and data rates may apply. Reply STOP to cancel. Consent is not required to use Entrisa.',
    es: 'Envíenme un mensaje de texto sobre la configuración de Entrisa a este número. Un solo mensaje. Pueden aplicarse tarifas de mensajes y datos. Responda STOP para cancelar. El consentimiento no es necesario para usar Entrisa.',
  },
} as const;

/**
 * A US or Canadian number in E.164 (+1NXXNXXXXXX), or null. Accepts the ways
 * people type them: (801) 555-0123, 801.555.0123, +1 801 555 0123.
 */
export function toNanpE164(raw: string): string | null {
  const digits = raw.replace(/[\s().+-]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(national) ? `+1${national}` : null;
}
