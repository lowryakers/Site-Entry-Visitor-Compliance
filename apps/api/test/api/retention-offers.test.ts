// The reason step before cancelling (decision 0038): the owner's reason is
// saved, Stripe's cancel page is asked to offer the coupon that fits it (monthly
// plans only, once in any 12 months, never on top of a discount), and cancelling
// always works, with or without the offer.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { RedirectTo } from '@app/shared';
import { RETENTION_REASONS, type RetentionReason } from '@app/shared/retention';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RetentionCoupons } from '../../src/billing/retention.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

const FIFTY = 'coupon_fifty_test';
const FREE = 'coupon_free_month_test';
const BOTH: RetentionCoupons = { fifty: FIFTY, freeMonth: FREE };

let db: Database;
const servers: FastifyInstance[] = [];
let billing: FakeBilling;
let app: FastifyInstance;
const logLines: string[] = [];

async function server(coupons: RetentionCoupons | undefined, fake: FakeBilling | null) {
  const built = await buildServer({
    db,
    logLevel: 'warn',
    logStream: new Writable({
      write(chunk: Buffer, _enc, done) {
        logLines.push(chunk.toString());
        done();
      },
    }),
    allowDraftPacks: true,
    billing: fake,
    ...(coupons ? { retentionCoupons: coupons } : {}),
  });
  servers.push(built);
  return built;
}

beforeAll(async () => {
  db = runtimeDatabase();
  billing = new FakeBilling();
  app = await server(BOTH, billing);
});
afterAll(async () => {
  for (const s of servers) await s.close();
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
/** A site with a subscription in the given state. */
async function siteWith(
  on: FastifyInstance,
  sub: { status?: string; plan?: 'monthly' | 'yearly' } = {},
): Promise<{ site: SignedUp; orgId: string }> {
  const site = await signUpAndSignIn(on);
  const orgId = await orgOf(site);
  const end = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const res = await on.inject({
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
        status: sub.status ?? 'active',
        plan: sub.plan ?? 'monthly',
        quantity: 1,
        trialEnd: sub.status === 'trialing' ? end : null,
        currentPeriodEnd: end,
        cancelAtPeriodEnd: false,
      },
    }),
    headers: { 'content-type': 'application/json', 'stripe-signature': 'valid' },
  });
  expect(res.statusCode).toBe(200);
  return { site, orgId };
}

// The route is limited per address (10 a minute); each call here comes from its own.
const cancel = (
  on: FastifyInstance,
  cookie: string,
  payload: object,
  remoteAddress: string = nextIp(),
) =>
  on.inject({
    method: 'POST',
    url: '/api/billing/portal/cancel',
    headers: { cookie, ...fromOurSite },
    payload,
    remoteAddress,
  });

/** Cancels and answers the coupon Stripe's cancel page was asked to offer. */
async function offered(
  site: SignedUp,
  reason: RetentionReason,
  on: FastifyInstance = app,
  fake: FakeBilling = billing,
) {
  const res = await cancel(on, site.cookie, { reason });
  expect(res.statusCode, res.body).toBe(200);
  RedirectTo.parse(res.json());
  return fake.portalInputs.at(-1)?.flow?.retentionCoupon ?? null;
}

const events = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('retention_events')
      .select(['reason', 'note', 'plan', 'trialing', 'coupon'])
      .orderBy('created_at')
      .execute(),
  );

const EXPECTED: Record<RetentionReason, string | null> = {
  too_expensive: FIFTY,
  not_using: FREE,
  temporary: FREE,
  missing_feature: null,
  switching: null,
  other: null,
};

