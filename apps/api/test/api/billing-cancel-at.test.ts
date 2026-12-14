// A cancellation Stripe schedules with cancel_at (how a trial cancelled in the
// portal comes through) is a plan set to end: stored, shown with its date, and
// no trial nudge goes out (decision 0037). The "Cancel plan" button opens
// Stripe's portal on cancelling and comes back to Billing.
import { randomUUID } from 'node:crypto';
import { BillingState, RedirectTo } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyBillingEvent } from '../../src/billing/billing.ts';
import { stripeProvider } from '../../src/billing/provider.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { stepState } from '../../src/leads/rules.ts';
import { loadSignals } from '../../src/leads/scheduler.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

let db: Database;
let app: FastifyInstance;
let billing: FakeBilling;
beforeAll(async () => {
  db = runtimeDatabase();
  billing = new FakeBilling();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, billing });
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
const state = async (cookie: string) =>
  BillingState.parse(
    (await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie } })).json(),
  );

const DAY = 86_400_000;
let seconds = 0;
/** A trial, and with cancelAt, the same trial after it was cancelled in the portal. */
function trialEvent(orgId: string, cancelAt: Date | null) {
  const trialEnd = new Date(Date.now() + 14 * DAY).toISOString();
  return app.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    payload: JSON.stringify({
      id: `evt_${randomUUID()}`,
      type: 'customer.subscription.updated',
      created: new Date(Date.now() + ++seconds * 1000).toISOString(),
      subscription: {
        orgId,
        customerId: `cus_${orgId.slice(0, 8)}`,
        subscriptionId: `sub_${orgId.slice(0, 8)}`,
        status: 'trialing',
        plan: 'monthly',
        quantity: 1,
        trialEnd,
        currentPeriodEnd: trialEnd,
        cancelAtPeriodEnd: cancelAt !== null,
        cancelAt: cancelAt?.toISOString() ?? null,
      },
    }),
    headers: { 'content-type': 'application/json', 'stripe-signature': 'valid' },
  });
}

describe('a trial cancelled in the portal', () => {
  it('stores cancel_at from the event and returns it in the billing state', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await trialEvent(orgId, null);
    expect(await state(site.cookie)).toMatchObject({ cancelAtPeriodEnd: false, cancelAt: null });

    const cancelAt = new Date(Date.now() + 14 * DAY);
    expect((await trialEvent(orgId, cancelAt)).statusCode).toBe(200);
    const row = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('subscriptions')
        .select(['cancel_at', 'cancel_at_period_end'])
        .executeTakeFirstOrThrow(),
    );
    expect(row).toEqual({ cancel_at: cancelAt, cancel_at_period_end: true });
    expect(await state(site.cookie)).toMatchObject({
      status: 'trialing',
      qrActive: true,
      cancelAtPeriodEnd: true,
      cancelAt: cancelAt.toISOString(),
    });

    // Admins read it; staff get the status only (decision 0026).
    const admin = await staffMemberOf(db, site, 'admin');
    expect(await state(admin)).toMatchObject({ cancelAt: cancelAt.toISOString() });
    const staff = await staffMemberOf(db, site);
    expect(await state(staff)).toMatchObject({ cancelAtPeriodEnd: false, cancelAt: null });
  });

  it('later event clears cancel_at', async () => {
    // Stripe sends the cancellation, then (the owner changed their mind) a later
    // event with cancel_at null: the stored row must forget the date.
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const row = () =>
      withTenant(db, orgId, (tx) =>
        tx
          .selectFrom('subscriptions')
          .select(['cancel_at', 'cancel_at_period_end', 'last_event_at'])
          .executeTakeFirstOrThrow(),
      );
    expect((await trialEvent(orgId, new Date(Date.now() + 14 * DAY))).statusCode).toBe(200);
    const scheduled = await row();
    expect(scheduled.cancel_at).not.toBeNull();
    expect(scheduled.cancel_at_period_end).toBe(true);

    expect((await trialEvent(orgId, null)).statusCode).toBe(200);
    const cleared = await row();
    expect(cleared.last_event_at.getTime()).toBeGreaterThan(scheduled.last_event_at.getTime());
    expect(cleared).toMatchObject({ cancel_at: null, cancel_at_period_end: false });
    expect(await state(site.cookie)).toMatchObject({ cancelAtPeriodEnd: false, cancelAt: null });
  });

  it('the lead rules treat a trial with cancel_at as not running', async () => {
    // Stripe's own event, read by the real adapter: cancel_at set,
    // cancel_at_period_end false, as the portal sends it.
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const secret = 'whsec_test_leads';
    const stripe = stripeProvider({
      secretKey: 'sk_test_offline',
      webhookSecret: secret,
      trialDays: 14,
      logError: () => undefined,
    });
    const trialEnd = Math.floor((Date.now() + 14 * DAY) / 1000);
    const eventFor = (cancelAt: number | null, created: number) => {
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
            status: 'trialing',
            metadata: { orgId },
            trial_end: trialEnd,
            cancel_at: cancelAt,
            cancel_at_period_end: false,
            items: {
              data: [
                {
                  price: {
                    id: 'price_monthly',
                    unit_amount: 4900,
                    recurring: { interval: 'month', interval_count: 1 },
                  },
                  quantity: 1,
                  current_period_end: trialEnd,
                },
              ],
            },
          },
        },
      });
      return stripe.parseWebhook(
        payload,
        new Stripe('sk_test_offline').webhooks.generateTestHeaderString({ payload, secret }),
      );
    };
    const now = Math.floor(Date.now() / 1000);
    const running = async () => {
      const signals = (await loadSignals(db, [orgId])).get(orgId);
      if (!signals) throw new Error('no signals');
      return stepState(signals).trialRunning;
    };

    expect(await applyBillingEvent(db, eventFor(null, now + 1))).toBe('applied');
    expect(await running()).toBe(true);
    expect(await applyBillingEvent(db, eventFor(trialEnd, now + 2))).toBe('applied');
    expect(await running()).toBe(false);
  });
});

