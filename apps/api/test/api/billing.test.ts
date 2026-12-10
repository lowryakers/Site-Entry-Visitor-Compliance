// Billing: a site's QR codes go live when its trial starts, stay live while a
// card is retried, and stop when the subscription ends. Webhooks are verified,
// applied once, and never let an older event undo a newer one.
import { randomUUID } from 'node:crypto';
import { BillingState, ErrorResponse, RedirectTo } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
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

const state = async (site: SignedUp) =>
  BillingState.parse(
    (
      await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie: site.cookie } })
    ).json(),
  );
const qrStatus = async (site: SignedUp) =>
  (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).statusCode;

let seconds = 0;
function webhook(
  orgId: string,
  status: string,
  options: {
    id?: string;
    at?: Date;
    signature?: string;
    trialEnd?: string;
    currentPeriodEnd?: string;
    cancelAtPeriodEnd?: boolean;
    subscriptionId?: string;
  } = {},
) {
  const event = {
    id: options.id ?? `evt_${randomUUID()}`,
    type: 'customer.subscription.updated',
    created: (options.at ?? new Date(Date.now() + ++seconds * 1000)).toISOString(),
    subscription: {
      orgId,
      customerId: `cus_${orgId.slice(0, 8)}`,
      subscriptionId: options.subscriptionId ?? `sub_${orgId.slice(0, 8)}`,
      status,
      plan: 'monthly',
      quantity: 1,
      trialEnd: options.trialEnd ?? null,
      currentPeriodEnd: options.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: options.cancelAtPeriodEnd ?? false,
    },
  };
  return app.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    payload: JSON.stringify(event),
    headers: {
      'content-type': 'application/json',
      'stripe-signature': options.signature ?? 'valid',
    },
  });
}

describe('a new site', () => {
  it('has a trial to start, and its QR code is not live until it does', async () => {
    const site = await signUpAndSignIn(app);
    expect(await state(site)).toMatchObject({
      enabled: true,
      status: null,
      qrActive: false,
      trialAvailable: true,
    });
    expect(await qrStatus(site)).toBe(403);
    const body = ErrorResponse.parse(
      (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
    );
    expect(body.error.code).toBe('site_inactive');
  });

  it('passes the app’s language to checkout: Spanish when asked, English when not, and nothing else', async () => {
    const site = await signUpAndSignIn(app);
    const start = (payload: object) =>
      app.inject({
        method: 'POST',
        url: '/api/billing/checkout',
        payload,
        headers: { ...fromOurSite, cookie: site.cookie },
      });
    expect((await start({ plan: 'yearly', language: 'es' })).statusCode).toBe(200);
    expect(billing.checkouts.at(-1)).toMatchObject({ plan: 'yearly', language: 'es' });
    expect((await start({ plan: 'monthly' })).statusCode).toBe(200);
    expect(billing.checkouts.at(-1)).toMatchObject({ plan: 'monthly', language: 'en' });
    const before = billing.checkouts.length;
    expect((await start({ plan: 'monthly', language: 'fr' })).statusCode).toBe(400);
    expect(billing.checkouts.length).toBe(before);
  });

  it('starts the trial through checkout: one location, with the trial, for the owner', async () => {
    const site = await signUpAndSignIn(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/billing/checkout',
      payload: { plan: 'yearly' },
      headers: { ...fromOurSite, cookie: site.cookie },
    });
    expect(RedirectTo.parse(res.json()).url).toMatch(/^https:\/\/checkout\.example\//);
    expect(billing.checkouts.at(-1)).toMatchObject({
      orgId: await orgOf(site),
      email: site.email,
      plan: 'yearly',
      quantity: 1,
      withTrial: true,
    });
  });

  it('is the owner’s alone: an admin can neither start checkout nor open the portal', async () => {
    const site = await signUpAndSignIn(app);
    const admin = await staffMemberOf(db, site, 'admin');
    const as = (cookie: string, url: string, payload?: object) =>
      app.inject({
        method: 'POST',
        url,
        headers: { ...fromOurSite, cookie },
        ...(payload ? { payload } : {}),
      });
    expect((await as(admin, '/api/billing/checkout', { plan: 'monthly' })).statusCode).toBe(403);
    expect((await as(admin, '/api/billing/portal')).statusCode).toBe(403);
    // The admin still sees where billing stands.
    expect(
      (await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie: admin } }))
        .statusCode,
    ).toBe(200);
    // The owner can.
    expect((await as(site.cookie, '/api/billing/checkout', { plan: 'monthly' })).statusCode).toBe(
      200,
    );
  });

  it('cannot be checked out or managed by a plain staff member', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    const checkout = await app.inject({
      method: 'POST',
      url: '/api/billing/checkout',
      payload: { plan: 'monthly' },
      headers: { ...fromOurSite, cookie: staff },
    });
    expect(checkout.statusCode).toBe(403);
    const portal = await app.inject({
      method: 'POST',
      url: '/api/billing/portal',
      headers: { ...fromOurSite, cookie: staff },
    });
    expect(portal.statusCode).toBe(403);
  });

  it('shows staff whether the site is live, and nothing of the plan or its dates', async () => {
    const site = await signUpAndSignIn(app);
    const inTwoWeeks = new Date(Date.now() + 14 * 86_400_000).toISOString();
    await webhook(await orgOf(site), 'trialing', {
      trialEnd: inTwoWeeks,
      currentPeriodEnd: inTwoWeeks,
      cancelAtPeriodEnd: true,
    });
    const read = async (cookie: string) => {
      const res = await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie } });
      expect(res.statusCode).toBe(200);
      return BillingState.parse(res.json());
    };
    const owner = await read(site.cookie);
    const admin = await read(await staffMemberOf(db, site, 'admin'));
    const staff = await read(await staffMemberOf(db, site));
    // Owners and admins see the plan and when the trial ends.
    expect(owner.plan).toBe('monthly');
    expect(owner.trialEnd).not.toBeNull();
    expect(owner.currentPeriodEnd).not.toBeNull();
    expect(owner.cancelAtPeriodEnd).toBe(true);
    expect(admin).toEqual(owner);
    // Staff: what the screens need (live or not, the status, the deletion
    // date), and none of the plan or its dates.
    expect(staff).toEqual({
      ...owner,
      plan: null,
      trialEnd: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    });
    expect(staff.qrActive).toBe(true);
    expect(staff.status).toBe('trialing');
  });
});