describe('the coupon', () => {
  it('reason maps to coupon', async () => {
    for (const reason of RETENTION_REASONS) {
      const { site, orgId } = await siteWith(app);
      expect(await offered(site, reason), reason).toBe(EXPECTED[reason]);
      expect(await events(orgId)).toEqual([
        { reason, note: null, plan: 'monthly', trialing: false, coupon: EXPECTED[reason] },
      ]);
      // Every request still opens Stripe's cancel page and comes back to Billing.
      expect(billing.portalInputs.at(-1)?.flow).toMatchObject({
        type: 'cancel',
        subscriptionId: `sub_${orgId.slice(0, 8)}`,
        returnUrl: expect.stringMatching(/\/app\/billing\?cancelled=1$/) as string,
      });
    }
  });

  it('yearly gets no coupon', async () => {
    for (const reason of RETENTION_REASONS) {
      const { site } = await siteWith(app, { plan: 'yearly' });
      expect(await offered(site, reason), reason).toBeNull();
      expect(billing.portalInputs.at(-1)?.flow).not.toHaveProperty('retentionCoupon');
    }
  });

  it('trialing monthly gets the offer', async () => {
    const { site, orgId } = await siteWith(app, { status: 'trialing' });
    expect(await offered(site, 'not_using')).toBe(FREE);
    expect((await events(orgId))[0]).toMatchObject({ trialing: true, coupon: FREE });
  });

  it('past_due gets none', async () => {
    const { site } = await siteWith(app, { status: 'past_due' });
    expect(await offered(site, 'too_expensive')).toBeNull();
  });

  it('an existing discount skips the coupon', async () => {
    try {
      billing.hasDiscount = true;
      const { site, orgId } = await siteWith(app);
      expect(await offered(site, 'too_expensive')).toBeNull();
      expect(billing.discountChecks.at(-1)).toBe(`sub_${orgId.slice(0, 8)}`);
      // A failed read counts as a discount: no coupon, and cancelling still works.
      billing.hasDiscount = 'throw';
      const other = await siteWith(app);
      expect(await offered(other.site, 'too_expensive')).toBeNull();
      expect((await events(other.orgId))[0]?.coupon).toBeNull();
    } finally {
      billing.hasDiscount = false;
    }
  });

  it('Stripe is not read when no coupon could be offered', async () => {
    const { site } = await siteWith(app, { plan: 'yearly' });
    const before = billing.discountChecks.length;
    await offered(site, 'too_expensive');
    expect(billing.discountChecks.length).toBe(before);
  });
});

describe('twelve-month guard', () => {
  const shownAgo = (orgId: string, months: number, coupon: string | null) =>
    withTenant(db, orgId, (tx) =>
      tx
        .insertInto('retention_events')
        .values({
          org_id: orgId,
          reason: 'too_expensive',
          plan: 'monthly',
          trialing: false,
          coupon,
          created_at: sql<Date>`now() - make_interval(months => ${months})`,
        })
        .execute(),
    );

  it('a coupon shown 11 months ago blocks the next one; 13 months ago does not', async () => {
    const recent = await siteWith(app);
    await shownAgo(recent.orgId, 11, FIFTY);
    expect(await offered(recent.site, 'not_using')).toBeNull();

    const old = await siteWith(app);
    await shownAgo(old.orgId, 13, FIFTY);
    expect(await offered(old.site, 'not_using')).toBe(FREE);
  });

  it('a row with no coupon never blocks, and another site’s row never blocks', async () => {
    const plain = await siteWith(app);
    await shownAgo(plain.orgId, 1, null);
    expect(await offered(plain.site, 'too_expensive')).toBe(FIFTY);

    const other = await siteWith(app);
    await shownAgo(other.orgId, 1, FIFTY);
    const mine = await siteWith(app);
    expect(await offered(mine.site, 'too_expensive')).toBe(FIFTY);
  });

  it('shown, not redeemed, counts: a second attempt gets no offer', async () => {
    const { site } = await siteWith(app);
    expect(await offered(site, 'too_expensive')).toBe(FIFTY);
    expect(await offered(site, 'too_expensive')).toBeNull();
  });
});

describe('missing env skips the coupon', () => {
  it('neither coupon set: no offer for any reason', async () => {
    const fake = new FakeBilling();
    const bare = await server(undefined, fake);
    for (const reason of RETENTION_REASONS) {
      const { site } = await siteWith(bare);
      expect(await offered(site, reason, bare, fake), reason).toBeNull();
    }
  });

  it('only one set: the other reason gets none', async () => {
    const fake = new FakeBilling();
    const half = await server({ fifty: FIFTY, freeMonth: null }, fake);
    expect(await offered((await siteWith(half)).site, 'too_expensive', half, fake)).toBe(FIFTY);
    expect(await offered((await siteWith(half)).site, 'not_using', half, fake)).toBeNull();
    expect(await offered((await siteWith(half)).site, 'temporary', half, fake)).toBeNull();
  });
});

