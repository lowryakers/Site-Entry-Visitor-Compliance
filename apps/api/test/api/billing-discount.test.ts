// A promotion code or coupon on the site's subscription (decision 0104):
// Stripe's event lists only the discount's id, so the webhook reads its facts
// from Stripe and stores them with the rest of the row. Billing shows it to the
// owner and to admins while it lasts, never after its end, and an event that
// arrives late never brings back one that is gone. The cancel offer (decision
// 0038) is not made on top of it, and cancelling still works.
import { randomUUID } from 'node:crypto';
import { BillingState, LocationPreview, RedirectTo } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DiscountFacts } from '../../src/billing/discounts.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

const DAY = 86_400_000;
let db: Database;
let app: FastifyInstance;
let billing: FakeBilling;
beforeAll(async () => {
  db = runtimeDatabase();
  billing = new FakeBilling();
  app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    billing,
    retentionCoupons: { fifty: 'coupon_fifty_test', freeMonth: 'coupon_free_month_test' },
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
const subOf = (orgId: string) => `sub_${orgId.slice(0, 8)}`;

const PILOT: DiscountFacts = {
  name: 'Pilot code',
  percentOff: 100,
  amountOffCents: null,
  duration: 'repeating',
  endsAt: new Date(Date.now() + 180 * DAY),
};

let seconds = 0;
/** Stripe's customer.subscription.updated for the site, at `at` (default: the next second). */
async function event(
  orgId: string,
  over: { hasDiscount: boolean; status?: string; at?: Date },
): Promise<number> {
  const end = new Date(Date.now() + 14 * DAY).toISOString();
  const status = over.status ?? 'active';
  const res = await app.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    payload: JSON.stringify({
      id: `evt_${randomUUID()}`,
      type: 'customer.subscription.updated',
      created: (over.at ?? new Date(Date.now() + ++seconds * 1000)).toISOString(),
      subscription: {
        orgId,
        customerId: `cus_${orgId.slice(0, 8)}`,
        subscriptionId: subOf(orgId),
        status,
        plan: 'monthly',
        unitAmountCents: 4900,
        quantity: 1,
        trialEnd: status === 'trialing' ? end : null,
        currentPeriodEnd: end,
        cancelAtPeriodEnd: false,
        hasDiscount: over.hasDiscount,
      },
    }),
    headers: { 'content-type': 'application/json', 'stripe-signature': 'valid' },
  });
  return res.statusCode;
}

const billingOf = async (cookie: string) => {
  const res = await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie } });
  expect(res.statusCode, res.body).toBe(200);
  return BillingState.parse(res.json());
};

async function discountedSite(facts: DiscountFacts | null = PILOT) {
  const site = await signUpAndSignIn(app);
  const orgId = await orgOf(site);
  if (facts) billing.discounts.set(subOf(orgId), facts);
  expect(await event(orgId, { hasDiscount: facts !== null })).toBe(200);
  return { site, orgId };
}

describe('Billing reports the discount', () => {
  it('a 100% pilot code: its name, percent and end, to the owner and to an admin', async () => {
    const { site, orgId } = await discountedSite();
    expect(billing.discountReads.at(-1)).toBe(subOf(orgId));
    const expected = {
      name: 'Pilot code',
      percentOff: 100,
      amountOffCents: null,
      duration: 'repeating',
      endsAt: PILOT.endsAt?.toISOString(),
    };
    const owner = await billingOf(site.cookie);
    expect(owner.discount).toEqual(expected);
    // The site's own price is still the one reported (decision 0067).
    expect(owner.priceCents).toBe(4900);
    // Admins read Billing (decision 0026) and see the same line.
    expect((await billingOf(await staffMemberOf(db, site, 'admin'))).discount).toEqual(expected);
  });

  it('an amount off for as long as the plan runs', async () => {
    const { site } = await discountedSite({
      name: null,
      percentOff: null,
      amountOffCents: 1000,
      duration: 'forever',
      endsAt: null,
    });
    expect((await billingOf(site.cookie)).discount).toEqual({
      name: null,
      percentOff: null,
      amountOffCents: 1000,
      duration: 'forever',
      endsAt: null,
    });
  });

  it('none when the subscription has none, and Stripe is not asked', async () => {
    const reads = billing.discountReads.length;
    const { site } = await discountedSite(null);
    expect(billing.discountReads).toHaveLength(reads);
    expect((await billingOf(site.cookie)).discount).toBeNull();
  });

  it('a discount whose end has passed is not shown, before Stripe says anything more', async () => {
    const { site } = await discountedSite({ ...PILOT, endsAt: new Date(Date.now() - 1000) });
    expect((await billingOf(site.cookie)).discount).toBeNull();
  });

  it('removed in Stripe: the next event clears it', async () => {
    const { site, orgId } = await discountedSite();
    billing.discounts.delete(subOf(orgId));
    expect(await event(orgId, { hasDiscount: false })).toBe(200);
    expect((await billingOf(site.cookie)).discount).toBeNull();
  });

  it('not shown once the plan has ended', async () => {
    const { site, orgId } = await discountedSite();
    expect(await event(orgId, { hasDiscount: true, status: 'canceled' })).toBe(200);
    expect((await billingOf(site.cookie)).discount).toBeNull();
  });
});

