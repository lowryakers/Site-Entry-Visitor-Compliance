// Give a month, get a month (decision 0097), against the billing double: the
// code and link, who may see them, attribution at sign-up, every self-referral
// check, the first paid invoice, the amounts, the yearly cap, Stripe failures
// and retries, and the 60-day refund taking unused credit back. Stripe itself
// is never called here.
//
// Its own database: the retry job claims due referrals across every site.
import { randomUUID } from 'node:crypto';
import { LEGAL_VERSIONS } from '@app/shared/legal';
import { ReferralSection } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { retryReferrals, type ReferralDeps } from '../../src/billing/referrals.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { adminClient, createOrg, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { referralCodeFor } from '../support/factories.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox, emailsTo, latestLinkToken } from '../support/outbox.ts';

isolatedDatabase('referrals');

const DAY = 86_400_000;
let db: Database;
let admin: pg.Client;
let app: FastifyInstance;
let billing: FakeBilling;
let clock = new Date();
const quiet = { warn: () => undefined, error: () => undefined };
const deps = (): ReferralDeps => ({
  provider: billing,
  publicUrl: 'https://app.example.com',
  emailQueued: () => undefined,
  log: quiet,
  now: () => clock,
});

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  billing = new FakeBilling();
  app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    billing,
    now: () => clock,
  });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await admin.end();
  await closeOutbox();
});
beforeEach(() => {
  clock = new Date();
  billing.failBalanceCalls = 0;
});

interface Site extends SignedUp {
  orgId: string;
  subId: string;
  customerId: string;
}

const uid = () => randomUUID().replaceAll('-', '').slice(0, 14);