// "Skip and cancel" (decision 0069): the reason is optional. With none, Stripe's
// cancel page opens with no offer and nothing is kept but the audit row; a
// reason picked afterwards still reaches its offer.
describe('skip and cancel', () => {
  const audit = (orgId: string) =>
    withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('audit_log')
        .select('data')
        .where('action', '=', 'billing.cancel_started')
        .orderBy('occurred_at')
        .execute(),
    );

  it('no reason: Stripe’s cancel page, no offer, no retention row, an audit row', async () => {
    for (const plan of ['monthly', 'yearly'] as const) {
      const { site, orgId } = await siteWith(app, { plan });
      const before = billing.discountChecks.length;
      const res = await cancel(app, site.cookie, {});
      expect(res.statusCode, res.body).toBe(200);
      RedirectTo.parse(res.json());
      expect(billing.portalInputs.at(-1)?.flow).toEqual({
        type: 'cancel',
        subscriptionId: `sub_${orgId.slice(0, 8)}`,
        returnUrl: expect.stringMatching(/\/app\/billing\?cancelled=1$/) as string,
      });
      // Stripe is not even asked about discounts: there is nothing to offer.
      expect(billing.discountChecks.length).toBe(before);
      expect(await events(orgId)).toEqual([]);
      expect(await audit(orgId)).toEqual([{ data: { reason: null, couponOffered: false } }]);
    }
  });

  it('a note with no reason is not kept and not emailed', async () => {
    const { site, orgId } = await siteWith(app);
    expect((await cancel(app, site.cookie, { note: 'private words' })).statusCode).toBe(200);
    expect(await events(orgId)).toEqual([]);
    const mail = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('outbound_emails')
        .select('id')
        .where('template', '=', 'cancel_feedback')
        .execute(),
    );
    expect(mail).toEqual([]);
  });

  it('skipping does not use up the offer: a reason picked next still reaches it', async () => {
    for (const reason of RETENTION_REASONS) {
      const { site, orgId } = await siteWith(app);
      expect((await cancel(app, site.cookie, {})).statusCode).toBe(200);
      expect(billing.portalInputs.at(-1)?.flow).not.toHaveProperty('retentionCoupon');
      expect(await offered(site, reason), reason).toBe(EXPECTED[reason]);
      expect(await events(orgId)).toEqual([
        { reason, note: null, plan: 'monthly', trialing: false, coupon: EXPECTED[reason] },
      ]);
    }
  });
});

describe('falls back without the offer', () => {
  it('a refused coupon: asks again without it, records none, logs no secret', async () => {
    const fake = new FakeBilling();
    fake.rejectCoupons = true;
    const strict = await server(BOTH, fake);
    const { site, orgId } = await siteWith(strict);
    const before = logLines.length;
    const res = await cancel(strict, site.cookie, { reason: 'too_expensive' });
    expect(res.statusCode).toBe(200);
    expect(RedirectTo.parse(res.json()).url).toBe('https://billing.example/portal');
    const [first, second] = fake.portalInputs.slice(-2);
    expect(first?.flow?.retentionCoupon).toBe(FIFTY);
    expect(second?.flow).not.toHaveProperty('retentionCoupon');
    expect((await events(orgId))[0]?.coupon).toBeNull();
    const logged = logLines.slice(before).join('');
    expect(logged).toContain('retention coupon refused; cancelling without it');
    expect(logged).toContain('too_expensive');
    expect(logged).not.toContain(`cus_${orgId.slice(0, 8)}`);
    expect(logged).not.toMatch(/sk_(test|live)_/);
  });
});

