// Pilot and deal promotion codes (decision 0097): Checkout shows Stripe's
// "Add promotion code" field and is otherwise exactly as before; a discount is
// read from Stripe's own shapes; an ended one is not shown; the 60-day refund
// still skips invoices a 100% code paid.
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { chargeSentence } from '../../src/billing/checkout-text.ts';
import {
  discountColumns,
  discountFacts,
  discountState,
  discountWith,
} from '../../src/billing/discounts.ts';
import { paidInvoicesFrom, type GuaranteeStripe } from '../../src/billing/guarantee-stripe.ts';
import {
  checkoutSessionParams,
  stripeProvider,
  type CheckoutInput,
} from '../../src/billing/provider.ts';
import type { CurrentPrices } from '../../src/billing/prices.ts';

const prices: CurrentPrices = {
  monthly: { id: 'price_monthly', product: 'prod_entrisa', unitAmountCents: PRICES.monthly * 100 },
  yearly: { id: 'price_yearly', product: 'prod_entrisa', unitAmountCents: PRICES.yearly * 100 },
};
const options = { prices, trialDays: TRIAL_DAYS };

/**
 * checkoutSessionParams as it was on main before this change (2383fc1),
 * frozen here so the new one can be compared with it whole.
 */
function before(
  input: CheckoutInput,
  o: { prices: CurrentPrices; trialDays: number },
): Stripe.Checkout.SessionCreateParams {
  return {
    mode: 'subscription',
    line_items: [{ price: o.prices[input.plan].id, quantity: input.quantity }],
    payment_method_collection: 'always',
    customer_email: input.email,
    client_reference_id: input.orgId,
    metadata: { orgId: input.orgId },
    subscription_data: {
      metadata: { orgId: input.orgId },
      ...(input.withTrial ? { trial_period_days: o.trialDays } : {}),
    },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    locale: input.language,
    managed_payments: { enabled: false },
    ...(input.withTrial
      ? {
          custom_text: {
            submit: { message: chargeSentence(input.language, input.plan, o.trialDays) },
          },
        }
      : {}),
  };
}

/** chargeSentence as it was on main before this change (2383fc1). */
const sentenceBefore = (language: 'en' | 'es', plan: 'monthly' | 'yearly', days: number) =>
  language === 'en'
    ? `After your ${String(days)}-day free trial, your payment method is charged $${String(PRICES[plan])} per location every ${plan === 'monthly' ? 'month' : 'year'} until you cancel. You can cancel any time on the Billing page in Entrisa.`
    : `Después de su prueba gratuita de ${String(days)} días, se cobrará a su método de pago $${String(PRICES[plan])} por ubicación cada ${plan === 'monthly' ? 'mes' : 'año'} hasta que cancele. Puede cancelar en cualquier momento en la página de facturación de Entrisa.`;

describe('Checkout with promotion codes: monthly only (decision 0097)', () => {
  for (const withTrial of [true, false])
    for (const language of ['en', 'es'] as const)
      for (const plan of ['monthly', 'yearly'] as const)
        it(`${plan}, ${language}, ${withTrial ? 'with' : 'without'} the trial`, () => {
          const input: CheckoutInput = {
            orgId: '00000000-0000-4000-8000-000000000001',
            email: 'owner@example.com',
            plan,
            quantity: 3,
            withTrial,
            successUrl: 'https://app.example/app/billing?started=1',
            cancelUrl: 'https://app.example/app/billing',
            language,
          };
          const params = checkoutSessionParams(input, options);
          const old = before(input, options);
          if (plan === 'yearly') {
            // Yearly takes no code: exactly the session it was before this change.
            expect(params).not.toHaveProperty('allow_promotion_codes');
            const submit = params.custom_text?.submit;
            expect(submit && typeof submit === 'object' ? submit.message : undefined).toBe(
              withTrial ? sentenceBefore(language, plan, TRIAL_DAYS) : undefined,
            );
            expect(params).toEqual(old);
            return;
          }
          const { allow_promotion_codes: allowed, ...others } = params;
          expect(allowed).toBe(true);
          // Everything else as before; the charge sentence (0042) says "before any code".
          expect(others).toEqual(old);
          // The card is still asked for even when a code makes the amount due $0.
          expect(others.payment_method_collection).toBe('always');
          // No code or coupon is ever set by the app.
          expect(others).not.toHaveProperty('discounts');
        });
});

const coupon = (over: Partial<Stripe.Coupon>): Stripe.Coupon =>
  ({
    id: 'co_test',
    object: 'coupon',
    name: null,
    percent_off: null,
    amount_off: null,
    currency: null,
    duration: 'repeating',
    duration_in_months: 6,
    valid: true,
    ...over,
  }) as Stripe.Coupon;
const discount = (
  c: Stripe.Coupon | string,
  over: { end?: number | null; code?: string | null } = {},
): Stripe.Discount =>
  ({
    id: 'di_test',
    object: 'discount',
    start: 1_797_552_000,
    end: over.end === undefined ? 1_813_276_800 : over.end, // June 17, 2027
    promotion_code: over.code ? { id: 'promo_test', code: over.code } : null,
    source: { type: 'coupon', coupon: c },
  }) as unknown as Stripe.Discount;