/** Signs up through the API, optionally with ?ref=, and signs the owner in. */
async function signUp(options: { ref?: string; email?: string; language?: 'en' | 'es' } = {}) {
  // Each site its own company domain: a shared one is a self-referral sign.
  const email = options.email ?? `owner@site-${uid()}.example.com`;
  const res = await app.inject({
    method: 'POST',
    url: '/api/signup',
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      organizationName: `Plant ${uid().slice(0, 5)}`,
      locationName: 'Plant 1',
      timezone: 'America/Denver',
      packId: 'starter',
      setup: 'full',
      name: 'Sam Lee',
      email,
      language: options.language ?? 'en',
      acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
      ...(options.ref !== undefined ? { ref: options.ref } : {}),
    },
  });
  expect(res.statusCode, res.body).toBe(200);
  const consumed = await app.inject({
    method: 'POST',
    url: '/api/auth/consume',
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { token: await latestLinkToken(email) },
  });
  const cookie = ([consumed.headers['set-cookie']].flat()[0] ?? '').split(';')[0] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(cookie.split('=')[1] ?? '')})`.execute(db);
  const orgId = rows[0]?.org_id ?? '';
  return {
    email,
    cookie,
    entryToken: '',
    orgId,
    subId: `sub_${uid()}`,
    customerId: `cus_${uid()}`,
  };
}

let seconds = 0;
const post = (payload: object) =>
  app.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    payload: JSON.stringify(payload),
    headers: { 'content-type': 'application/json', 'stripe-signature': 'valid' },
  });

/** Stripe's subscription webhook for a site. */
async function subscription(
  site: Site,
  status: string,
  plan: { plan?: 'monthly' | 'yearly'; cents?: number; quantity?: number } = {},
) {
  const res = await post({
    id: `evt_${uid()}`,
    type: 'customer.subscription.updated',
    created: new Date(Date.now() + ++seconds * 1000).toISOString(),
    subscription: {
      orgId: site.orgId,
      customerId: site.customerId,
      subscriptionId: site.subId,
      status,
      plan: plan.plan ?? 'monthly',
      unitAmountCents: plan.cents ?? 4900,
      quantity: plan.quantity ?? 1,
      trialEnd: null,
      currentPeriodEnd: new Date(Date.now() + 30 * DAY).toISOString(),
      cancelAtPeriodEnd: false,
      cancelAt: null,
    },
  });
  expect(res.statusCode).toBe(200);
}

/** Stripe's invoice.paid for a site's subscription; the same id replays the same event. */
async function invoicePaid(site: Site, amountPaidCents: number, eventId = `evt_${uid()}`) {
  const invoiceId = `in_${uid()}`;
  const res = await post({
    id: eventId,
    type: 'invoice.paid',
    created: new Date().toISOString(),
    subscription: null,
    invoice: {
      orgId: site.orgId,
      invoiceId,
      subscriptionId: site.subId,
      customerId: site.customerId,
      amountPaidCents,
    },
  });
  expect(res.statusCode).toBe(200);
  return { eventId, invoiceId };
}

const section = async (cookie: string) => {
  const res = await app.inject({ method: 'GET', url: '/api/staff/referrals', headers: { cookie } });
  return res;
};

/** A referrer that has paid its first invoice, with its link. */
async function referrer(options: { email?: string } = {}): Promise<Site & { code: string }> {
  const site = await signUp(options);
  await subscription(site, 'active');
  const res = await section(site.cookie);
  return { ...site, code: ReferralSection.parse(res.json()).code };
}

const referral = (orgId: string) =>
  withTenant(db, orgId, (tx) => tx.selectFrom('referrals').selectAll().executeTakeFirst());
const credits = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('referral_credits')
      .select([
        'side',
        'kind',
        'amount_cents',
        'currency',
        'stripe_balance_transaction_id',
        'error_code',
      ])
      .orderBy('created_at')
      .execute(),
  );
const actions = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['action', 'actor_type', 'data'])
      .where('action', 'like', 'referral.%')
      .orderBy('id')
      .execute(),
  );
const line = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx.selectFrom('referred_sites').select(['status', 'rewarded_at']).execute(),
  );
const addUser = (orgId: string, email: string, role: 'admin' | 'staff' = 'admin') =>
  withTenant(db, orgId, (tx) =>
    tx.insertInto('users').values({ org_id: orgId, email, name: 'Pat', role }).execute(),
  );

/** A referred site through the referrer's link, in its trial. */
async function referred(
  r: { code: string },
  options: { email?: string; language?: 'en' | 'es' } = {},
) {
  const site = await signUp({ ...options, ref: r.code });
  await subscription(site, 'trialing');
  return site;
}

describe('the code and the link', () => {
  it('is made once per site, 8 characters without look-alikes, unique', async () => {
    const a = await signUp();
    const b = await signUp();
    const first = ReferralSection.parse((await section(a.cookie)).json());
    const again = ReferralSection.parse((await section(a.cookie)).json());
    const other = ReferralSection.parse((await section(b.cookie)).json());
    expect(first.code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(again.code).toBe(first.code);
    expect(other.code).not.toBe(first.code);
    expect(first.link).toBe(`http://localhost:5173/signup?ref=${first.code}`);
    expect(first).toMatchObject({ referred: 0, paying: 0, monthsThisYear: 0, cap: 12, sites: [] });
    expect(
      (await actions(a.orgId)).filter((x) => x.action === 'referral.code_created'),
    ).toHaveLength(1);
    // The database keeps codes unique across every site.
    const code = await sqlstateOf(() =>
      withTenant(db, b.orgId, (tx) =>
        tx.updateTable('referral_codes').set({ code: first.code }).execute(),
      ),
    );
    expect(code).toBe('23505');
  });

  it('owners and admins read the section; staff get 403', async () => {
    const site = await signUp();
    const adminCookie = await staffMemberOf(db, site, 'admin');
    const staffCookie = await staffMemberOf(db, site, 'staff');
    expect((await section(site.cookie)).statusCode).toBe(200);
    expect((await section(adminCookie)).statusCode).toBe(200);
    expect((await section(staffCookie)).statusCode).toBe(403);
  });

  it('the sign-up check says yes for a site’s code and no for anything else, nothing more', async () => {
    const r = await referrer();
    const check = async (code: string) =>
      (
        await app.inject({
          method: 'GET',
          url: `/api/referrals/check?code=${encodeURIComponent(code)}`,
          remoteAddress: nextIp(),
        })
      ).json<unknown>();
    expect(await check(r.code)).toEqual({ valid: true });
    expect(await check(r.code.toLowerCase())).toEqual({ valid: true });
    expect(await check('ABCDEFGH')).toEqual({ valid: false });
    expect(await check('0OIL1xyz')).toEqual({ valid: false });
    expect(await check("'; DROP")).toEqual({ valid: false });
  });

  it('never resolves the demo site’s code', async () => {
    // The demo site has no users (decision 0049): a site with a code, then marked.
    const demo = await createOrg(db, 'Demo plant');
    const code = referralCodeFor();
    await withTenant(db, demo, (tx) =>
      tx.insertInto('referral_codes').values({ org_id: demo, code }).execute(),
    );
    const check = () => app.inject({ method: 'GET', url: `/api/referrals/check?code=${code}` });
    expect((await check()).json()).toEqual({ valid: true });
    await admin.query('SELECT app.mark_demo_organization($1)', [demo]);
    expect((await check()).json()).toEqual({ valid: false });
  });
});

