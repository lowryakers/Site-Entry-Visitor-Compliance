// Which Stripe prices new checkouts use (decision 0067): found by lookup key,
// used only when exactly PRICES, remembered for five minutes, and the last good
// answer kept when Stripe cannot be reached.
import { PRICE_LOOKUP_KEYS, PRICES, LEGACY_PRICES } from '@app/shared/plans';
import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import {
  PRICE_CACHE_MS,
  PRICE_LOG_EVERY_MS,
  PriceUnavailableError,
  priceResolver,
  type PricesClient,
} from '../../src/billing/prices.ts';
import { stripeProvider } from '../../src/billing/provider.ts';

type Plan = 'monthly' | 'yearly';
const INTERVAL = { monthly: 'month', yearly: 'year' } as const;

const price = (plan: Plan, over: Partial<Stripe.Price> = {}): Stripe.Price =>
  ({
    id: `price_test_${plan}`,
    object: 'price',
    active: true,
    currency: 'usd',
    lookup_key: PRICE_LOOKUP_KEYS[plan],
    product: 'prod_entrisa',
    type: 'recurring',
    unit_amount: PRICES[plan] * 100,
    recurring: { interval: INTERVAL[plan], interval_count: 1 },
    ...over,
  }) as unknown as Stripe.Price;

/** A stand-in for stripe.prices: list only, answering what `answer` holds. */
function fakePrices(answer: () => Stripe.Price[] | Error) {
  const calls: Stripe.PriceListParams[] = [];
  const client: PricesClient = {
    list(params) {
      calls.push(params);
      const a = answer();
      return a instanceof Error ? Promise.reject(a) : Promise.resolve({ data: a });
    },
  };
  return { client, calls };
}

const clock = () => {
  let t = 1_000_000;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
};