describe('reading a discount from Stripe', () => {
  it('a 100% pilot code: the coupon’s name, the percent and the end', () => {
    expect(
      discountFacts([
        discount(coupon({ name: 'Pilot code', percent_off: 100 }), { code: 'PILOT6' }),
      ]),
    ).toEqual({
      name: 'Pilot code',
      percentOff: 100,
      amountOffCents: null,
      duration: 'repeating',
      endsAt: new Date(1_813_276_800_000),
    });
  });

  it('a coupon with no name goes by the promotion code', () => {
    expect(discountFacts([discount(coupon({ percent_off: 20 }), { code: 'SPRING20' })])?.name).toBe(
      'SPRING20',
    );
    expect(discountFacts([discount(coupon({ percent_off: 20 }))])?.name).toBeNull();
  });

  it('an amount off, forever or once, has no end', () => {
    expect(
      discountFacts([
        discount(coupon({ amount_off: 1000, currency: 'usd', duration: 'forever' }), {
          end: null,
        }),
      ]),
    ).toMatchObject({ percentOff: null, amountOffCents: 1000, duration: 'forever', endsAt: null });
    expect(
      discountFacts([
        discount(coupon({ amount_off: 500, currency: 'usd', duration: 'once' }), { end: null }),
      ]),
    ).toMatchObject({ amountOffCents: 500, duration: 'once', endsAt: null });
  });

  it('nothing to read: no discounts, ids only, or a coupon Stripe did not expand', () => {
    expect(discountFacts([])).toBeNull();
    expect(discountFacts(['di_only_an_id'])).toBeNull();
    expect(discountFacts([discount('co_not_expanded')])).toBeNull();
  });

  it('asks Stripe for the subscription with its discounts expanded, read only', async () => {
    const asked: unknown[] = [];
    const facts = await discountWith(
      {
        retrieve: (id, params) => {
          asked.push([id, params]);
          return Promise.resolve({
            discounts: [discount(coupon({ name: 'Pilot code', percent_off: 100 }))],
          });
        },
      },
      'sub_1',
    );
    expect(asked).toEqual([
      ['sub_1', { expand: ['discounts.source.coupon', 'discounts.promotion_code'] }],
    ]);
    expect(facts?.percentOff).toBe(100);
  });
});

describe('what Billing shows from the stored row', () => {
  const stored = discountColumns({
    name: 'Pilot code',
    percentOff: 100,
    amountOffCents: null,
    duration: 'repeating',
    endsAt: new Date('2027-06-17T00:00:00Z'),
  });

  it('while it lasts', () => {
    expect(discountState(stored, new Date('2027-06-16T23:59:59Z'))).toEqual({
      name: 'Pilot code',
      percentOff: 100,
      amountOffCents: null,
      duration: 'repeating',
      endsAt: '2027-06-17T00:00:00.000Z',
    });
  });

  // Stripe sends only customer.discount.deleted when a repeating coupon runs
  // out (seen in test mode): the stored end is what hides it.
  it('not once its end has passed, before any event says so', () => {
    expect(discountState(stored, new Date('2027-06-17T00:00:00Z'))).toBeNull();
  });

  it('none stored, none shown', () => {
    expect(discountState(discountColumns(null), new Date())).toBeNull();
  });
});

describe('the subscription event says whether there is a discount', () => {
  const SECRET = 'whsec_test_discount';
  const provider = stripeProvider({
    secretKey: 'sk_test_offline',
    webhookSecret: SECRET,
    trialDays: TRIAL_DAYS,
    logError: () => undefined,
  });
  const signer = new Stripe('sk_test_offline');
  const read = (discounts: string[] | undefined) => {
    const payload = JSON.stringify({
      id: 'evt_discount',
      object: 'event',
      type: 'customer.subscription.updated',
      created: 1_796_860_800,
      data: {
        object: {
          id: 'sub_123',
          object: 'subscription',
          customer: 'cus_123',
          status: 'active',
          metadata: { orgId: '00000000-0000-4000-8000-000000000001' },
          trial_end: null,
          cancel_at: null,
          cancel_at_period_end: false,
          ...(discounts ? { discounts } : {}),
          items: {
            data: [
              {
                price: {
                  id: 'price_m',
                  unit_amount: 4900,
                  recurring: { interval: 'month', interval_count: 1 },
                },
                quantity: 1,
                current_period_end: 1_799_452_800,
              },
            ],
          },
        },
      },
    });
    return provider.parseWebhook(
      payload,
      signer.webhooks.generateTestHeaderString({ payload, secret: SECRET }),
    ).subscription?.hasDiscount;
  };

  it('ids in the event (all Stripe sends) mean one is there; none, or no field, mean none', () => {
    expect(read(['di_1Unq'])).toBe(true);
    expect(read([])).toBe(false);
    expect(read(undefined)).toBe(false);
  });
});

describe('the 60-day refund with a 100% pilot code (decision 0080)', () => {
  async function* items<T>(list: T[]): AsyncGenerator<T> {
    for (const item of list) {
      await Promise.resolve();
      yield item;
    }
  }
  const invoice = (id: string, cents: number, paidAt: number) => ({
    id,
    amount_paid: cents,
    status_transitions: {
      paid_at: paidAt,
      finalized_at: null,
      marked_uncollectible_at: null,
      voided_at: null,
    },
  });

  // As in the test-mode run: six $0 invoices, then the first real charge.
  it('skips every $0 invoice, so the window runs from the first real charge', async () => {
    const month = 30 * 86_400;
    const stripe: Pick<GuaranteeStripe, 'invoices'> = {
      invoices: {
        list: () =>
          items([
            invoice('in_real', 4900, 6 * month),
            ...[5, 4, 3, 2, 1, 0].map((m) => invoice(`in_free_${String(m)}`, 0, m * month)),
          ]),
      },
    };
    const found = await paidInvoicesFrom(stripe, ['sub_pilot']);
    expect(found).toEqual([
      { invoiceId: 'in_real', paidAt: new Date(6 * month * 1000), amountPaidCents: 4900 },
    ]);
  });
});