describe('sign-up with ?ref=', () => {
  it('records the referral in the new site, with its audit entry and the referrer’s line', async () => {
    const r = await referrer();
    const n = await signUp({ ref: r.code.toLowerCase() });
    expect(await referral(n.orgId)).toMatchObject({
      referrer_org_id: r.orgId,
      code: r.code,
      status: 'signed_up',
    });
    const attributed = (await actions(n.orgId)).filter((a) => a.action === 'referral.attributed');
    expect(attributed).toHaveLength(1);
    expect(attributed[0]?.actor_type).toBe('user');
    expect(await line(r.orgId)).toEqual([{ status: 'signed_up', rewarded_at: null }]);
    const shown = ReferralSection.parse((await section(r.cookie)).json());
    expect(shown.referred).toBe(1);
    expect(shown.sites[0]?.status).toBe('signed_up');
    // Nothing about the referred site but a date and a status.
    expect(Object.keys(shown.sites[0] ?? {}).sort()).toEqual(['signedUpAt', 'status']);
    await subscription(n, 'trialing');
    expect(await line(r.orgId)).toEqual([{ status: 'in_trial', rewarded_at: null }]);
  });

  it('ignores an unknown or malformed code: sign-up goes ahead as usual', async () => {
    for (const ref of ['ZZZZZZZZ', 'nope', '']) {
      const n = await signUp({ ref });
      expect(n.orgId).not.toBe('');
      expect(await referral(n.orgId)).toBeUndefined();
    }
  });

  it('with the referrer’s own owner email: no new site, nothing recorded', async () => {
    const r = await referrer();
    const before = await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM referrals');
    const res = await app.inject({
      method: 'POST',
      url: '/api/signup',
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: {
        organizationName: 'Same owner',
        locationName: 'Plant 1',
        timezone: 'America/Denver',
        packId: 'starter',
        setup: 'full',
        name: 'Sam Lee',
        email: r.email,
        language: 'en',
        acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
        ref: r.code,
      },
    });
    expect(res.statusCode).toBe(200);
    const after = await admin.query<{ n: number }>('SELECT count(*)::int AS n FROM referrals');
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });

  it('the database refuses a site referring itself, and a referrer changed later', async () => {
    const r = await referrer();
    const n = await signUp({ ref: r.code });
    const self = await sqlstateOf(() =>
      withTenant(db, r.orgId, (tx) =>
        tx
          .insertInto('referrals')
          .values({ org_id: r.orgId, referrer_org_id: r.orgId, code: r.code })
          .execute(),
      ),
    );
    expect(self).toBe('23514');
    const changed = await sqlstateOf(() =>
      withTenant(db, n.orgId, (tx) =>
        tx.updateTable('referrals').set({ referrer_org_id: randomUUID() }).execute(),
      ),
    );
    expect(changed).toBe('42501');
    const second = await sqlstateOf(() =>
      withTenant(db, n.orgId, (tx) =>
        tx
          .insertInto('referrals')
          .values({ org_id: n.orgId, referrer_org_id: randomUUID(), code: r.code })
          .execute(),
      ),
    );
    expect(second).toBe('23505');
  });
});