describe('the subscription', () => {
  it('makes the QR code live while trialing, active or past due, and not once canceled', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    for (const [status, live] of [
      ['trialing', true],
      ['active', true],
      ['past_due', true],
      ['canceled', false],
      ['unpaid', false],
    ] as const) {
      expect((await webhook(orgId, status)).statusCode).toBe(200);
      expect(await qrStatus(site), status).toBe(live ? 200 : 403);
      expect((await state(site)).status).toBe(status);
    }
  });

  it('offers no second free trial, and refuses a second checkout while live', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await webhook(orgId, 'active');
    const again = await app.inject({
      method: 'POST',
      url: '/api/billing/checkout',
      payload: { plan: 'monthly' },
      headers: { ...fromOurSite, cookie: site.cookie },
    });
    expect(again.statusCode).toBe(400);
    await webhook(orgId, 'canceled');
    expect((await state(site)).trialAvailable).toBe(false);
    await app.inject({
      method: 'POST',
      url: '/api/billing/checkout',
      payload: { plan: 'monthly' },
      headers: { ...fromOurSite, cookie: site.cookie },
    });
    expect(billing.checkouts.at(-1)).toMatchObject({ orgId, withTrial: false });
  });

  it('opens the billing portal for an existing customer', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await webhook(orgId, 'trialing');
    const res = await app.inject({
      method: 'POST',
      url: '/api/billing/portal',
      headers: { ...fromOurSite, cookie: site.cookie },
    });
    expect(RedirectTo.parse(res.json()).url).toBe('https://billing.example/portal');
  });
});