describe('"Cancel plan"', () => {
  const cancel = (cookie: string) =>
    app.inject({
      method: 'POST',
      url: '/api/billing/portal/cancel',
      headers: { cookie, ...fromOurSite },
      // The reason step (decision 0038); one with no coupon, so the flow is plain.
      payload: { reason: 'other' },
    });

  it('opens the portal on cancelling the stored subscription, and comes back to Billing', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await trialEvent(orgId, null);
    const res = await cancel(site.cookie);
    expect(res.statusCode).toBe(200);
    RedirectTo.parse(res.json());
    const asked = billing.portalInputs.at(-1);
    expect(asked?.customerId).toBe(`cus_${orgId.slice(0, 8)}`);
    expect(asked?.returnUrl).toMatch(/\/app\/billing$/);
    expect(asked?.flow?.type).toBe('cancel');
    expect(asked?.flow?.subscriptionId).toBe(`sub_${orgId.slice(0, 8)}`);
    expect(asked?.flow?.returnUrl).toMatch(/\/app\/billing\?cancelled=1$/);
  });

  it('is the owner’s alone', async () => {
    const site = await signUpAndSignIn(app);
    await trialEvent(await orgOf(site), null);
    expect((await cancel(await staffMemberOf(db, site, 'admin'))).statusCode).toBe(403);
    expect((await cancel(await staffMemberOf(db, site))).statusCode).toBe(403);
  });

  it('is refused with no subscription, or one already set to end', async () => {
    const site = await signUpAndSignIn(app);
    expect((await cancel(site.cookie)).statusCode).toBe(400);
    await trialEvent(await orgOf(site), new Date(Date.now() + 14 * DAY));
    expect((await cancel(site.cookie)).statusCode).toBe(400);
  });

  it('the manage button still opens the portal with no flow', async () => {
    const site = await signUpAndSignIn(app);
    await trialEvent(await orgOf(site), null);
    const res = await app.inject({
      method: 'POST',
      url: '/api/billing/portal',
      headers: { cookie: site.cookie, ...fromOurSite },
    });
    expect(res.statusCode).toBe(200);
    expect(billing.portalInputs.at(-1)?.flow).toBeUndefined();
    // Stripe's "Return to Entrisa" link brings the owner back to say where the plan stands.
    expect(billing.portalInputs.at(-1)?.returnUrl).toMatch(/\/app\/billing\?returned=portal$/);
  });
});
