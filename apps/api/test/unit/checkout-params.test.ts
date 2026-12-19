// What Stripe's Checkout is asked for (decision 0042): its language follows the
// app's, and only a plan that starts with a trial gets the line above the
// Subscribe button saying the payment method is charged after it.
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { describe, expect, it } from 'vitest';
import { CHECKOUT_TEXT_MAX, chargeSentence } from '../../src/billing/checkout-text.ts';
import { checkoutSessionParams, type CheckoutInput } from '../../src/billing/provider.ts';

const options = {
  prices: {
    monthly: {
      id: 'price_monthly',
      product: 'prod_entrisa',
      unitAmountCents: PRICES.monthly * 100,
    },
    yearly: { id: 'price_yearly', product: 'prod_entrisa', unitAmountCents: PRICES.yearly * 100 },
  },
  trialDays: TRIAL_DAYS,
};
const m = String(PRICES.monthly);
const y = String(PRICES.yearly);
const input = (over: Partial<CheckoutInput>): CheckoutInput => ({
  orgId: '00000000-0000-4000-8000-000000000001',
  email: 'owner@example.com',
  plan: 'monthly',
  quantity: 1,
  withTrial: true,
  successUrl: 'https://app.example/app/billing?started=1',
  cancelUrl: 'https://app.example/app/billing',
  language: 'en',
  ...over,
});

// Built from PRICES: today "$49 per location every month" and "$490 per location every year".
const EXPECTED = {
  en: {
    monthly: `After your 14-day free trial, your payment method is charged $${m} per location every month, before any promotion code, until you cancel. You can cancel any time on the Billing page in Entrisa.`,
    yearly: `After your 14-day free trial, your payment method is charged $${y} per location every year until you cancel. You can cancel any time on the Billing page in Entrisa.`,
  },
  es: {
    monthly: `Después de su prueba gratuita de 14 días, se cobrará a su método de pago $${m} por ubicación cada mes, antes de cualquier código promocional, hasta que cancele. Puede cancelar en cualquier momento en la página de facturación de Entrisa.`,
    yearly: `Después de su prueba gratuita de 14 días, se cobrará a su método de pago $${y} por ubicación cada año hasta que cancele. Puede cancelar en cualquier momento en la página de facturación de Entrisa.`,
  },
} as const;

it('the published prices are $49 a month and $490 a year (decision 0067)', () => {
  expect(EXPECTED.en.monthly).toContain('$49 per location every month');
  expect(EXPECTED.en.yearly).toContain('$490 per location every year');
  expect(EXPECTED.es.monthly).toContain('$49 por ubicación cada mes');
  expect(EXPECTED.es.yearly).toContain('$490 por ubicación cada año');
});

describe('checkoutSessionParams', () => {
  for (const language of ['en', 'es'] as const)
    for (const plan of ['monthly', 'yearly'] as const)
      it(`with a trial, in ${language}, ${plan}: the charge line above Subscribe, and Stripe's page in ${language}`, () => {
        const params = checkoutSessionParams(input({ language, plan }), options);
        const submit = params.custom_text?.submit;
        expect(submit && typeof submit === 'object' ? submit.message : submit).toBe(
          EXPECTED[language][plan],
        );
        expect(params.locale).toBe(language);
        expect(params.subscription_data?.trial_period_days).toBe(TRIAL_DAYS);
      });

  it('without a trial: no custom text, the language still set', () => {
    const params = checkoutSessionParams(input({ withTrial: false, language: 'es' }), options);
    expect(params).not.toHaveProperty('custom_text');
    expect(params.locale).toBe('es');
    expect(params.subscription_data).not.toHaveProperty('trial_period_days');
  });

  it('turns Managed Payments off on every session, with or without a trial (it refuses custom_text)', () => {
    for (const withTrial of [true, false])
      expect(checkoutSessionParams(input({ withTrial }), options).managed_payments).toEqual({
        enabled: false,
      });
  });

  // Decision 0073: which payment methods Checkout offers is set in the Stripe
  // Dashboard (Settings, Payment methods), so Link, Apple Pay and Google Pay
  // show once they are turned on there. Pinning a list here, card alone
  // included, would hide them.
  it('leaves the payment methods to the Stripe Dashboard, in every combination', () => {
    for (const withTrial of [true, false])
      for (const language of ['en', 'es'] as const)
        for (const plan of ['monthly', 'yearly'] as const) {
          const params = checkoutSessionParams(input({ withTrial, language, plan }), options);
          expect(params).not.toHaveProperty('payment_method_types');
          expect(params).not.toHaveProperty('payment_method_configuration');
          expect(params.managed_payments).toEqual({ enabled: false });
        }
  });

  it('keeps everything else as before', () => {
    const params = checkoutSessionParams(input({ plan: 'yearly', quantity: 2 }), options);
    expect(params).toMatchObject({
      mode: 'subscription',
      line_items: [{ price: 'price_yearly', quantity: 2 }],
      payment_method_collection: 'always',
      customer_email: 'owner@example.com',
      client_reference_id: '00000000-0000-4000-8000-000000000001',
      metadata: { orgId: '00000000-0000-4000-8000-000000000001' },
      success_url: 'https://app.example/app/billing?started=1',
      cancel_url: 'https://app.example/app/billing',
    });
  });
});

describe('chargeSentence', () => {
  it('takes the price and the trial length from the published plans, and fits Stripe’s limit', () => {
    for (const language of ['en', 'es'] as const)
      for (const plan of ['monthly', 'yearly'] as const) {
        const sentence = chargeSentence(language, plan, TRIAL_DAYS);
        expect(sentence).toContain(`$${String(PRICES[plan])}`);
        expect(sentence).toContain(String(TRIAL_DAYS));
        expect(sentence.length).toBeLessThanOrEqual(CHECKOUT_TEXT_MAX);
        // Monthly Checkout takes a promotion code, so its price is said to be
        // before any; yearly takes none, so it says nothing of codes (decision 0104).
        const phrase =
          language === 'en' ? 'before any promotion code' : 'antes de cualquier código promocional';
        if (plan === 'monthly') expect(sentence).toContain(phrase);
        else expect(sentence).not.toMatch(/promotion|promocional/);
      }
    expect(chargeSentence('en', 'monthly', 30)).toContain('30-day');
  });

  // The 60-day refund is promised elsewhere (PR-L), not on Checkout: the line
  // above Subscribe says only the trial, the charge and how to cancel.
  it('says nothing about a refund, in either language', () => {
    for (const language of ['en', 'es'] as const)
      for (const plan of ['monthly', 'yearly'] as const)
        expect(chargeSentence(language, plan, TRIAL_DAYS)).not.toMatch(
          /refund|money.back|reembols|devoluci|garant|60/i,
        );
  });
});
