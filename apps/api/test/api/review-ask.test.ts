// The owner's G2 review banner through the API (decision 0063): off by
// default, the owner only, after 21 days live and 25 completed check-ins, never
// trialing or with a billing problem, and the owner's answers kept per account.
// The settings are on in this file only; nothing else sets REVIEW_ASK_*.
import { EntryConfig, ReviewAskState, SignInResponse } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

const URL_ON = 'https://www.g2.com/products/entrisa/reviews';
const DAY = 86_400_000;

let db: Database;
/** Billing off, the banner on. */
let on: FastifyInstance;
/** Billing on (a stand-in for Stripe), the banner on. */
let billed: FastifyInstance;
/** The default: no settings. */
let off: FastifyInstance;
// The clock the banner's rules read, set just after each account is made and
// moved forward instead of back-dating rows.
let clock = new Date();
const later = (days: number) => {
  clock = new Date(clock.getTime() + days * DAY);
};

beforeAll(async () => {
  db = runtimeDatabase();
  const common = { db, logLevel: 'silent', allowDraftPacks: true, now: () => clock } as const;
  on = await buildServer({ ...common, reviewAsk: { url: URL_ON } });
  billed = await buildServer({ ...common, reviewAsk: { url: URL_ON }, billing: new FakeBilling() });
  off = await buildServer({ ...common });
});
afterAll(async () => {
  await Promise.all([on.close(), billed.close(), off.close()]);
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

const ask = (app: FastifyInstance, cookie: string) =>
  app.inject({ method: 'GET', url: '/api/review-ask', headers: { cookie } });
const shown = async (app: FastifyInstance, cookie: string) => {
  const res = await ask(app, cookie);
  expect(res.statusCode).toBe(200);
  return ReviewAskState.parse(res.json());
};
const answer = (app: FastifyInstance, cookie: string, action: 'dismissed' | 'clicked') =>
  app.inject({
    method: 'POST',
    url: '/api/review-ask',
    headers: { ...fromOurSite, cookie },
    payload: { action },
    remoteAddress: nextIp(),
  });

/** Visitors signing in through the site's QR link, as a phone does. */
async function checkIns(app: FastifyInstance, site: SignedUp, n: number) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${site.entryToken}`,
    remoteAddress: nextIp(),
  });
  const guest = typeByKey(EntryConfig.parse(res.json()), 'guest');
  for (let i = 0; i < n; i += 1) {
    const r = await app.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/visits`,
      headers: fromOurSite,
      payload: validSignIn(guest, 'en'),
      remoteAddress: nextIp(),
    });
    expect(SignInResponse.parse(r.json()).outcome).toBe('signed_in');
  }
  return guest;
}