describe('the reward', () => {
  it('the trial’s $0 invoice gives no credit; the first paid invoice gives both, once', async () => {
    const r = await referrer();
    const n = await referred(r, { language: 'es' });
    await invoicePaid(n, 0);
    expect(billing.balanceCalls.filter((c) => c.metadata.referral)).not.toContainEqual(
      expect.objectContaining({ customerId: n.customerId }),
    );
    expect((await referral(n.orgId))?.status).toBe('signed_up');
    expect(await credits(n.orgId)).toEqual([]);

    await subscription(n, 'active');
    // The safety net found no paid invoice in Stripe either.
    expect((await referral(n.orgId))?.status).toBe('signed_up');

    const paid = await invoicePaid(n, 4900);
    expect(await referral(n.orgId)).toMatchObject({
      status: 'rewarded',
      referrer_outcome: 'credit',
      invoice_id: paid.invoiceId,
      next_attempt_at: null,
    });
    const [nCredit] = await credits(n.orgId);
    const [rCredit] = await credits(r.orgId);
    expect(nCredit).toMatchObject({ side: 'referred', kind: 'credited', amount_cents: 4900 });
    expect(rCredit).toMatchObject({ side: 'referrer', kind: 'credited', amount_cents: 4900 });
    expect(nCredit?.stripe_balance_transaction_id).toMatch(/^cbtxn_/);
    expect(billing.creditLeft(n.customerId)).toBe(4900);
    expect(billing.creditLeft(r.customerId)).toBe(4900);
    // The audit log, with Stripe's id, in each site; the system acted.
    for (const [orgId, side] of [
      [n.orgId, 'referred'],
      [r.orgId, 'referrer'],
    ] as const) {
      const rewarded = (await actions(orgId)).filter((a) => a.action === 'referral.rewarded');
      expect(rewarded).toHaveLength(1);
      expect(rewarded[0]).toMatchObject({ actor_type: 'system' });
      expect(rewarded[0]?.data).toMatchObject({ side, amountCents: 4900 });
    }
    // One email to each site's owner, in their language.
    const toN = (await emailsTo(n.email)).filter((e) => e.template.startsWith('referral_'));
    const toR = (await emailsTo(r.email)).filter((e) => e.template.startsWith('referral_'));
    expect(toN.map((e) => [e.template, e.language])).toEqual([['referral_credit_referred', 'es']]);
    expect(toR.map((e) => [e.template, e.language])).toEqual([['referral_credit_referrer', 'en']]);
    // What the referrer sees.
    const shown = ReferralSection.parse((await section(r.cookie)).json());
    expect(shown).toMatchObject({ referred: 1, paying: 1, monthsThisYear: 1 });
    expect(shown.sites[0]?.status).toBe('credit_added');

    // The same event again, another paid invoice, the safety net and the job: nothing more.
    const calls = billing.balanceCalls.length;
    await invoicePaid(n, 4900, paid.eventId);
    await invoicePaid(n, 4900);
    await subscription(n, 'active');
    await admin.query(`UPDATE referrals SET next_attempt_at = now() - interval '1 minute'`);
    await retryReferrals(db, deps());
    expect(billing.balanceCalls.length).toBe(calls);
    expect(await credits(n.orgId)).toHaveLength(1);
    expect(await credits(r.orgId)).toHaveLength(1);
    expect(
      (await emailsTo(r.email)).filter((e) => e.template.startsWith('referral_')),
    ).toHaveLength(1);
  });

  it('the subscription turning active settles it from Stripe’s invoices, when invoice.paid is missed', async () => {
    const r = await referrer();
    const n = await referred(r);
    billing.addInvoice(n.subId, { paidAt: new Date(Date.now() - DAY), amountPaidCents: 0 });
    billing.addInvoice(n.subId, { paidAt: new Date(), amountPaidCents: 4900 });
    await subscription(n, 'active');
    expect((await referral(n.orgId))?.status).toBe('rewarded');
    expect(billing.creditLeft(n.customerId)).toBe(4900);
  });

  it('one month for one location at the price each site pays: yearly / 12, legacy, never × locations', async () => {
    const r = await signUp();
    await subscription(r, 'active', { plan: 'monthly', cents: 3_900, quantity: 4 });
    const code = ReferralSection.parse((await section(r.cookie)).json()).code;
    const n = await signUp({ ref: code });
    await subscription(n, 'trialing', { plan: 'yearly', cents: 49_000, quantity: 3 });
    await subscription(n, 'active', { plan: 'yearly', cents: 49_000, quantity: 3 });
    await invoicePaid(n, 147_000);
    expect((await credits(n.orgId))[0]?.amount_cents).toBe(4_083);
    expect((await credits(r.orgId))[0]?.amount_cents).toBe(3_900);
  });

  it('a Stripe failure is written down by code, left pending, and retried by the job', async () => {
    const r = await referrer();
    const n = await referred(r);
    billing.failBalanceCalls = 1;
    await invoicePaid(n, 4900);
    const pending = await referral(n.orgId);
    expect(pending).toMatchObject({ status: 'crediting', attempts: 1 });
    expect(pending?.next_attempt_at?.getTime()).toBeGreaterThan(Date.now());
    const failed = await credits(n.orgId);
    expect(failed).toEqual([
      expect.objectContaining({ kind: 'failed', error_code: 'api_connection_error' }),
    ]);
    // Stripe's message (which can carry key fragments) is never kept.
    expect(JSON.stringify(await actions(n.orgId))).not.toContain('sk_test');
    expect(JSON.stringify(failed)).not.toContain('sk_test');
    expect((await actions(n.orgId)).some((a) => a.action === 'referral.credit_failed')).toBe(true);

    // Not due yet: the job leaves it.
    expect(await retryReferrals(db, deps())).toBe(0);
    await admin.query(
      `UPDATE referrals SET next_attempt_at = now() - interval '1 minute' WHERE org_id = $1`,
      [n.orgId],
    );
    expect(await retryReferrals(db, deps())).toBe(1);
    expect((await referral(n.orgId))?.status).toBe('rewarded');
    expect((await credits(n.orgId)).map((c) => c.kind)).toEqual(['failed', 'credited']);
    expect((await credits(r.orgId)).map((c) => c.kind)).toEqual(['credited']);
  });

  it('a credit made in Stripe but not written down is found again, never made twice', async () => {
    const r = await referrer();
    const n = await referred(r);
    await invoicePaid(n, 4900);
    const made = billing.balances.get(n.customerId)?.length;
    // As if the app had stopped after Stripe answered: the row is gone, Stripe's is not.
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query('DELETE FROM referral_credits WHERE org_id = $1', [n.orgId]);
    await admin.query('COMMIT');
    await admin.query(
      `UPDATE referrals SET status = 'crediting', next_attempt_at = now() - interval '1 minute' WHERE org_id = $1`,
      [n.orgId],
    );
    await retryReferrals(db, deps());
    expect(billing.balances.get(n.customerId)?.length).toBe(made);
    expect(billing.creditLeft(n.customerId)).toBe(4900);
    expect(await credits(n.orgId)).toHaveLength(1);
  });
});

