// The owner's testimonial prompt through the API (decision 0103): the G2
// banner's owners exactly, on whether or not the G2 banner is, one email to the
// company's inbox per send, and the owner's answers kept per account. The demo
// has no owner to sign in (decision 0049); its rule is in the unit tests.
import { EntryConfig, SignInResponse, TestimonialAskState } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { answerTestimonialAsk } from '../../src/domain/testimonial-ask.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

const G2_URL = 'https://www.g2.com/products/entrisa/reviews';
const DAY = 86_400_000;

let db: Database;
/** Billing off, the G2 banner off (the production default). */
let app: FastifyInstance;
/** Billing off, the G2 banner on. */
let withG2: FastifyInstance;
/** Billing on (a stand-in for Stripe), the G2 banner off. */
let billed: FastifyInstance;
let queued = 0;
let clock = new Date();
const later = (days: number) => {
  clock = new Date(clock.getTime() + days * DAY);
};

beforeAll(async () => {
  db = runtimeDatabase();
  const common = {
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    now: () => clock,
    onEmailQueued: () => {
      queued += 1;
    },
  } as const;
  app = await buildServer({ ...common });
  withG2 = await buildServer({ ...common, reviewAsk: { url: G2_URL } });
  billed = await buildServer({ ...common, billing: new FakeBilling() });
});
afterAll(async () => {
  await Promise.all([app.close(), withG2.close(), billed.close()]);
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

const ask = (server: FastifyInstance, cookie: string) =>
  server.inject({ method: 'GET', url: '/api/testimonial-ask', headers: { cookie } });
const shown = async (server: FastifyInstance, cookie: string) => {
  const res = await ask(server, cookie);
  expect(res.statusCode).toBe(200);
  return TestimonialAskState.parse(res.json()).show;
};
const answer = (server: FastifyInstance, cookie: string, payload: Record<string, unknown>) =>
  server.inject({
    method: 'POST',
    url: '/api/testimonial-ask',
    headers: { ...fromOurSite, cookie },
    payload,
    remoteAddress: nextIp(),
  });
const recorded = async (
  server: FastifyInstance,
  cookie: string,
  payload: Record<string, unknown>,
) => {
  const res = await answer(server, cookie, payload);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{ recorded: boolean }>().recorded;
};
const NOT_NOW = { action: 'dismissed' };
const GOOD = {
  action: 'sent',
  rating: 'good',
  quote: 'Sign-in takes a minute now.',
  name: 'Sam Owner',
  title: 'Plant manager',
  company: 'Mesa Foods',
  okToPublish: false,
};

async function checkIns(server: FastifyInstance, site: SignedUp, n: number) {
  const res = await server.inject({
    method: 'GET',
    url: `/api/entry/${site.entryToken}`,
    remoteAddress: nextIp(),
  });
  const guest = typeByKey(EntryConfig.parse(res.json()), 'guest');
  for (let i = 0; i < n; i += 1) {
    const r = await server.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/visits`,
      headers: fromOurSite,
      payload: validSignIn(guest, 'en'),
      remoteAddress: nextIp(),
    });
    expect(SignInResponse.parse(r.json()).outcome).toBe('signed_in');
  }
}

/** A billing-off site that qualifies: 25 check-ins, 21 days on. */
async function qualifyingSite(server = app) {
  const site = await signUpAndSignIn(server);
  clock = new Date();
  await checkIns(server, site, 25);
  later(21);
  return site;
}

const emailsOf = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('outbound_emails')
      .select(['to_address', 'language', 'data'])
      .where('template', '=', 'testimonial')
      .execute(),
  );
const auditOf = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['action', 'data'])
      .where('action', 'like', 'testimonial_ask.%')
      .orderBy('id')
      .execute(),
  );

describe('who and when, with the G2 banner off', () => {
  it('a new owner never sees it', async () => {
    const site = await signUpAndSignIn(app);
    clock = new Date();
    expect(await shown(app, site.cookie)).toBe(false);
  });

  it('not before 21 days, nor before 25 check-ins; then shown, pre-filled', async () => {
    const site = await signUpAndSignIn(app);
    clock = new Date();
    await checkIns(app, site, 24);
    later(20);
    expect(await shown(app, site.cookie)).toBe(false);
    later(1);
    expect(await shown(app, site.cookie)).toBe(false);
    await checkIns(app, site, 1);
    const res = (await ask(app, site.cookie)).json<Record<string, unknown>>();
    expect(res.show).toBe(true);
    expect(typeof res.name).toBe('string');
    expect(typeof res.company).toBe('string');
    // Nothing else: no link of any kind.
    expect(Object.keys(res).sort()).toEqual(['company', 'name', 'show']);
  });

  it.each(['admin', 'staff'] as const)(
    'never to a %s, who may not answer it either',
    async (role) => {
      const site = await qualifyingSite();
      const cookie = await staffMemberOf(db, site, role);
      expect((await ask(app, cookie)).statusCode).toBe(403);
      expect((await answer(app, cookie, GOOD)).statusCode).toBe(403);
      expect(await shown(app, site.cookie)).toBe(true);
    },
  );

  it('refuses an answer from another site, or with no session', async () => {
    const site = await qualifyingSite();
    const foreign = await app.inject({
      method: 'POST',
      url: '/api/testimonial-ask',
      headers: { origin: 'https://evil.example', cookie: site.cookie },
      payload: GOOD,
    });
    expect(foreign.statusCode).toBe(403);
    expect((await ask(app, '')).statusCode).toBe(401);
    expect(await emailsOf(await orgOf(site))).toEqual([]);
    expect(await shown(app, site.cookie)).toBe(true);
  });

  it('refuses publishing fields with a rating that is not positive', async () => {
    const site = await qualifyingSite();
    const res = await answer(app, site.cookie, {
      action: 'sent',
      rating: 'poor',
      okToPublish: true,
    });
    expect(res.statusCode).toBe(400);
    expect(await shown(app, site.cookie)).toBe(true);
  });
});

describe('billing on', () => {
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

  it.each(['trialing', 'past_due', 'unpaid'])('never while %s', async (status) => {
    const site = await signUpAndSignIn(billed);
    clock = new Date();
    await subscribe(site, 'trialing');
    await checkIns(billed, site, 25);
    later(60);
    await subscribe(site, 'active');
    expect(await shown(billed, site.cookie)).toBe(true);
    await subscribe(site, status);
    expect(await shown(billed, site.cookie)).toBe(false);
    expect(await recorded(billed, site.cookie, GOOD)).toBe(false);
    expect(await emailsOf(await orgOf(site))).toEqual([]);
  });
});

describe('dismiss and cooldown', () => {
  it('"Not now" hides it 60 days; a second one ends it; a repeat counts once', async () => {
    const site = await qualifyingSite();
    const orgId = await orgOf(site);
    expect(await recorded(app, site.cookie, NOT_NOW)).toBe(true);
    expect(await shown(app, site.cookie)).toBe(false);
    // A double tap, or a second tab.
    expect(await recorded(app, site.cookie, NOT_NOW)).toBe(false);
    later(59);
    expect(await shown(app, site.cookie)).toBe(false);
    later(1);
    expect(await shown(app, site.cookie)).toBe(true);
    expect(await recorded(app, site.cookie, NOT_NOW)).toBe(true);
    later(61);
    expect(await shown(app, site.cookie)).toBe(false);
    later(3650);
    expect(await shown(app, site.cookie)).toBe(false);
    expect(await recorded(app, site.cookie, GOOD)).toBe(false);
    expect(await auditOf(orgId)).toEqual([
      { action: 'testimonial_ask.dismissed', data: { dismissals: 1 } },
      { action: 'testimonial_ask.dismissed', data: { dismissals: 2 } },
    ]);
    expect(await emailsOf(orgId)).toEqual([]);
  });

  it('two sends at once: one counts, one email', async () => {
    const site = await qualifyingSite();
    const both = await Promise.all([
      answer(app, site.cookie, GOOD),
      answer(app, site.cookie, GOOD),
    ]);
    expect(both.map((r) => r.json<{ recorded: boolean }>().recorded).sort()).toEqual([false, true]);
    expect(await emailsOf(await orgOf(site))).toHaveLength(1);
  });

  it('a second answer waits for the first, then counts for nothing', async () => {
    // Two transactions held open by hand, so the order is certain. The row
    // exists already (a "Not now" 60 days ago), so its first-ever insert is not what keeps them apart.
    const site = await qualifyingSite();
    const orgId = await orgOf(site);
    expect(await recorded(app, site.cookie, NOT_NOW)).toBe(true);
    later(60);
    const owner = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('users').select('id').where('role', '=', 'owner').executeTakeFirstOrThrow(),
    );
    const input = {
      now: clock,
      orgId,
      userId: owner.id,
      role: 'owner' as const,
      billingEnabled: false,
      answer: { action: 'sent' as const, rating: 'good' as const, okToPublish: false },
    };
    let second: Promise<{ recorded: boolean }> | undefined;
    await withTenant(db, orgId, async (tx) => {
      expect((await answerTestimonialAsk(tx, null, input)).recorded).toBe(true);
      second = withTenant(db, orgId, (other) => answerTestimonialAsk(other, null, input));
      const first = await Promise.race([
        second.then(() => 'finished'),
        new Promise((resolve) => {
          setTimeout(() => {
            resolve('waiting');
          }, 300);
        }),
      ]);
      expect(first).toBe('waiting');
    });
    expect((await second)?.recorded).toBe(false);
    expect(await emailsOf(orgId)).toHaveLength(1);
  });
});

describe('a send', () => {
  it('positive, box unticked: one email to hello@, marked not OK to publish; then never again', async () => {
    const site = await qualifyingSite();
    const orgId = await orgOf(site);
    const before = queued;
    expect(await recorded(app, site.cookie, GOOD)).toBe(true);
    expect(queued).toBe(before + 1);
    const [mail, ...more] = await emailsOf(orgId);
    expect(more).toEqual([]);
    expect(mail?.to_address).toBe(COMPANY.email);
    expect(mail?.to_address).toBe('hello@entrisa.com');
    expect(mail?.data).toMatchObject({ rating: 'good', okToPublish: false, quote: GOOD.quote });
    const text = renderEmail('testimonial', mail?.data, 'en').text;
    for (const part of [GOOD.quote, 'Sam Owner', 'Plant manager', 'Mesa Foods', site.email])
      expect(text).toContain(part);
    expect(text).toContain('NOT OK to publish');
    expect(await auditOf(orgId)).toEqual([{ action: 'testimonial_ask.sent', data: {} }]);
    // Ended for good.
    later(3650);
    expect(await shown(app, site.cookie)).toBe(false);
    expect(await recorded(app, site.cookie, GOOD)).toBe(false);
  });

  it('positive, box ticked: the email says OK to publish', async () => {
    const site = await qualifyingSite();
    expect(await recorded(app, site.cookie, { ...GOOD, okToPublish: true })).toBe(true);
    const [mail] = await emailsOf(await orgOf(site));
    expect(mail?.data).toMatchObject({ okToPublish: true });
    expect(renderEmail('testimonial', mail?.data, 'en').text).toContain(
      'OK to publish on entrisa.com: YES',
    );
  });

  it('not positive: private feedback to hello@, with nothing about publishing', async () => {
    const site = await qualifyingSite();
    const feedback = 'The poster could be bigger.';
    expect(await recorded(app, site.cookie, { action: 'sent', rating: 'okay', feedback })).toBe(
      true,
    );
    const [mail] = await emailsOf(await orgOf(site));
    expect(mail?.to_address).toBe(COMPANY.email);
    expect(mail?.data).not.toHaveProperty('okToPublish');
    const text = renderEmail('testimonial', mail?.data, 'en').text;
    expect(text).toContain(feedback);
    expect(text).toContain('Private feedback: not for publishing.');
    expect(await shown(app, site.cookie)).toBe(false);
  });

  it('stores nothing of the answer outside the email: no rating, quote or feedback', async () => {
    const site = await qualifyingSite();
    const orgId = await orgOf(site);
    await recorded(app, site.cookie, GOOD);
    const row = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('review_asks').selectAll().executeTakeFirstOrThrow(),
    );
    expect(JSON.stringify(row)).not.toContain(GOOD.quote);
    expect(JSON.stringify(await auditOf(orgId))).not.toMatch(/good|Sign-in takes/);
  });
});

describe('with the G2 banner on', () => {
  it('never both at once: the G2 banner first, this 30 days after its answer', async () => {
    const site = await qualifyingSite(withG2);
    const g2 = () =>
      withG2.inject({ method: 'GET', url: '/api/review-ask', headers: { cookie: site.cookie } });
    expect((await g2()).json()).toEqual({ show: true, url: G2_URL });
    expect(await shown(withG2, site.cookie)).toBe(false);
    expect(await recorded(withG2, site.cookie, NOT_NOW)).toBe(false);
    const dismissG2 = await withG2.inject({
      method: 'POST',
      url: '/api/review-ask',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { action: 'dismissed' },
      remoteAddress: nextIp(),
    });
    expect(dismissG2.json()).toEqual({ recorded: true });
    later(29);
    expect(await shown(withG2, site.cookie)).toBe(false);
    later(1);
    expect(await shown(withG2, site.cookie)).toBe(true);
    expect((await g2()).json()).toEqual({ show: false });
  });

  it('the G2 link is never limited to positive ratings: every rating leaves the G2 banner as it was', async () => {
    // Each owner answers the testimonial prompt (with the G2 banner off), then
    // the G2 banner is switched on: it shows to every one of them alike.
    const states: unknown[] = [];
    for (const payload of [
      GOOD,
      { action: 'sent', rating: 'okay' },
      { action: 'sent', rating: 'poor', feedback: 'Slow' },
      NOT_NOW,
    ]) {
      const site = await qualifyingSite(app);
      expect(await recorded(app, site.cookie, payload)).toBe(true);
      const g2 = await withG2.inject({
        method: 'GET',
        url: '/api/review-ask',
        headers: { cookie: site.cookie },
      });
      states.push(g2.json());
    }
    expect(states).toEqual(Array(4).fill({ show: true, url: G2_URL }));
  });
});

describe('one prompt at a time: the G2 banner, then this, then "Tell another plant manager"', () => {
  /** Which of the three On site prompts the owner is shown now. */
  async function prompts(server: FastifyInstance, cookie: string) {
    const get = async (url: string) =>
      (await server.inject({ method: 'GET', url, headers: { cookie } })).json<{ show: boolean }>()
        .show;
    const all = {
      g2: await get('/api/review-ask'),
      testimonial: await get('/api/testimonial-ask'),
      share: await get('/api/staff/share-prompt'),
    };
    return Object.entries(all)
      .filter(([, shown]) => shown)
      .map(([name]) => name);
  }

  it('with the G2 banner on', async () => {
    const site = await qualifyingSite(withG2);
    expect(await prompts(withG2, site.cookie)).toEqual(['g2']);
    await withG2.inject({
      method: 'POST',
      url: '/api/review-ask',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { action: 'clicked' },
      remoteAddress: nextIp(),
    });
    // The testimonial prompt waits 30 days after the G2 answer; the card does not.
    expect(await prompts(withG2, site.cookie)).toEqual(['share']);
    later(30);
    expect(await prompts(withG2, site.cookie)).toEqual(['testimonial']);
    expect(await recorded(withG2, site.cookie, GOOD)).toBe(true);
    expect(await prompts(withG2, site.cookie)).toEqual(['share']);
  });

  it('with the G2 banner off', async () => {
    const site = await qualifyingSite();
    expect(await prompts(app, site.cookie)).toEqual(['testimonial']);
    expect(await recorded(app, site.cookie, NOT_NOW)).toBe(true);
    expect(await prompts(app, site.cookie)).toEqual(['share']);
    // An admin is never asked for a testimonial, so the card is theirs meanwhile.
    later(60);
    expect(await prompts(app, site.cookie)).toEqual(['testimonial']);
    const admin = await staffMemberOf(db, site, 'admin');
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/share-prompt',
          headers: { cookie: admin },
        })
      ).json(),
    ).toMatchObject({ show: true });
  });
});
