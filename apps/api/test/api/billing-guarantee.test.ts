// The 60-day full refund (decision 0080), against the billing double: who may
// ask, when, for how much, what Stripe is asked, and what is written down.
// Stripe itself is never called here.
import { randomUUID } from 'node:crypto';
import { GuaranteeRefunded, GuaranteeState } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { refundDeadline } from '../../src/billing/guarantee.ts';
import { GUARANTEE_METADATA } from '../../src/billing/guarantee-stripe.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { renderEmail } from '../../src/email/templates.ts';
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
/** The server's clock: each test sets it. */
let clock = new Date();

beforeAll(async () => {
  db = runtimeDatabase();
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
  await closeOutbox();
});
beforeEach(() => {
  clock = new Date();
  billing.failRefunds([]);
  billing.failCancel = false;
  billing.refundDelayMs = 0;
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
/** Stripe's webhook for one of the site's subscriptions. */
async function webhook(orgId: string, subscriptionId: string, status: string, cents = 4900) {
  const end = new Date(Date.now() + 30 * DAY).toISOString();
  const res = await app.inject({
    method: 'POST',
    url: '/api/billing/webhook',
    payload: JSON.stringify({
      id: `evt_${randomUUID()}`,
      type: 'customer.subscription.updated',
      created: new Date(Date.now() + ++seconds * 1000).toISOString(),
      subscription: {
        orgId,
        customerId: `cus_${orgId.slice(0, 8)}`,
        subscriptionId,
        status,
        plan: 'monthly',
        unitAmountCents: cents,
        quantity: 1,
        trialEnd: null,
        currentPeriodEnd: end,
        cancelAtPeriodEnd: false,
        cancelAt: null,
      },
    }),
    headers: { 'content-type': 'application/json', 'stripe-signature': 'valid' },
  });
  expect(res.statusCode).toBe(200);
}

interface Paying {
  site: SignedUp;
  orgId: string;
  subId: string;
}
/** A site on a paid monthly plan, with the trial's zero invoice and its first paid charge. */
async function paying(firstPaidAt: Date, cents = 4900): Promise<Paying> {
  const site = await signUpAndSignIn(app);
  const orgId = await orgOf(site);
  const subId = `sub_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
  await webhook(orgId, subId, 'active', cents);
  billing.addInvoice(subId, {
    paidAt: new Date(firstPaidAt.getTime() - 14 * DAY),
    amountPaidCents: 0,
  });
  billing.addInvoice(subId, { paidAt: firstPaidAt, amountPaidCents: cents });
  return { site, orgId, subId };
}

const getState = async (cookie: string) => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/billing/guarantee',
    headers: { cookie },
  });
  return res;
};
const ask = (cookie: string, language: 'en' | 'es' = 'en') =>
  app.inject({
    method: 'POST',
    url: '/api/billing/guarantee/refund',
    headers: { cookie, ...fromOurSite },
    payload: { language },
    remoteAddress: nextIp(),
  });

const events = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('guarantee_refund_events')
      .select(['kind', 'invoice_id', 'stripe_refund_id', 'amount_cents', 'error_code'])
      .orderBy('created_at')
      .orderBy('kind')
      .execute(),
  );
const audits = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['action', 'actor_type', 'subject_id', 'data'])
      .where('action', 'like', 'billing.guarantee_refund.%')
      .orderBy('id')
      .execute(),
  );
const emails = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('outbound_emails')
      .select(['to_address', 'template', 'language', 'data'])
      .where('template', 'like', 'guarantee_%')
      .execute()
      // Sorted here, not in SQL: the database's collation orders "_" differently.
      .then((rows) => rows.sort((a, b) => (a.template < b.template ? -1 : 1))),
  );
const refundsFor = (orgId: string) => billing.refundRequests.filter((r) => r.orgId === orgId);

describe('GET /api/billing/guarantee', () => {
  it('offers the refund inside the window, for what was paid, with the deadline and the site’s time zone', async () => {
    const paidAt = new Date(clock.getTime() - 10 * DAY);
    const { site } = await paying(paidAt);
    const res = await getState(site.cookie);
    expect(res.statusCode).toBe(200);
    expect(GuaranteeState.parse(res.json())).toEqual({
      state: 'eligible',
      refundBy: new Date(paidAt.getTime() + 60 * DAY).toISOString(),
      amountCents: 4900,
      recordsUntil: new Date(clock.getTime() + 30 * DAY).toISOString(),
      timeZone: 'America/Denver',
    });
  });

  it('offers nothing to a site on its trial, with no subscription, or past day 60', async () => {
    const none = await signUpAndSignIn(app);
    const trialing = await signUpAndSignIn(app);
    const trialOrg = await orgOf(trialing);
    const trialSub = `sub_${trialOrg.slice(0, 8)}trial`;
    await webhook(trialOrg, trialSub, 'trialing');
    billing.addInvoice(trialSub, { paidAt: new Date(), amountPaidCents: 0 });
    const late = await paying(new Date(clock.getTime() - 61 * DAY));
    for (const site of [none, trialing, late.site])
      expect((await getState(site.cookie)).json()).toEqual({ state: 'none' });
  });
});

describe('POST /api/billing/guarantee/refund', () => {
  it('inside the window: refunds every paid invoice, ends the plan now, and writes it all down', async () => {
    const first = new Date(clock.getTime() - 40 * DAY);
    const { site, orgId, subId } = await paying(first);
    const second = billing.addInvoice(subId, {
      paidAt: new Date(clock.getTime() - 10 * DAY),
      amountPaidCents: 4900,
    });
    const res = await ask(site.cookie, 'es');
    expect(res.statusCode).toBe(200);
    const body = GuaranteeRefunded.parse(res.json());
    expect(body.amountCents).toBe(9800);
    expect(body.timeZone).toBe('America/Denver');
    expect(new Date(body.recordsUntil).getTime() - new Date(body.refundedAt).getTime()).toBe(
      30 * DAY,
    );

    // One refund per paid invoice, the trial's zero invoice skipped, each with its own key.
    const asked = refundsFor(orgId);
    expect(asked).toHaveLength(2);
    const invoices = billing.invoices.get(subId) ?? [];
    expect(asked.map((r) => r.invoiceId).sort()).toEqual(
      invoices
        .filter((i) => i.amountPaidCents > 0)
        .map((i) => i.id)
        .sort(),
    );
    for (const r of asked) {
      expect(r.idempotencyKey).toBe(`entrisa-guarantee-${orgId}-${r.invoiceId}`);
      expect(r.amountCents).toBe(4900);
    }
    expect(asked.some((r) => r.invoiceId === second.id)).toBe(true);
    // Then the subscription is cancelled at once.
    expect(billing.cancelledNow).toContain(subId);

    expect((await events(orgId)).map((e) => e.kind)).toEqual([
      'requested',
      'refunded',
      'refunded',
      'completed',
    ]);
    const done = (await events(orgId)).find((e) => e.kind === 'completed');
    expect(done?.amount_cents).toBe(9800);

    const rows = await audits(orgId);
    expect(rows.map((a) => a.action)).toEqual([
      'billing.guarantee_refund.requested',
      'billing.guarantee_refund.issued',
      'billing.guarantee_refund.issued',
      'billing.guarantee_refund.completed',
    ]);
    for (const a of rows) {
      expect(a.actor_type).toBe('user');
      expect(a.subject_id).toBe(subId);
    }
    for (const a of rows.filter((r) => r.action.endsWith('.issued'))) {
      expect(a.data).toMatchObject({ amountCents: 4900 });
      expect((a.data as { refundId: string }).refundId).toMatch(/^re_/);
    }

    // Two emails through the outbox: the owner's in their language, and the company's.
    const sent = await emails(orgId);
    expect(sent.map((e) => [e.template, e.to_address === COMPANY.email, e.language])).toEqual([
      ['guarantee_refund_notice', true, 'en'],
      ['guarantee_refunded', false, 'es'],
    ]);
    for (const e of sent) {
      const text = JSON.stringify(e.data);
      for (const card of ['card', 'last4', 'brand', 'pm_', 'pi_', 'ch_'])
        expect(text, card).not.toContain(card);
    }
    const owner = sent.find((e) => e.template === 'guarantee_refunded');
    const rendered = renderEmail('guarantee_refunded', owner?.data, 'es');
    expect(rendered.text).toContain('$98.00');
    expect(rendered.text).toContain('5 a 10 días hábiles');
  });

  it('works on exactly day 60, to the millisecond, and refuses day 61 even when the browser asks', async () => {
    const onTime = await paying(new Date(clock.getTime() - 60 * DAY));
    expect((await getState(onTime.site.cookie)).json()).toMatchObject({ state: 'eligible' });
    expect((await ask(onTime.site.cookie)).statusCode).toBe(200);

    const late = await paying(new Date(clock.getTime() - 61 * DAY));
    const before = billing.guaranteeCalls.length;
    const res = await ask(late.site.cookie);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'invalid_request' } });
    expect(refundsFor(late.orgId)).toEqual([]);
    expect(billing.guaranteeCalls.slice(before)).toEqual(['paidInvoices']);
    expect(billing.cancelledNow).not.toContain(late.subId);
    expect(await events(late.orgId)).toEqual([]);

    // One millisecond past day 60 is past it.
    const edge = await paying(new Date(clock.getTime() - 60 * DAY - 1));
    expect((await ask(edge.site.cookie)).statusCode).toBe(400);
    expect(refundDeadline(new Date(0)).toISOString()).toBe('1970-03-02T00:00:00.000Z');
  });

  it('a second request answers with the first one’s result and asks Stripe nothing', async () => {
    const { site, orgId } = await paying(new Date(clock.getTime() - 5 * DAY));
    const first = await ask(site.cookie);
    expect(first.statusCode).toBe(200);
    const calls = billing.guaranteeCalls.length;
    clock = new Date(clock.getTime() + 90 * DAY);
    const second = await ask(site.cookie);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(billing.guaranteeCalls.length).toBe(calls);
    expect(refundsFor(orgId)).toHaveLength(1);
    expect((await emails(orgId)).length).toBe(2);
    // And Billing no longer offers it.
    expect((await getState(site.cookie)).json()).toEqual({ state: 'none' });
  });

  it('two requests at the same moment make one refund', async () => {
    const { site, orgId } = await paying(new Date(clock.getTime() - 5 * DAY));
    billing.refundDelayMs = 50;
    const [a, b] = await Promise.all([ask(site.cookie), ask(site.cookie)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(a.json()).toEqual(b.json());
    expect(refundsFor(orgId)).toHaveLength(1);
    expect((await events(orgId)).map((e) => e.kind)).toEqual([
      'requested',
      'refunded',
      'completed',
    ]);
  });

  it('refunds what is left of a partly refunded invoice', async () => {
    const { site, orgId, subId } = await paying(new Date(clock.getTime() - 20 * DAY));
    const invoice = billing.addInvoice(subId, {
      paidAt: new Date(clock.getTime() - 2 * DAY),
      amountPaidCents: 4900,
      // A refund made from Stripe's dashboard: no metadata of ours.
      refunds: [{ id: 're_dashboard1', amountCents: 1500, status: 'succeeded', metadata: {} }],
    });
    expect((await getState(site.cookie)).json()).toMatchObject({ amountCents: 4900 + 3400 });
    const res = await ask(site.cookie);
    expect(res.json()).toMatchObject({ amountCents: 4900 + 3400 });
    expect(refundsFor(orgId).find((r) => r.invoiceId === invoice.id)?.amountCents).toBe(3400);
  });

  it('refunds what a coupon invoice actually charged, and the legacy $39 price', async () => {
    // 50% off for the first months (decision 0038): $24.50 was paid.
    const coupon = await paying(new Date(clock.getTime() - 3 * DAY), 2450);
    expect((await ask(coupon.site.cookie)).json()).toMatchObject({ amountCents: 2450 });
    expect(refundsFor(coupon.orgId).map((r) => r.amountCents)).toEqual([2450]);

    const legacy = await paying(new Date(clock.getTime() - 3 * DAY), 3900);
    expect((await ask(legacy.site.cookie)).json()).toMatchObject({ amountCents: 3900 });
    expect(refundsFor(legacy.orgId).map((r) => r.amountCents)).toEqual([3900]);
  });

  it('skips the trial’s zero invoice: the window starts at the first paid charge, not the trial', async () => {
    const paidAt = new Date(clock.getTime() - 55 * DAY);
    const { site, orgId, subId } = await paying(paidAt);
    const zero = billing.invoices.get(subId)?.find((i) => i.amountPaidCents === 0);
    // The trial began 69 days ago; the first charge was 55 days ago.
    expect(zero?.paidAt.getTime()).toBe(paidAt.getTime() - 14 * DAY);
    expect((await getState(site.cookie)).json()).toMatchObject({
      refundBy: new Date(paidAt.getTime() + 60 * DAY).toISOString(),
    });
    expect((await ask(site.cookie)).statusCode).toBe(200);
    expect(refundsFor(orgId).map((r) => r.invoiceId)).not.toContain(zero?.id);
  });

  it('counts the first charge of an earlier subscription: a site that subscribed again is judged from its first', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const old = `sub_${orgId.slice(0, 8)}old`;
    await webhook(orgId, old, 'active');
    billing.addInvoice(old, {
      paidAt: new Date(clock.getTime() - 70 * DAY),
      amountPaidCents: 4900,
    });
    await webhook(orgId, old, 'canceled');
    const current = `sub_${orgId.slice(0, 8)}new`;
    await webhook(orgId, current, 'active');
    billing.addInvoice(current, {
      paidAt: new Date(clock.getTime() - 5 * DAY),
      amountPaidCents: 4900,
    });
    expect((await getState(site.cookie)).json()).toEqual({ state: 'none' });
    expect((await ask(site.cookie)).statusCode).toBe(400);
    expect(refundsFor(orgId)).toEqual([]);
  });

  it('is the owner’s alone: staff and admins get 403, and Stripe is not asked', async () => {
    const { site } = await paying(new Date(clock.getTime() - 5 * DAY));
    const before = billing.guaranteeCalls.length;
    for (const role of ['admin', 'staff'] as const) {
      const cookie = await staffMemberOf(db, site, role);
      expect((await ask(cookie)).statusCode, role).toBe(403);
      expect((await getState(cookie)).statusCode, role).toBe(403);
    }
    expect(billing.guaranteeCalls.length).toBe(before);
  });

  it('another organization cannot reach this one’s payments', async () => {
    const victim = await paying(new Date(clock.getTime() - 5 * DAY));
    const other = await signUpAndSignIn(app);
    const res = await ask(other.cookie);
    expect(res.statusCode).toBe(400);
    expect((await getState(other.cookie)).json()).toEqual({ state: 'none' });
    expect(refundsFor(victim.orgId)).toEqual([]);
    expect(await events(victim.orgId)).toEqual([]);
    // The victim's own request still works, once.
    expect((await ask(victim.site.cookie)).statusCode).toBe(200);
  });

  it('a Stripe error after the first of three payments: a retry finishes without refunding the first again', async () => {
    const { site, orgId, subId } = await paying(new Date(clock.getTime() - 59 * DAY));
    billing.addInvoice(subId, {
      paidAt: new Date(clock.getTime() - 29 * DAY),
      amountPaidCents: 4900,
    });
    billing.addInvoice(subId, {
      paidAt: new Date(clock.getTime() - 1 * DAY),
      amountPaidCents: 4900,
    });
    billing.failRefunds([2]);
    const failed = await ask(site.cookie);
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toMatchObject({ error: { code: 'billing_unavailable' } });
    expect(failed.body).not.toContain('Stripe');
    expect(billing.cancelledNow).not.toContain(subId);
    expect((await events(orgId)).map((e) => e.kind)).toEqual(['requested', 'refunded', 'failed']);
    expect((await events(orgId)).find((e) => e.kind === 'failed')?.error_code).toBe(
      'refund:api_connection_error',
    );
    // Retried after the window: a request made inside it can always be finished.
    clock = new Date(clock.getTime() + 5 * DAY);
    expect((await getState(site.cookie)).json()).toMatchObject({ amountCents: 14700 });
    const retried = await ask(site.cookie);
    expect(retried.statusCode).toBe(200);
    expect(retried.json()).toMatchObject({ amountCents: 14700 });
    const byInvoice = new Map<string, number>();
    for (const r of refundsFor(orgId))
      byInvoice.set(r.invoiceId, (byInvoice.get(r.invoiceId) ?? 0) + 1);
    // Three invoices: the first refunded once; the second asked twice (refused, then made); the third once.
    expect([...byInvoice.values()]).toEqual([1, 2, 1]);
    const all = billing.invoices.get(subId) ?? [];
    for (const i of all.filter((x) => x.amountPaidCents > 0))
      expect(i.payments[0]?.refunds.map((r) => r.amountCents)).toEqual([4900]);
    expect(billing.cancelledNow).toContain(subId);
    expect((await audits(orgId)).map((a) => a.action)).toEqual([
      'billing.guarantee_refund.requested',
      'billing.guarantee_refund.issued',
      'billing.guarantee_refund.failed',
      'billing.guarantee_refund.issued',
      'billing.guarantee_refund.issued',
      'billing.guarantee_refund.completed',
    ]);
  });

  it('a refund Stripe made that an earlier attempt did not write down is recorded, not made again', async () => {
    const { site, orgId, subId } = await paying(new Date(clock.getTime() - 5 * DAY));
    const invoice = billing.invoices.get(subId)?.find((i) => i.amountPaidCents > 0);
    const payment = invoice?.payments[0];
    if (!invoice || !payment) throw new Error('no payment');
    // An earlier attempt: the request was written down, Stripe refunded, then the process stopped.
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('guarantee_refund_events')
        .values({ org_id: orgId, kind: 'requested', amount_cents: 4900 })
        .execute(),
    );
    payment.refunds.push({
      id: 're_lost1',
      amountCents: 4900,
      status: 'succeeded',
      metadata: { [GUARANTEE_METADATA]: orgId, invoice: invoice.id },
    });
    const res = await ask(site.cookie);
    expect(res.json()).toMatchObject({ amountCents: 4900 });
    expect(refundsFor(orgId)).toEqual([]);
    expect(
      (await events(orgId)).filter((e) => e.kind === 'refunded').map((e) => e.stripe_refund_id),
    ).toEqual(['re_lost1']);
  });

  it('a failed cancellation is written down; a retry cancels without refunding again', async () => {
    const { site, orgId, subId } = await paying(new Date(clock.getTime() - 5 * DAY));
    billing.failCancel = true;
    expect((await ask(site.cookie)).statusCode).toBe(502);
    expect((await events(orgId)).at(-1)).toMatchObject({
      kind: 'failed',
      error_code: 'cancel:api_error',
    });
    billing.failCancel = false;
    expect((await ask(site.cookie)).statusCode).toBe(200);
    expect(refundsFor(orgId)).toHaveLength(1);
    expect(billing.cancelledNow).toContain(subId);
  });

  it('refunds a plan that already ended inside the window, and keeps its own records date', async () => {
    const { site, orgId, subId } = await paying(new Date(clock.getTime() - 30 * DAY));
    // The plan ended 20 days ago: records go 10 days from now, not 30.
    const endedAt = new Date(clock.getTime() - 20 * DAY);
    await withTenant(db, orgId, (tx) =>
      tx.updateTable('subscriptions').set({ status: 'canceled', ended_at: endedAt }).execute(),
    );
    const until = new Date(endedAt.getTime() + 30 * DAY).toISOString();
    expect((await getState(site.cookie)).json()).toMatchObject({
      state: 'eligible',
      amountCents: 4900,
      recordsUntil: until,
    });
    const res = await ask(site.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ amountCents: 4900, recordsUntil: until });
    expect(refundsFor(orgId)).toHaveLength(1);
    // Stripe is still asked to end it; one already ended is left alone there (cancelNowWith).
    expect(billing.cancelledNow).toContain(subId);
    const owner = (await emails(orgId)).find((e) => e.template === 'guarantee_refunded');
    expect(owner?.data).toMatchObject({ recordsUntil: until });
  });

  it('refuses a site with nothing paid, without writing anything', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await webhook(orgId, `sub_${orgId.slice(0, 8)}t`, 'trialing');
    expect((await ask(site.cookie)).statusCode).toBe(400);
    expect(await events(orgId)).toEqual([]);
  });
});