describe('who is not eligible', () => {
  const refused = async (n: Site, reason: string, r: Site) => {
    expect(await referral(n.orgId)).toMatchObject({ status: 'not_eligible', reason });
    expect(await credits(n.orgId)).toEqual([]);
    expect(await credits(r.orgId)).toEqual([]);
    expect(billing.creditLeft(n.customerId)).toBe(0);
    for (const orgId of [n.orgId, r.orgId]) {
      const entries = (await actions(orgId)).filter((a) => a.action === 'referral.not_eligible');
      expect(entries, orgId).toHaveLength(1);
      expect(entries[0]?.data).toMatchObject({ reason });
    }
    expect(await line(r.orgId)).toEqual([{ status: 'not_eligible', rewarded_at: null }]);
    expect((await emailsTo(n.email)).filter((e) => e.template.startsWith('referral_'))).toEqual([]);
  };

  it('the referred owner’s email is a user of the referring site', async () => {
    const r = await referrer();
    const shared = `buyer-${uid()}@example.com`;
    await addUser(r.orgId, shared);
    const n = await referred(r, { email: shared });
    await invoicePaid(n, 4900);
    await refused(n, 'same_email', r);
  });

  it('the same Gmail mailbox, with dots and a +tag', async () => {
    const r = await referrer();
    const local = `jane${uid().slice(0, 6)}`;
    await addUser(r.orgId, `${local.slice(0, 3)}.${local.slice(3)}@gmail.com`);
    const n = await referred(r, { email: `${local}+second@gmail.com` });
    await invoicePaid(n, 4900);
    await refused(n, 'same_email', r);
  });

  it('the same Stripe customer', async () => {
    const r = await referrer();
    const n = await signUp({ ref: r.code });
    n.customerId = r.customerId;
    await subscription(n, 'trialing');
    await invoicePaid(n, 4900);
    await refused(n, 'same_customer', r);
  });

  it('the same card, by Stripe’s fingerprint, which is kept on the referral', async () => {
    const r = await referrer();
    const n = await referred(r);
    billing.fingerprints.set(r.subId, 'fp_same');
    billing.fingerprints.set(n.subId, 'fp_same');
    await invoicePaid(n, 4900);
    await refused(n, 'same_card', r);
    expect(await referral(n.orgId)).toMatchObject({
      card_fingerprint: 'fp_same',
      card_check: 'compared',
    });
  });

  it('the same company email domain', async () => {
    const r = await referrer();
    const domain = `plant${uid().slice(0, 6)}.com`;
    await addUser(r.orgId, `ops@${domain}`);
    const n = await referred(r, { email: `owner@${domain}` });
    await invoicePaid(n, 4900);
    await refused(n, 'same_domain', r);
  });

  it('a shared free email domain is fine, and a card that cannot be read skips that check', async () => {
    const r = await referrer();
    await addUser(r.orgId, `someone${uid()}@gmail.com`);
    billing.fingerprints.set(r.subId, 'fp_r');
    const n = await referred(r, { email: `other${uid()}@gmail.com` });
    await invoicePaid(n, 4900);
    expect(await referral(n.orgId)).toMatchObject({
      status: 'rewarded',
      card_check: 'skipped: fingerprint not readable',
    });
    const rewarded = (await actions(n.orgId)).find((a) => a.action === 'referral.rewarded');
    expect(rewarded?.data).toMatchObject({ cardCheck: 'skipped: fingerprint not readable' });
  });

  it('different cards are compared and pass', async () => {
    const r = await referrer();
    const n = await referred(r);
    billing.fingerprints.set(r.subId, 'fp_r');
    billing.fingerprints.set(n.subId, 'fp_n');
    await invoicePaid(n, 4900);
    expect(await referral(n.orgId)).toMatchObject({
      status: 'rewarded',
      card_check: 'compared',
      card_fingerprint: 'fp_n',
    });
  });
});

