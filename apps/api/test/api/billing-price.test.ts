// The price went from $39 / $390 to $49 / $490 (decision 0067). A site that
// subscribed earlier keeps its price: its plan is read from the price's
// interval (the app has never heard of its price id), its amount is stored,
// and Billing shows that amount. A checkout whose price under the lookup key
// is not exactly PRICES answers 502 billing_unavailable and creates nothing.
// Stripe's own events, signed with its test signer and read by the real adapter.
import { randomUUID } from 'node:crypto';
import { BillingState, ErrorResponse } from '@app/shared';
import { LEGACY_PRICES, PRICE_LOOKUP_KEYS, PRICES, planPrice } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PricesClient } from '../../src/billing/prices.ts';
import { stripeProvider } from '../../src/billing/provider.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

const SECRET = 'whsec_test_price';
const signer = new Stripe('sk_test_offline');

/** What Stripe has under the lookup keys: the earlier amounts, as if the new prices were never made. */
const oldPricesUnderKeys: PricesClient = {
  list: () =>
    Promise.resolve({
      data: (['monthly', 'yearly'] as const).map(
        (plan) =>
          ({
            id: `price_under_key_${plan}`,
            active: true,
            currency: 'usd',
            lookup_key: PRICE_LOOKUP_KEYS[plan],
            product: 'prod_entrisa',
            type: 'recurring',
            unit_amount: LEGACY_PRICES[plan] * 100,
            recurring: { interval: plan === 'monthly' ? 'month' : 'year', interval_count: 1 },
          }) as unknown as Stripe.Price,
      ),
    }),
};

let db: Database;
let app: FastifyInstance;
const errors: string[] = [];
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    billing: stripeProvider({
      secretKey: 'sk_test_offline',
      webhookSecret: SECRET,
      trialDays: 14,
      logError: (m) => errors.push(m),
      pricesClient: oldPricesUnderKeys,
    }),
  });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};

const state = async (site: SignedUp) =>
  BillingState.parse(
    (
      await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie: site.cookie } })
    ).json(),
  );

const storedCents = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx.selectFrom('subscriptions').select('unit_amount_cents').executeTakeFirstOrThrow(),
  ).then((r) => r.unit_amount_cents);

let clock = Math.floor(Date.now() / 1000);
/** Posts a signed customer.subscription.updated, as Stripe sends it. */
async function webhook(
  orgId: string,
  price: { id: string; unit_amount: number | null; interval: 'month' | 'year' | null },
  created = ++clock,
) {
  const periodEnd = created + 30 * 86_400;
  const payload = JSON.stringify({
    id: `evt_${randomUUID()}`,
    object: 'event',
    type: 'customer.subscription.updated',
    created,
    data: {
      object: {
        id: `sub_${orgId.slice(0, 8)}`,
        object: 'subscription',
        customer: `cus_${orgId.slice(0, 8)}`,
        status: 'active',
        metadata: { orgId },
        trial_end: null,
        cancel_at: null,
        cancel_at_period_end: false,
        items: {
          data: [
            {
              price: {
                id: price.id,
                unit_amount: price.unit_amount,
                recurring: price.interval ? { interval: price.interval, interval_count: 1 } : null,
              },
              quantity: 1,
              current_period_end: periodEnd,
            },
          ],
        },
      },
    },
  });
  const res = await app.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    payload,
    headers: {
      'content-type': 'application/json',
      'stripe-signature': signer.webhooks.generateTestHeaderString({ payload, secret: SECRET }),
    },
  });
  expect(res.statusCode).toBe(200);
}

/** What the staff Billing page shows on the plan line (staff-en.ts 'billing.monthly' / 'billing.yearly'). */
const planLine = (s: BillingState) =>
  s.plan
    ? `$${String(planPrice(s.plan, s.priceCents))} per location per ${s.plan === 'monthly' ? 'month' : 'year'}`
    : null;

describe('a site that subscribed at the earlier price (grandfathered)', () => {
  it.each([
    ['yearly', 'year', 39000, '$390 per location per year'],
    ['monthly', 'month', 3900, '$39 per location per month'],
  ] as const)(
    '%s on an old price the app has never heard of: plan from the interval, %d stored and shown',
    async (plan, interval, cents, line) => {
      const site = await signUpAndSignIn(app);
      const orgId = await orgOf(site);
      await webhook(orgId, { id: `price_1Legacy${plan}`, unit_amount: cents, interval });
      expect(await storedCents(orgId)).toBe(cents);
      const s = await state(site);
      expect(s).toMatchObject({ plan, priceCents: cents, status: 'active' });
      expect(planLine(s)).toBe(line);
    },
  );
});

describe('a site on the current price', () => {
  it.each([
    ['yearly', 'year', 49000, '$490 per location per year'],
    ['monthly', 'month', 4900, '$49 per location per month'],
  ] as const)('%s: %d stored and shown', async (plan, interval, cents, line) => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await webhook(orgId, { id: `price_1Current${plan}`, unit_amount: cents, interval });
    const s = await state(site);
    expect(s).toMatchObject({ plan, priceCents: cents });
    expect(planLine(s)).toBe(line);
    expect(cents).toBe(PRICES[plan] * 100);
  });
});

describe('the stored amount', () => {
  it('an older event arriving after a newer one never overwrites it (last_event_at still rules)', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const newer = ++clock + 100;
    await webhook(orgId, { id: 'price_1Current', unit_amount: 49000, interval: 'year' }, newer);
    await webhook(orgId, { id: 'price_1Legacy', unit_amount: 3900, interval: 'month' }, newer - 50);
    expect(await state(site)).toMatchObject({ plan: 'yearly', priceCents: 49000 });
  });

  it('when Stripe gives no amount, the stored one stays', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await webhook(orgId, { id: 'price_1Legacy', unit_amount: 39000, interval: 'year' });
    await webhook(orgId, { id: 'price_1Legacy', unit_amount: null, interval: 'year' });
    expect(await storedCents(orgId)).toBe(39000);
  });

  it('a price with no recurring interval has no plan, as before', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await webhook(orgId, { id: 'price_1Once', unit_amount: 4900, interval: null });
    expect(await state(site)).toMatchObject({ plan: null });
  });

  it('a site with no subscription has no price; choosing a plan shows PRICES', async () => {
    const site = await signUpAndSignIn(app);
    const s = await state(site);
    expect(s.priceCents).toBeNull();
    expect(planPrice('monthly', s.priceCents)).toBe(49);
    expect(planPrice('yearly', s.priceCents)).toBe(490);
  });
});

describe('checkout', () => {
  it('refuses with 502 billing_unavailable when the price under a key is the old 3900 / 39000, and creates nothing', async () => {
    for (const plan of ['monthly', 'yearly'] as const) {
      const site = await signUpAndSignIn(app);
      const res = await app.inject({
        method: 'POST',
        url: '/api/billing/checkout',
        payload: { plan },
        headers: { ...fromOurSite, cookie: site.cookie },
      });
      expect(res.statusCode).toBe(502);
      expect(ErrorResponse.parse(res.json()).error.code).toBe('billing_unavailable');
      // Nothing was created: still no subscription, still a trial to start.
      expect(await state(site)).toMatchObject({ status: null, trialAvailable: true });
    }
    // Logged once (at most once a minute), naming the rule, never a price id.
    expect(errors.length).toBe(1);
    expect(errors[0]).toMatch(/3900 cents, not 4900/);
    expect(errors[0]).not.toMatch(/price_/);
  });
});