describe('events that arrive late or out of order', () => {
  it('an older event that still listed the discount does not bring it back', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const t0 = new Date(Date.now() + 10_000_000);
    // Stripe still has a discount when it is read, as a retried old event would find it.
    billing.discounts.set(subOf(orgId), PILOT);
    expect(await event(orgId, { hasDiscount: false, at: new Date(t0.getTime() + 2000) })).toBe(200);
    expect(await event(orgId, { hasDiscount: true, at: t0 })).toBe(200);
    expect((await billingOf(site.cookie)).discount).toBeNull();
    // A newer event with the discount does show it.
    expect(await event(orgId, { hasDiscount: true, at: new Date(t0.getTime() + 3000) })).toBe(200);
    expect((await billingOf(site.cookie)).discount?.percentOff).toBe(100);
  });

  it('a failed read from Stripe answers 500 and records nothing, so Stripe sends it again', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    billing.discounts.set(subOf(orgId), 'throw');
    const at = new Date(Date.now() + 20_000_000);
    expect(await event(orgId, { hasDiscount: true, at })).toBe(500);
    const stored = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('billing_events').select('stripe_event_id').execute(),
    );
    expect(stored).toHaveLength(0);
    billing.discounts.set(subOf(orgId), PILOT);
    expect(await event(orgId, { hasDiscount: true, at })).toBe(200);
    expect((await billingOf(site.cookie)).discount?.name).toBe('Pilot code');
  });
});

describe('cancelling a discounted plan (decision 0038)', () => {
  it('makes no retention offer, and cancelling still opens Stripe’s cancel page', async () => {
    const { site, orgId } = await discountedSite();
    // Stripe lists the promotion code's discount on the subscription (seen in test mode).
    billing.hasDiscount = true;
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/billing/portal/cancel',
        headers: { cookie: site.cookie, ...fromOurSite },
        payload: { reason: 'too_expensive' },
        remoteAddress: nextIp(),
      });
      expect(res.statusCode, res.body).toBe(200);
      RedirectTo.parse(res.json());
      const flow = billing.portalInputs.at(-1)?.flow;
      expect(flow).toMatchObject({ type: 'cancel', subscriptionId: subOf(orgId) });
      expect(flow).not.toHaveProperty('retentionCoupon');
    } finally {
      billing.hasDiscount = false;
    }
  });
});

describe('adding a location on a discounted plan (decision 0095)', () => {
  const previewOf = async (site: SignedUp) => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/locations/preview',
      remoteAddress: nextIp(),
      headers: { cookie: site.cookie },
    });
    expect(res.statusCode, res.body).toBe(200);
    return LocationPreview.parse(res.json());
  };

  it('the confirmation carries the discount as Billing shows it, and none without one', async () => {
    const { site, orgId } = await discountedSite();
    billing.addSubscription(subOf(orgId));
    const discounted = await previewOf(site);
    expect(discounted.billing).toBe('billed');
    expect(discounted.discount).toEqual((await billingOf(site.cookie)).discount);
    expect(discounted.discount?.percentOff).toBe(100);

    const plain = await discountedSite(null);
    billing.addSubscription(subOf(plain.orgId));
    expect((await previewOf(plain.site)).discount).toBeNull();
  });
});