describe('the referrer’s side', () => {
  it('12 a calendar year: past the cap the referred site is credited and the referrer is not', async () => {
    const r = await referrer();
    // Twelve rewarded this year, and some last year (which do not count).
    const thisYear = new Date(Date.UTC(clock.getUTCFullYear(), 0, 2));
    const lastYear = new Date(Date.UTC(clock.getUTCFullYear() - 1, 11, 30));
    await withTenant(db, r.orgId, (tx) =>
      tx
        .insertInto('referred_sites')
        .values([
          ...Array.from({ length: 11 }, () => ({
            org_id: r.orgId,
            referral_id: randomUUID(),
            status: 'credit_added',
            rewarded_at: thisYear,
          })),
          ...Array.from({ length: 3 }, () => ({
            org_id: r.orgId,
            referral_id: randomUUID(),
            status: 'credit_added',
            rewarded_at: lastYear,
          })),
        ])
        .execute(),
    );
    const twelfth = await referred(r);
    await invoicePaid(twelfth, 4900);
    expect((await referral(twelfth.orgId))?.referrer_outcome).toBe('credit');
    expect(billing.creditLeft(r.customerId)).toBe(4900);

    const thirteenth = await referred(r);
    await invoicePaid(thirteenth, 4900);
    expect(await referral(thirteenth.orgId)).toMatchObject({
      status: 'rewarded',
      referrer_outcome: 'cap_reached',
    });
    expect(billing.creditLeft(thirteenth.customerId)).toBe(4900);
    expect(billing.creditLeft(r.customerId)).toBe(4900);
    expect(
      (await actions(r.orgId)).filter((a) => a.action === 'referral.cap_reached'),
    ).toHaveLength(1);
    const shown = ReferralSection.parse((await section(r.cookie)).json());
    expect(shown.monthsThisYear).toBe(12);
    expect(shown.sites[0]?.status).toBe('paying_no_credit');
  });

  it('an ended referrer gets none; the referred site still gets its month', async () => {
    const r = await referrer();
    const n = await referred(r);
    await subscription(r, 'canceled');
    await invoicePaid(n, 4900);
    expect(await referral(n.orgId)).toMatchObject({
      status: 'rewarded',
      referrer_outcome: 'referrer_ended',
    });
    expect(billing.creditLeft(n.customerId)).toBe(4900);
    expect(billing.creditLeft(r.customerId)).toBe(0);
    expect(await credits(r.orgId)).toEqual([]);
    expect(await line(r.orgId)).toEqual([{ status: 'paying_no_credit', rewarded_at: null }]);
  });
});

