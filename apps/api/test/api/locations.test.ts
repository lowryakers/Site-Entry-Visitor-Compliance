// Adding a location after sign-up (decision 0095): owners and admins add one,
// staff cannot; the plan's quantity follows the number of locations, prorated
// by Stripe; a double tap adds one; a Stripe failure adds none and leaves the
// plan as it was; without a live subscription Stripe is never called.
import { randomUUID } from 'node:crypto';
import {
  EntryPointInfos,
  ErrorResponse,
  LocationAdded,
  LocationInfos,
  LocationPreview,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { ensureDemoSite } from '../../src/domain/demo.ts';
import { addLocation } from '../../src/domain/locations.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling, type FakeSubscription } from '../support/billing.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';

let db: Database;
let app: FastifyInstance;
let unbilledApp: FastifyInstance;
let billing: FakeBilling;
beforeAll(async () => {
  db = runtimeDatabase();
  billing = new FakeBilling();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, billing });
  // BILLING_PROVIDER=none (development, staging): no Stripe at all.
  unbilledApp = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await unbilledApp.close();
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

let seconds = 0;
/** Stripe's webhook for the site's subscription, as the fake's "Stripe" has it now. */
async function webhook(orgId: string, subscriptionId: string, sub: FakeSubscription) {
  const event = {
    id: `evt_${randomUUID()}`,
    type: 'customer.subscription.updated',
    created: new Date(Date.now() + ++seconds * 1000).toISOString(),
    subscription: {
      orgId,
      customerId: `cus_${orgId.slice(0, 8)}`,
      subscriptionId,
      status: sub.status,
      plan: sub.plan,
      unitAmountCents: sub.unitAmountCents,
      quantity: sub.quantity,
      trialEnd: sub.trialEnd?.toISOString() ?? null,
      currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd || sub.cancelAt !== null,
      cancelAt: sub.cancelAt?.toISOString() ?? null,
    },
  };
  const res = await app.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    payload: JSON.stringify(event),
    headers: { 'content-type': 'application/json', 'stripe-signature': 'valid' },
  });
  expect(res.statusCode).toBe(200);
}

/** A signed-up site whose subscription is in "Stripe" and stored through the webhook. */
async function subscribedSite(sub: Partial<FakeSubscription> = {}) {
  const site = await signUpAndSignIn(app);
  const orgId = await orgOf(site);
  const subscriptionId = `sub_${randomUUID().slice(0, 12)}`;
  const made = billing.addSubscription(subscriptionId, sub);
  await webhook(orgId, subscriptionId, made);
  return { site, orgId, subscriptionId, stripe: made };
}

const add = (
  site: { cookie: string },
  body: object = {},
  options: { server?: FastifyInstance; headers?: Record<string, string> } = {},
) =>
  (options.server ?? app).inject({
    method: 'POST',
    url: '/api/locations',
    remoteAddress: nextIp(),
    headers: options.headers ?? { ...fromOurSite, cookie: site.cookie },
    payload: { key: randomUUID(), name: 'Warehouse 2', timezone: 'America/Chicago', ...body },
  });
const preview = (site: { cookie: string }, server = app) =>
  server.inject({
    method: 'GET',
    url: '/api/locations/preview',
    remoteAddress: nextIp(),
    headers: { cookie: site.cookie },
  });
const list = async (site: { cookie: string }) =>
  LocationInfos.parse(
    (
      await app.inject({ method: 'GET', url: '/api/locations', headers: { cookie: site.cookie } })
    ).json(),
  );
const callsFor = (subscriptionId: string) =>
  billing.quantityCalls.filter((c) => c.subscriptionId === subscriptionId);
const audit = (orgId: string, action: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['actor_id', 'subject_id', 'data'])
      .where('action', '=', action)
      .execute(),
  );
const storedQuantity = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx.selectFrom('subscriptions').select('quantity').executeTakeFirstOrThrow(),
  ).then((r) => r.quantity);