describe('access and input', () => {
  it('owner only', async () => {
    const { site } = await siteWith(app);
    for (const role of ['admin', 'staff'] as const) {
      const cookie = await staffMemberOf(db, site, role);
      expect((await cancel(app, cookie, { reason: 'other' })).statusCode, role).toBe(403);
    }
  });

  it('refuses a bad reason, a note over 1000 characters, and a plan already set to end', async () => {
    const { site, orgId } = await siteWith(app);
    expect((await cancel(app, site.cookie, { reason: 'bored' })).statusCode).toBe(400);
    // No reason is "Skip and cancel" (decision 0069), but no other field is accepted.
    expect((await cancel(app, site.cookie, { skip: true })).statusCode).toBe(400);
    expect(
      (await cancel(app, site.cookie, { reason: 'other', note: 'x'.repeat(1001) })).statusCode,
    ).toBe(400);
    await withTenant(db, orgId, (tx) =>
      tx.updateTable('subscriptions').set({ cancel_at_period_end: true }).execute(),
    );
    expect((await cancel(app, site.cookie, { reason: 'other' })).statusCode).toBe(400);
    expect(await events(orgId)).toEqual([]);
  });

  it('billing off: answers like the other billing routes', async () => {
    const off = await server(BOTH, null);
    const site = await signUpAndSignIn(off);
    const res = await cancel(off, site.cookie, { reason: 'too_expensive' });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('Billing is not switched on');
  });
});

describe('feedback email is queued', () => {
  const mail = (orgId: string) =>
    withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('outbound_emails')
        .select(['to_address', 'template', 'data'])
        .where('template', '=', 'cancel_feedback')
        .execute(),
    );

  it('a note with a missing-feature reason goes to the company inbox, once', async () => {
    const { site, orgId } = await siteWith(app);
    const res = await cancel(app, site.cookie, {
      reason: 'missing_feature',
      note: '  We need badge printing.  ',
    });
    expect(res.statusCode).toBe(200);
    const queued = await mail(orgId);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.to_address).toBe('hello@entrisa.com');
    const owner = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('users').select('email').where('role', '=', 'owner').executeTakeFirstOrThrow(),
    );
    expect(queued[0]?.data).toMatchObject({
      ownerEmail: owner.email,
      reason: 'missing_feature',
      text: 'We need badge printing.',
      plan: 'monthly',
    });
    expect((await events(orgId))[0]?.note).toBe('We need badge printing.');
  });

  it('an empty note queues none, and a coupon reason keeps no note and queues none', async () => {
    const empty = await siteWith(app);
    await cancel(app, empty.site.cookie, { reason: 'switching', note: '   ' });
    expect(await mail(empty.orgId)).toEqual([]);
    expect((await events(empty.orgId))[0]?.note).toBeNull();

    const priced = await siteWith(app);
    await cancel(app, priced.site.cookie, { reason: 'too_expensive', note: 'too dear' });
    expect(await mail(priced.orgId)).toEqual([]);
    expect((await events(priced.orgId))[0]?.note).toBeNull();
  });

  it('writes the audit row with the reason and whether a coupon was offered, no text', async () => {
    const { site, orgId } = await siteWith(app);
    await cancel(app, site.cookie, { reason: 'other', note: 'private words' });
    const row = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('audit_log')
        .select(['actor_type', 'data'])
        .where('action', '=', 'billing.cancel_started')
        .executeTakeFirstOrThrow(),
    );
    expect(row).toEqual({
      actor_type: 'user',
      data: { reason: 'other', couponOffered: false },
    });
  });
});

describe('at the same time, and too often', () => {
  it('concurrent cancels get one offer', async () => {
    const fake = new FakeBilling();
    fake.portalDelayMs = 100;
    const slow = await server(BOTH, fake);
    const { site, orgId } = await siteWith(slow);
    const answers = await Promise.all(
      (['too_expensive', 'not_using', 'too_expensive'] as const).map((reason) =>
        cancel(slow, site.cookie, { reason }),
      ),
    );
    expect(answers.map((a) => a.statusCode)).toEqual([200, 200, 200]);
    expect(fake.portalInputs.filter((p) => p.flow?.retentionCoupon)).toHaveLength(1);
    const rows = await events(orgId);
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.coupon !== null)).toHaveLength(1);
  });

  it('the 11th cancel from one address inside a minute gets 429', async () => {
    const { site } = await siteWith(app);
    const address = nextIp();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++)
      codes.push((await cancel(app, site.cookie, { reason: 'other' }, address)).statusCode);
    expect(codes.slice(0, 10).every((c) => c !== 429)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});