describe('the 60-day refund', () => {
  const refund = (site: Site) =>
    app.inject({
      method: 'POST',
      url: '/api/billing/guarantee/refund',
      headers: { cookie: site.cookie, ...fromOurSite },
      payload: { language: 'en' },
      remoteAddress: nextIp(),
    });

  it('takes the unused credit back on both sides; credit already used stays, for review', async () => {
    const r = await referrer();
    const n = await referred(r);
    billing.addInvoice(n.subId, { paidAt: new Date(), amountPaidCents: 4900 });
    await invoicePaid(n, 4900);
    // The referrer's next invoice has used $30 of its credit already.
    billing.useCredit(r.customerId, 3_000);
    expect((await refund(n)).statusCode).toBe(200);
    expect((await referral(n.orgId))?.status).toBe('reversed');
    expect(billing.creditLeft(n.customerId)).toBe(0);
    expect(billing.creditLeft(r.customerId)).toBe(0);
    expect((await credits(n.orgId)).map((c) => [c.kind, c.amount_cents])).toEqual([
      ['credited', 4900],
      ['reversed', 4900],
    ]);
    expect((await credits(r.orgId)).map((c) => [c.kind, c.amount_cents])).toEqual([
      ['credited', 4900],
      ['reversed', 1900],
    ]);
    const used = (await actions(r.orgId)).filter(
      (a) => a.action === 'referral.refund_after_credit',
    );
    expect(used.map((a) => a.data)).toEqual([expect.objectContaining({ usedCents: 3000 })]);
    expect((await actions(n.orgId)).some((a) => a.action === 'referral.refund_after_credit')).toBe(
      false,
    );
    const [refunded] = await line(r.orgId);
    expect(refunded?.status).toBe('refunded');
    // The month it earned still counts toward the yearly cap.
    expect(refunded?.rewarded_at).toBeInstanceOf(Date);
    // Asking again changes nothing.
    const calls = billing.balanceCalls.length;
    await refund(n);
    expect(billing.balanceCalls.length).toBe(calls);
  });

  it('before the reward: the referral is not eligible, and no credit ever comes', async () => {
    const r = await referrer();
    const n = await referred(r);
    // Paid, but invoice.paid has not reached the app yet when the owner asks.
    billing.addInvoice(n.subId, { paidAt: new Date(), amountPaidCents: 4900 });
    expect((await refund(n)).statusCode).toBe(200);
    expect(await referral(n.orgId)).toMatchObject({
      status: 'not_eligible',
      reason: 'refunded_before_reward',
    });
    await invoicePaid(n, 4900);
    expect(billing.creditLeft(n.customerId)).toBe(0);
    expect(billing.creditLeft(r.customerId)).toBe(0);
    expect(await credits(n.orgId)).toEqual([]);
    expect(await line(r.orgId)).toEqual([{ status: 'not_eligible', rewarded_at: null }]);
  });
});

describe('the emails', () => {
  const data = {
    organizationName: 'North Plant',
    referredName: 'South Plant',
    amountCents: 4083,
    link: 'https://app.example.com/app/setup#refer',
  };
  it.each(['en', 'es'] as const)('render in %s with the postal footer', (language) => {
    const toReferrer = renderEmail('referral_credit_referrer', data, language);
    const toReferred = renderEmail('referral_credit_referred', data, language);
    const footer =
      language === 'en'
        ? 'Entrisa is a product of Clinker Software LLC, 30 E Broadway, Suite 203, Salt Lake City, UT 84111.'
        : 'Entrisa es un producto de Clinker Software LLC, 30 E Broadway, Suite 203, Salt Lake City, UT 84111.';
    for (const email of [toReferrer, toReferred]) {
      expect(email.text).toContain(footer);
      expect(email.text).toContain('$40.83');
    }
    expect(toReferrer.text).toContain('South Plant');
    expect(toReferrer.text).toContain(data.link);
    expect(toReferred.text).not.toContain('South Plant');
    if (language === 'en') {
      expect(toReferrer.subject).toBe('Your free month is on its way');
      expect(toReferrer.text).toContain(
        'South Plant just became a paying Entrisa customer, so we added a free month ($40.83) as a credit. Stripe takes it off your next invoice.',
      );
      expect(toReferred.subject).toBe('Your free month has been added');
    }
  });
});