describe('the webhook', () => {
  it('refuses an event whose signature does not match, and changes nothing', async () => {
    const site = await signUpAndSignIn(app);
    const res = await webhook(await orgOf(site), 'active', { signature: 'forged' });
    expect(res.statusCode).toBe(400);
    expect((await state(site)).status).toBeNull();
  });

  it('acknowledges an event for a site that does not exist, so it is not retried for days', async () => {
    const res = await webhook(randomUUID(), 'trialing');
    expect(res.statusCode).toBe(200);
  });

  it('starts the 30-day export window when the subscription ends, and closes it if it comes back', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await webhook(orgId, 'active');
    expect((await state(site)).deletesOn).toBeNull();
    await webhook(orgId, 'canceled');
    const first = (await state(site)).deletesOn;
    expect(first).not.toBeNull();
    const days = (Date.parse(first ?? '') - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
    // A later "still canceled" event does not restart the window.
    await webhook(orgId, 'canceled');
    expect((await state(site)).deletesOn).toBe(first);
    await webhook(orgId, 'active');
    expect((await state(site)).deletesOn).toBeNull();
  });

  it('applies a redelivered event once', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const id = `evt_${randomUUID()}`;
    await webhook(orgId, 'trialing', { id });
    await webhook(orgId, 'canceled', { id }); // same event id: a redelivery, ignored
    expect((await state(site)).status).toBe('trialing');
  });

  it('never lets an older event undo a newer one', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const now = Date.now();
    await webhook(orgId, 'active', { at: new Date(now + 60_000) });
    await webhook(orgId, 'trialing', { at: new Date(now) }); // arrives late, but is older
    expect((await state(site)).status).toBe('active');
  });

  it('never lets an old subscription ending end the live one', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const now = Date.now();
    await webhook(orgId, 'active', {
      subscriptionId: `sub_NEW_${orgId.slice(0, 8)}`,
      at: new Date(now),
    });
    const late = await webhook(orgId, 'canceled', {
      subscriptionId: `sub_OLD_${orgId.slice(0, 8)}`,
      at: new Date(now + 60_000),
    });
    expect(late.statusCode).toBe(200);
    expect(await state(site)).toMatchObject({ status: 'active', qrActive: true });
    expect(await qrStatus(site)).toBe(200);
    const { events, ignored } = await withTenant(db, orgId, async (tx) => ({
      events: await tx.selectFrom('billing_events').select('stripe_event_id').execute(),
      ignored: await tx
        .selectFrom('audit_log')
        .select(['subject_id', sql<string>`data->>'reason'`.as('reason')])
        .where('action', '=', 'billing.ended_event_ignored')
        .execute(),
    }));
    expect(events).toHaveLength(2); // the ignored event is still recorded
    expect(ignored).toEqual([
      {
        subject_id: `sub_OLD_${orgId.slice(0, 8)}`,
        reason: 'ignored ended event for other subscription',
      },
    ]);
  });

  it.each(['unpaid', 'paused', 'incomplete'])(
    'never lets another subscription going %s switch off the live one',
    async (status) => {
      const site = await signUpAndSignIn(app);
      const orgId = await orgOf(site);
      const now = Date.now();
      const live = `sub_NEW_${orgId.slice(0, 8)}`;
      await webhook(orgId, 'active', { subscriptionId: live, at: new Date(now) });
      await webhook(orgId, status, {
        subscriptionId: `sub_OLD_${orgId.slice(0, 8)}`,
        at: new Date(now + 60_000),
      });
      expect(await state(site)).toMatchObject({ status: 'active', qrActive: true });
      const ignored = await withTenant(db, orgId, (tx) =>
        tx
          .selectFrom('audit_log')
          .select(['subject_id', sql<string>`data->>'reason'`.as('reason')])
          .where('action', '=', 'billing.ended_event_ignored')
          .execute(),
      );
      expect(ignored).toEqual([
        {
          subject_id: `sub_OLD_${orgId.slice(0, 8)}`,
          reason: 'ignored non-live event for other subscription',
        },
      ]);
    },
  );

  it('lets a new live subscription replace an unpaid one, and the old one ending then changes nothing', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const now = Date.now();
    const old = `sub_A_${orgId.slice(0, 8)}`;
    await webhook(orgId, 'unpaid', { subscriptionId: old, at: new Date(now) });
    expect((await state(site)).qrActive).toBe(false);
    await webhook(orgId, 'active', {
      subscriptionId: `sub_NEW_${orgId.slice(0, 8)}`,
      at: new Date(now + 60_000),
    });
    expect(await state(site)).toMatchObject({ status: 'active', qrActive: true });
    await webhook(orgId, 'canceled', { subscriptionId: old, at: new Date(now + 120_000) });
    expect(await state(site)).toMatchObject({ status: 'active', qrActive: true });
  });

  it('applies every event for the stored subscription itself, live or not', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const now = Date.now();
    const id = `sub_SAME_${orgId.slice(0, 8)}`;
    await webhook(orgId, 'active', { subscriptionId: id, at: new Date(now) });
    await webhook(orgId, 'unpaid', { subscriptionId: id, at: new Date(now + 60_000) });
    expect(await state(site)).toMatchObject({ status: 'unpaid', qrActive: false });
    await webhook(orgId, 'active', { subscriptionId: id, at: new Date(now + 120_000) });
    expect(await state(site)).toMatchObject({ status: 'active', qrActive: true });
  });

  it('lets a new subscription replace one that has ended', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const now = Date.now();
    await webhook(orgId, 'canceled', {
      subscriptionId: `sub_OLD_${orgId.slice(0, 8)}`,
      at: new Date(now),
    });
    expect((await state(site)).qrActive).toBe(false);
    await webhook(orgId, 'active', {
      subscriptionId: `sub_NEW_${orgId.slice(0, 8)}`,
      at: new Date(now + 60_000),
    });
    expect(await state(site)).toMatchObject({ status: 'active', qrActive: true });
    // And the replacement then ends normally.
    await webhook(orgId, 'canceled', {
      subscriptionId: `sub_NEW_${orgId.slice(0, 8)}`,
      at: new Date(now + 120_000),
    });
    expect(await state(site)).toMatchObject({ status: 'canceled', qrActive: false });
  });

  it('needs no Origin header, unlike every other change request', async () => {
    const site = await signUpAndSignIn(app);
    expect((await webhook(await orgOf(site), 'trialing')).statusCode).toBe(200);
  });
});