describe('the price resolver', () => {
  it('resolves both prices by lookup key, asking for active prices only', async () => {
    const { client, calls } = fakePrices(() => [price('monthly'), price('yearly')]);
    const resolved = await priceResolver(client, { logError: () => undefined }).current();
    expect(resolved).toEqual({
      monthly: { id: 'price_test_monthly', product: 'prod_entrisa', unitAmountCents: 4900 },
      yearly: { id: 'price_test_yearly', product: 'prod_entrisa', unitAmountCents: 49000 },
    });
    expect(calls).toEqual([
      {
        lookup_keys: ['entrisa_location_monthly', 'entrisa_location_yearly'],
        active: true,
        limit: 10,
      },
    ]);
  });

  it('refuses the old 3900 / 39000 prices under the keys', async () => {
    for (const plan of ['monthly', 'yearly'] as const) {
      const errors: string[] = [];
      const { client } = fakePrices(() =>
        [price('monthly'), price('yearly')].map((p) =>
          p.lookup_key === PRICE_LOOKUP_KEYS[plan]
            ? { ...p, unit_amount: LEGACY_PRICES[plan] * 100 }
            : p,
        ),
      );
      const resolver = priceResolver(client, { logError: (m) => errors.push(m) });
      await expect(resolver.current()).rejects.toBeInstanceOf(PriceUnavailableError);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(`${String(LEGACY_PRICES[plan] * 100)} cents`);
      // The log line names the plan and the rule, never a price id.
      expect(errors[0]).not.toMatch(/price_/);
    }
  });

  it.each([
    ['a wrong currency', { currency: 'eur' }],
    ['a wrong interval', { recurring: { interval: 'week', interval_count: 1 } }],
    ['every two months', { recurring: { interval: 'month', interval_count: 2 } }],
    ['a one-time price', { type: 'one_time', recurring: null }],
    ['an inactive price', { active: false }],
  ] as [string, Partial<Stripe.Price>][])('refuses %s', async (_, over) => {
    const { client } = fakePrices(() => [price('monthly', over), price('yearly')]);
    await expect(
      priceResolver(client, { logError: () => undefined }).current(),
    ).rejects.toBeInstanceOf(PriceUnavailableError);
  });

  it('refuses a missing price, and prices on two different products', async () => {
    const missing = fakePrices(() => [price('yearly')]);
    await expect(
      priceResolver(missing.client, { logError: () => undefined }).current(),
    ).rejects.toThrow(/no active price has the lookup key entrisa_location_monthly/);
    const split = fakePrices(() => [price('monthly'), price('yearly', { product: 'prod_other' })]);
    await expect(
      priceResolver(split.client, { logError: () => undefined }).current(),
    ).rejects.toThrow(/different products/);
  });

  it('remembers an answer for five minutes, then asks again', async () => {
    const c = clock();
    const { client, calls } = fakePrices(() => [price('monthly'), price('yearly')]);
    const resolver = priceResolver(client, { logError: () => undefined, now: c.now });
    await resolver.current();
    c.advance(PRICE_CACHE_MS - 1);
    await resolver.current();
    expect(calls).toHaveLength(1);
    c.advance(1);
    await resolver.current();
    expect(calls).toHaveLength(2);
  });

  it('two callers at once share one request', async () => {
    const { client, calls } = fakePrices(() => [price('monthly'), price('yearly')]);
    const resolver = priceResolver(client, { logError: () => undefined });
    await Promise.all([resolver.current(), resolver.current()]);
    expect(calls).toHaveLength(1);
  });

  it('keeps the last good answer when a later lookup fails', async () => {
    const c = clock();
    let answer: Stripe.Price[] | Error = [price('monthly'), price('yearly')];
    const errors: string[] = [];
    const { client, calls } = fakePrices(() => answer);
    const resolver = priceResolver(client, { logError: (m) => errors.push(m), now: c.now });
    const good = await resolver.current();
    answer = new Error('connect ECONNREFUSED');
    c.advance(PRICE_CACHE_MS);
    expect(await resolver.current()).toEqual(good);
    expect(calls).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it('with no good answer yet, a failed lookup refuses, and logs at most once a minute', async () => {
    const c = clock();
    const errors: string[] = [];
    const { client } = fakePrices(() => new Error('connect ECONNREFUSED'));
    const resolver = priceResolver(client, { logError: (m) => errors.push(m), now: c.now });
    await expect(resolver.current()).rejects.toBeInstanceOf(PriceUnavailableError);
    c.advance(PRICE_LOG_EVERY_MS - 1);
    await expect(resolver.current()).rejects.toBeInstanceOf(PriceUnavailableError);
    expect(errors).toHaveLength(1);
    c.advance(1);
    await expect(resolver.current()).rejects.toBeInstanceOf(PriceUnavailableError);
    expect(errors).toHaveLength(2);
  });

  it('a price that turns wrong is refused at once, not covered by the last good answer', async () => {
    const c = clock();
    let answer = [price('monthly'), price('yearly')];
    const { client } = fakePrices(() => answer);
    const resolver = priceResolver(client, { logError: () => undefined, now: c.now });
    await resolver.current();
    answer = [price('monthly', { unit_amount: 3900 }), price('yearly')];
    c.advance(PRICE_CACHE_MS);
    await expect(resolver.current()).rejects.toBeInstanceOf(PriceUnavailableError);
  });
});

describe('checkout with the real adapter', () => {
  const provider = (answer: () => Stripe.Price[] | Error) => {
    const fake = fakePrices(answer);
    return {
      calls: fake.calls,
      stripe: stripeProvider({
        secretKey: 'sk_test_offline',
        webhookSecret: 'whsec_offline',
        trialDays: 14,
        logError: () => undefined,
        pricesClient: fake.client,
      }),
    };
  };
  const input = {
    orgId: '00000000-0000-4000-8000-000000000001',
    email: 'owner@example.com',
    quantity: 1,
    withTrial: true,
    successUrl: 'https://app.example/app/billing?started=1',
    cancelUrl: 'https://app.example/app/billing',
    language: 'en' as const,
  };

  it('refuses before asking Stripe for a session when the price under a key is the old one', async () => {
    // A Stripe call would fail with a connection error (an offline key, no
    // network): a PriceUnavailableError proves checkout stopped before it.
    const { stripe, calls } = provider(() => [
      price('monthly', { unit_amount: 3900 }),
      price('yearly', { unit_amount: 39000 }),
    ]);
    for (const plan of ['monthly', 'yearly'] as const)
      await expect(stripe.createCheckout({ ...input, plan })).rejects.toBeInstanceOf(
        PriceUnavailableError,
      );
    expect(calls.length).toBeGreaterThan(0);
    expect(await stripe.checkPrices()).toBe(false);
  });

  it('checkPrices answers true when both prices are right, and never throws', async () => {
    expect(await provider(() => [price('monthly'), price('yearly')]).stripe.checkPrices()).toBe(
      true,
    );
    expect(await provider(() => new Error('down')).stripe.checkPrices()).toBe(false);
  });
});