/** A visitor stopped by a screening answer: recorded, but not a check-in. */
async function refusedAtScreening(app: FastifyInstance, site: SignedUp) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${site.entryToken}`,
    remoteAddress: nextIp(),
  });
  const request = validSignIn(typeByKey(EntryConfig.parse(res.json()), 'guest'), 'en');
  request.answers.illness = 'yes';
  const r = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    payload: request,
    remoteAddress: nextIp(),
  });
  expect(SignInResponse.parse(r.json()).outcome).toBe('blocked');
}

/** A billing-off site that qualifies: 25 check-ins, 21 days on. */
async function qualifyingSite(app = on) {
  const site = await signUpAndSignIn(app);
  clock = new Date();
  await checkIns(app, site, 25);
  later(21);
  return site;
}

const auditOf = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['action', 'actor_type', 'data'])
      .where('action', 'like', 'review_ask.%')
      .orderBy('id')
      .execute(),
  );

describe('off by default', () => {
  it('never shows, and recording an answer is a 404', async () => {
    const site = await qualifyingSite(off);
    expect(await shown(off, site.cookie)).toEqual({ show: false });
    expect((await answer(off, site.cookie, 'dismissed')).statusCode).toBe(404);
    expect(await auditOf(await orgOf(site))).toEqual([]);
  });
});

describe('who and when (billing off)', () => {
  it('a new owner never sees it (the ten-minute setup is unchanged)', async () => {
    const site = await signUpAndSignIn(on);
    clock = new Date();
    expect(await shown(on, site.cookie)).toEqual({ show: false });
  });

  it('25 check-ins on day one: not yet; 21 days later: shown, with the URL and nothing else', async () => {
    const site = await signUpAndSignIn(on);
    clock = new Date();
    await checkIns(on, site, 25);
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    later(20);
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    later(1);
    expect((await ask(on, site.cookie)).json()).toEqual({ show: true, url: URL_ON });
  });

  it('counts completed check-ins only: a screening refusal is not one', async () => {
    const site = await signUpAndSignIn(on);
    clock = new Date();
    await checkIns(on, site, 24);
    await refusedAtScreening(on, site);
    later(30);
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    await checkIns(on, site, 1);
    expect(await shown(on, site.cookie)).toEqual({ show: true, url: URL_ON });
  });

  it.each(['admin', 'staff'] as const)(
    'never to a %s, who may not answer it either',
    async (role) => {
      const site = await qualifyingSite();
      const cookie = await staffMemberOf(db, site, role);
      expect((await ask(on, cookie)).statusCode).toBe(403);
      expect((await answer(on, cookie, 'clicked')).statusCode).toBe(403);
      expect(await shown(on, site.cookie)).toEqual({ show: true, url: URL_ON });
    },
  );

  it('refuses an answer from another site, or with no session', async () => {
    const site = await qualifyingSite();
    const foreign = await on.inject({
      method: 'POST',
      url: '/api/review-ask',
      headers: { origin: 'https://evil.example', cookie: site.cookie },
      payload: { action: 'clicked' },
    });
    expect(foreign.statusCode).toBe(403);
    expect((await ask(on, '')).statusCode).toBe(401);
    expect(await shown(on, site.cookie)).toEqual({ show: true, url: URL_ON });
  });
});

describe('the owner’s answers, kept per account', () => {
  it('"Not now" hides it for 60 days; a second "Not now" ends it', async () => {
    const site = await qualifyingSite();
    const orgId = await orgOf(site);
    expect((await answer(on, site.cookie, 'dismissed')).json()).toEqual({ recorded: true });
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    // A repeat (a double tap, a second tab) changes nothing.
    expect((await answer(on, site.cookie, 'dismissed')).json()).toEqual({ recorded: false });
    later(59);
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    later(1);
    expect(await shown(on, site.cookie)).toEqual({ show: true, url: URL_ON });
    expect((await answer(on, site.cookie, 'dismissed')).json()).toEqual({ recorded: true });
    later(61);
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    later(3650);
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    expect(await auditOf(orgId)).toEqual([
      { action: 'review_ask.dismissed', actor_type: 'user', data: { dismissals: 1 } },
      { action: 'review_ask.dismissed', actor_type: 'user', data: { dismissals: 2 } },
    ]);
  });

  it('"Leave a review": never again', async () => {
    const site = await qualifyingSite();
    const orgId = await orgOf(site);
    expect((await answer(on, site.cookie, 'clicked')).json()).toEqual({ recorded: true });
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    later(3650);
    expect(await shown(on, site.cookie)).toEqual({ show: false });
    expect((await answer(on, site.cookie, 'dismissed')).json()).toEqual({ recorded: false });
    expect(await auditOf(orgId)).toEqual([
      { action: 'review_ask.clicked', actor_type: 'user', data: {} },
    ]);
  });

  it('two answers at once count once', async () => {
    const site = await qualifyingSite();
    const both = await Promise.all([
      answer(on, site.cookie, 'dismissed'),
      answer(on, site.cookie, 'dismissed'),
    ]);
    expect(both.map((r) => r.json<{ recorded: boolean }>().recorded).sort()).toEqual([false, true]);
    const row = await withTenant(db, await orgOf(site), (tx) =>
      tx.selectFrom('review_asks').select('dismissals').executeTakeFirstOrThrow(),
    );
    expect(row.dismissals).toBe(1);
  });

  it('is one account’s: another site’s owner still sees their own', async () => {
    const a = await qualifyingSite();
    await answer(on, a.cookie, 'clicked');
    const b = await signUpAndSignIn(on);
    clock = new Date();
    await checkIns(on, b, 25);
    later(21);
    expect(await shown(on, a.cookie)).toEqual({ show: false });
    expect(await shown(on, b.cookie)).toEqual({ show: true, url: URL_ON });
  });
});

describe('billing on', () => {
  /** The subscription as Stripe's webhook leaves it, started at the current clock. */
  async function subscribe(site: SignedUp, status: string) {
    const orgId = await orgOf(site);
    await withTenant(db, orgId, async (tx) => {
      await tx
        .insertInto('billing_events')
        .values({
          org_id: orgId,
          stripe_event_id: `evt_${orgId}_${status}_${clock.getTime()}`,
          type: 'customer.subscription.created',
          received_at: clock,
        })
        .execute();
      await tx
        .insertInto('subscriptions')
        .values({
          org_id: orgId,
          stripe_customer_id: `cus_${orgId}`,
          stripe_subscription_id: `sub_${orgId}`,
          status,
          last_event_at: clock,
        })
        .onConflict((oc) => oc.column('org_id').doUpdateSet({ status }))
        .execute();
    });
  }

  async function busySite() {
    const site = await signUpAndSignIn(billed);
    clock = new Date();
    // Visitors sign in only through a live QR code: subscribe first.
    await subscribe(site, 'trialing');
    await checkIns(billed, site, 25);
    return site;
  }

  it('never during the trial, however long and busy', async () => {
    const site = await busySite();
    later(400);
    expect(await shown(billed, site.cookie)).toEqual({ show: false });
  });

  it('paying and 21 days since the subscription began: shown', async () => {
    const site = await busySite();
    later(14);
    await subscribe(site, 'active');
    later(6);
    expect(await shown(billed, site.cookie)).toEqual({ show: false });
    later(1);
    expect(await shown(billed, site.cookie)).toEqual({ show: true, url: URL_ON });
  });

  it.each(['past_due', 'unpaid'])('never with an open billing problem: %s', async (status) => {
    const site = await busySite();
    await subscribe(site, 'active');
    later(30);
    expect(await shown(billed, site.cookie)).toEqual({ show: true, url: URL_ON });
    await subscribe(site, status);
    expect(await shown(billed, site.cookie)).toEqual({ show: false });
    expect((await answer(billed, site.cookie, 'clicked')).json()).toEqual({ recorded: false });
  });

  it('never without a subscription, even an old and busy site', async () => {
    const site = await signUpAndSignIn(billed);
    clock = new Date();
    later(400);
    expect(await shown(billed, site.cookie)).toEqual({ show: false });
  });
});
