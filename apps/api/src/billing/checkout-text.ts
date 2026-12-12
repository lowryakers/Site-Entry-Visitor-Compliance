// The line Stripe's Checkout shows above the Subscribe button when the plan
// starts with a free trial: that the card is charged automatically after it
// (decision 0042). In both languages, with the prices from PRICES.
import type { Language, Plan } from '@app/shared';
import { PRICES } from '@app/shared/plans';

/** Stripe's limit for custom_text.submit.message. */
export const CHECKOUT_TEXT_MAX = 1200;

const EVERY: Record<Language, Record<Plan, string>> = {
  en: { monthly: 'month', yearly: 'year' },
  es: { monthly: 'mes', yearly: 'año' },
};

const SENTENCE: Record<Language, (price: string, every: string, days: string) => string> = {
  en: (price, every, days) =>
    `After your ${days}-day free trial, your card is charged $${price} per location every ${every}, plus applicable tax, until you cancel. You can cancel any time on the Billing page in Entrisa.`,
  es: (price, every, days) =>
    `Después de su prueba gratuita de ${days} días, se cobrará a su tarjeta $${price} por ubicación cada ${every}, más los impuestos aplicables, hasta que cancele. Puede cancelar en cualquier momento en la página de facturación de Entrisa.`,
};

export function chargeSentence(language: Language, plan: Plan, trialDays: number): string {
  return SENTENCE[language](String(PRICES[plan]), EVERY[language][plan], String(trialDays));
}