describe('who can add a location', () => {
  it('an owner adds one: its QR code works, the plan goes to 2, and the audit log says who', async () => {
    const { site, orgId, subscriptionId, stripe } = await subscribedSite();
    const key = randomUUID();
    const res = await add(site, { key, name: 'Dock B', timezone: 'America/New_York' });
    expect(res.statusCode).toBe(200);
    const added = LocationAdded.parse(res.json());
    expect(added.location).toMatchObject({ name: 'Dock B', timezone: 'America/New_York' });
    expect(added.locations.map((l) => l.name)).toEqual(['Plant 1', 'Dock B']);
    expect(added).toMatchObject({ newTotalCents: 9_800, plan: 'monthly' });
    expect(stripe.quantity).toBe(2);
    const [call, ...more] = callsFor(subscriptionId);
    expect(more).toEqual([]);
    expect(call?.quantity).toBe(2);
    expect(call?.idempotencyKey).toBe(`location-add:${orgId}:${key}`);

    const [entry] = await audit(orgId, 'location.added');
    expect(entry).toMatchObject({ subject_id: added.location.id });
    expect(entry?.data).toEqual({ role: 'owner', locations: 2 });
    const owner = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('users').select('id').where('role', '=', 'owner').executeTakeFirstOrThrow(),
    );
    expect(entry?.actor_id).toBe(owner.id);
    // An owner adding is not news to the owner.
    expect((await emailsTo(site.email)).map((e) => e.template)).not.toContain('location_added');

    // The new location's own "Main entrance" poster opens its sign-in.
    const points = EntryPointInfos.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/entry-points',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    const poster = points.find((p) => p.id === added.location.posterEntryPointId);
    expect(poster).toMatchObject({ kind: 'qr', label: 'Main entrance', locationName: 'Dock B' });
    const token = new URL(poster?.url ?? 'x:').pathname.split('/').at(-1);
    expect((await app.inject({ method: 'GET', url: `/api/entry/${token ?? ''}` })).statusCode).toBe(
      200,
    );
  });

  it('an admin adds one, and every owner gets an email saying who', async () => {
    const { site, orgId, stripe } = await subscribedSite();
    const admin = await staffMemberOf(db, site, 'admin');
    const res = await add({ cookie: admin }, { name: 'Yard' });
    expect(res.statusCode).toBe(200);
    expect(stripe.quantity).toBe(2);
    const [entry] = await audit(orgId, 'location.added');
    expect(entry?.data).toEqual({ role: 'admin', locations: 2 });
    const mail = (await emailsTo(site.email)).filter((e) => e.template === 'location_added');
    expect(mail).toEqual([
      expect.objectContaining({
        language: 'en',
        data: expect.objectContaining({
          locationName: 'Yard',
          addedBy: 'Pat Staff',
          locations: 2,
        }) as object,
      }),
    ]);
  });

  it('staff see the list, but not what adding costs, and cannot add', async () => {
    const { site, subscriptionId, stripe } = await subscribedSite();
    const staff = { cookie: await staffMemberOf(db, site, 'staff') };
    expect((await list(staff)).map((l) => l.name)).toEqual(['Plant 1']);
    expect((await preview(staff)).statusCode).toBe(403);
    expect((await add(staff)).statusCode).toBe(403);
    expect(await list(site)).toHaveLength(1);
    expect(stripe.quantity).toBe(1);
    expect(callsFor(subscriptionId)).toEqual([]);
  });

  it('refuses another origin, and a request with none', async () => {
    const { site, subscriptionId } = await subscribedSite();
    const evil = await add(
      site,
      {},
      {
        headers: { origin: 'https://evil.example', cookie: site.cookie },
      },
    );
    expect(evil.statusCode).toBe(403);
    const bare = await add(site, {}, { headers: { cookie: site.cookie } });
    expect(bare.statusCode).toBe(403);
    expect(await list(site)).toHaveLength(1);
    expect(callsFor(subscriptionId)).toEqual([]);
  });

  it('refuses the demo site', async () => {
    // The demo has no users (decision 0049), so no request can reach this as
    // it; the refusal is checked where the work is done. The database holds one
    // demo, and other files' servers make it at start-up (demoEnabled), so this
    // takes the same ensure step rather than marking a second one, which failed
    // whenever a server had made it first.
    const { orgId } = await ensureDemoSite(db, loadPacks());
    const before = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('locations').select('id').execute(),
    );
    await expect(
      addLocation(
        db,
        billing,
        { orgId, userId: randomUUID(), role: 'owner', log: { warn: () => undefined } },
        { key: randomUUID(), name: 'Another', timezone: 'America/Chicago' },
        'https://entrisa.example',
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: 'forbidden' });
    const after = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('locations').select('id').execute(),
    );
    expect(after).toEqual(before);
  });

  it('refuses a time zone that is not one, and an empty name', async () => {
    const { site, subscriptionId } = await subscribedSite();
    expect((await add(site, { timezone: 'Mars/Olympus' })).statusCode).toBe(400);
    expect((await add(site, { name: '   ' })).statusCode).toBe(400);
    expect(await list(site)).toHaveLength(1);
    expect(callsFor(subscriptionId)).toEqual([]);
  });
});

