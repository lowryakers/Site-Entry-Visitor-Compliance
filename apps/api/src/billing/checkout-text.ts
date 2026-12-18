// The line Stripe's Checkout shows above the Subscribe button when the plan
// starts with a free trial: that the payment method is charged automatically after it
// (decision 0042). In both languages, with the prices from PRICES. On the
// monthly plan, where Checkout takes a promotion code, it says the price is
// before any code (decision 0097); yearly takes none, so it does not.
import type { Language, Plan } from '@app/shared';
import { PRICES } from '@app/shared/plans';

/** Stripe's limit for custom_text.submit.message. */
export const CHECKOUT_TEXT_MAX = 1200;

const EVERY: Record<Language, Record<Plan, string>> = {
  en: { monthly: 'month', yearly: 'year' },
  es: { monthly: 'mes', yearly: 'año' },
};

/** Said on the monthly plan only: the only Checkout with the promotion code field. */
const BEFORE_CODE: Record<Language, string> = {
  en: ', before any promotion code,',
  // es: needs a native read
  es: ', antes de cualquier código promocional,',
};

const SENTENCE: Record<
  Language,
  (price: string, every: string, days: string, code: string) => string
> = {
  en: (price, every, days, code) =>
    `After your ${days}-day free trial, your payment method is charged $${price} per location every ${every}${code} until you cancel. You can cancel any time on the Billing page in Entrisa.`,
  es: (price, every, days, code) =>
    `Después de su prueba gratuita de ${days} días, se cobrará a su método de pago $${price} por ubicación cada ${every}${code} hasta que cancele. Puede cancelar en cualquier momento en la página de facturación de Entrisa.`,
};

export function chargeSentence(language: Language, plan: Plan, trialDays: number): string {
  return SENTENCE[language](
    String(PRICES[plan]),
    EVERY[language][plan],
    String(trialDays),
    plan === 'monthly' ? BEFORE_CODE[language] : '',
  );
}