describe('one add, however often it is sent', () => {
  it('a double tap makes one location and raises the plan once', async () => {
    const { site, orgId, subscriptionId, stripe } = await subscribedSite();
    const key = randomUUID();
    const [a, b] = await Promise.all([add(site, { key }), add(site, { key })]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    const first = LocationAdded.parse(a.json());
    expect(LocationAdded.parse(b.json()).location.id).toBe(first.location.id);
    // A retry later, too.
    const retry = LocationAdded.parse((await add(site, { key })).json());
    expect(retry.location.id).toBe(first.location.id);
    expect(retry.locations).toHaveLength(2);

    expect(await list(site)).toHaveLength(2);
    expect(stripe.quantity).toBe(2);
    expect(callsFor(subscriptionId)).toHaveLength(1);
    expect(await audit(orgId, 'location.added')).toHaveLength(1);
  });

  it('each new key is another location: the quantity is always the number of locations', async () => {
    const { site, subscriptionId, stripe } = await subscribedSite();
    expect((await add(site, { name: 'Two' })).statusCode).toBe(200);
    expect((await add(site, { name: 'Three' })).statusCode).toBe(200);
    expect(callsFor(subscriptionId).map((c) => c.quantity)).toEqual([2, 3]);
    expect(stripe.quantity).toBe(3);
    // Two people adding at once still end on the right count.
    const [x, y] = await Promise.all([add(site, { name: 'Four' }), add(site, { name: 'Five' })]);
    expect([x.statusCode, y.statusCode]).toEqual([200, 200]);
    expect(stripe.quantity).toBe(5);
    expect(await list(site)).toHaveLength(5);
  });
});

describe('when Stripe fails', () => {
  it('refused before changing anything: no location, no audit entry, the plan as it was', async () => {
    const { site, orgId, subscriptionId, stripe } = await subscribedSite();
    billing.quantityFailures = ['before'];
    const res = await add(site);
    expect(res.statusCode).toBe(502);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('billing_unavailable');
    expect(await list(site)).toHaveLength(1);
    expect(await audit(orgId, 'location.added')).toEqual([]);
    expect(stripe.quantity).toBe(1);
    // It was set back to the count the rollback leaves (nothing to change here).
    expect(callsFor(subscriptionId).map((c) => c.quantity)).toEqual([2, 1]);
  });

  it('changed in Stripe, then the answer lost: the plan is set back, and no location is left', async () => {
    const { site, subscriptionId, stripe } = await subscribedSite();
    billing.quantityFailures = ['after'];
    expect((await add(site)).statusCode).toBe(502);
    expect(await list(site)).toHaveLength(1);
    expect(stripe.quantity).toBe(1);
    expect(callsFor(subscriptionId).map((c) => c.quantity)).toEqual([2, 1]);
    // Trying again (a new confirmation, a new key) works.
    expect((await add(site)).statusCode).toBe(200);
    expect(stripe.quantity).toBe(2);
    expect(await list(site)).toHaveLength(2);
  });

  it('an admin’s add that Stripe refuses sends the owner nothing', async () => {
    const { site } = await subscribedSite();
    const admin = await staffMemberOf(db, site, 'admin');
    billing.quantityFailures = ['before', 'before'];
    expect((await add({ cookie: admin })).statusCode).toBe(502);
    expect((await emailsTo(site.email)).map((e) => e.template)).not.toContain('location_added');
  });
});

describe('without a live subscription, Stripe is never called', () => {
  it('a site that never started a plan', async () => {
    const site = await signUpAndSignIn(app);
    const before = billing.quantityCalls.length;
    const res = await add(site);
    expect(res.statusCode).toBe(200);
    expect(LocationAdded.parse(res.json())).toMatchObject({ newTotalCents: null, plan: null });
    expect(LocationPreview.parse((await preview(site)).json())).toMatchObject({
      currentCount: 2,
      newCount: 3,
      billing: 'none',
      prorationCents: null,
    });
    expect(billing.quantityCalls.length).toBe(before);
    expect(billing.previewCalls.filter((c) => c.quantity === 3)).toEqual([]);
    // Checkout later counts every location.
    const checkout = await app.inject({
      method: 'POST',
      url: '/api/billing/checkout',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { plan: 'monthly' },
    });
    expect(checkout.statusCode).toBe(200);
    expect(billing.checkouts.at(-1)?.quantity).toBe(2);
  });

  it('a site whose plan has ended', async () => {
    const { site, subscriptionId } = await subscribedSite({ status: 'canceled' });
    expect((await add(site)).statusCode).toBe(200);
    expect(LocationPreview.parse((await preview(site)).json()).billing).toBe('none');
    expect(callsFor(subscriptionId)).toEqual([]);
    expect(billing.previewCalls.filter((c) => c.subscriptionId === subscriptionId)).toEqual([]);
  });

  it('billing switched off (BILLING_PROVIDER=none)', async () => {
    const site = await signUpAndSignIn(unbilledApp);
    const before = billing.quantityCalls.length + billing.previewCalls.length;
    expect((await add(site, {}, { server: unbilledApp })).statusCode).toBe(200);
    expect(LocationPreview.parse((await preview(site, unbilledApp)).json())).toMatchObject({
      currentCount: 2,
      billing: 'none',
    });
    expect(billing.quantityCalls.length + billing.previewCalls.length).toBe(before);
  });
});

describe('what adding costs, from Stripe’s preview', () => {
  it('monthly: the new total at the subscription’s own price, and Stripe’s proration', async () => {
    const { site, subscriptionId } = await subscribedSite();
    const body = LocationPreview.parse((await preview(site)).json());
    expect(body).toEqual({
      currentCount: 1,
      newCount: 2,
      billing: 'billed',
      plan: 'monthly',
      unitAmountCents: 4_900,
      newTotalCents: 9_800,
      prorationCents: billing.prorationPerLocationCents,
      trialEnd: null,
      endsOn: null,
      discount: null,
    });
    expect(billing.previewCalls.at(-1)).toEqual({ subscriptionId, quantity: 2 });
    // Reading it changes nothing.
    expect(callsFor(subscriptionId)).toEqual([]);
    expect(await list(site)).toHaveLength(1);
  });

  it('an earlier price stays: $39 a month is what the new total is worked out at', async () => {
    const { site } = await subscribedSite({ unitAmountCents: 3_900 });
    expect(LocationPreview.parse((await preview(site)).json())).toMatchObject({
      unitAmountCents: 3_900,
      newTotalCents: 7_800,
    });
  });

  it('yearly', async () => {
    const { site } = await subscribedSite({ plan: 'yearly', unitAmountCents: 49_000 });
    expect(LocationPreview.parse((await preview(site)).json())).toMatchObject({
      plan: 'yearly',
      newTotalCents: 98_000,
    });
  });

  it('trialing: nothing now, and the new total starts after the trial', async () => {
    const trialEnd = new Date(Date.now() + 9 * 86_400_000);
    const { site, stripe } = await subscribedSite({ status: 'trialing', trialEnd });
    expect(LocationPreview.parse((await preview(site)).json())).toMatchObject({
      billing: 'billed',
      prorationCents: 0,
      trialEnd: trialEnd.toISOString(),
    });
    expect((await add(site)).statusCode).toBe(200);
    expect(stripe).toMatchObject({ quantity: 2, trialEnd, status: 'trialing' });
  });

  it('set to end: the date it ends, and adding leaves that alone', async () => {
    const cancelAt = new Date(Date.now() + 12 * 86_400_000);
    const { site, stripe } = await subscribedSite({ cancelAt });
    expect(LocationPreview.parse((await preview(site)).json()).endsOn).toBe(cancelAt.toISOString());
    expect((await add(site)).statusCode).toBe(200);
    expect(stripe).toMatchObject({ quantity: 2, cancelAt });
    expect(billing.resumes).toEqual([]);
  });
});

describe('the stored quantity', () => {
  it('follows Stripe’s webhook, not the add', async () => {
    const { site, orgId, subscriptionId, stripe } = await subscribedSite();
    expect((await add(site)).statusCode).toBe(200);
    // Not written by hand: still Stripe's last word until its webhook comes.
    expect(await storedQuantity(orgId)).toBe(1);
    await webhook(orgId, subscriptionId, stripe);
    expect(await storedQuantity(orgId)).toBe(2);
  });
});

describe('the QR codes', () => {
  it('the site’s first QR code stays first, whatever the new location is called', async () => {
    const site = await signUpAndSignIn(app);
    expect((await add(site, { name: 'AAA First by name' })).statusCode).toBe(200);
    const points = EntryPointInfos.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/entry-points',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(points.filter((p) => p.kind === 'qr').map((p) => p.locationName)).toEqual([
      'Plant 1',
      'AAA First by name',
    ]);
    expect(points[0]?.url).toContain(site.entryToken);
  });
});
