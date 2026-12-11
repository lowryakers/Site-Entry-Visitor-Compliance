// "Keep my plan" (decision 0041): an owner takes a scheduled cancellation off in
// Stripe from Billing, without Stripe's portal. And the plain "manage" portal
// uses its own configuration, without Stripe's Cancel, and comes back to
// /app/billing?returned=portal.
import { randomUUID } from 'node:crypto';
import { RedirectTo } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import Stripe from 'stripe';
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

let db: Database;
let app: FastifyInstance;
let plain: FastifyInstance;
let billing: FakeBilling;
let plainBilling: FakeBilling;
beforeAll(async () => {
  db = runtimeDatabase();
  billing = new FakeBilling();
  plainBilling = new FakeBilling();
  app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    billing,
  });
  // No manage configuration to be had (Stripe refused): the account's default.
  plainBilling.manageConfiguration = null;
  plain = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    billing: plainBilling,
  });
});
afterAll(async () => {
  await app.close();
  await plain.close();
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
async function subscribed(
  on: FastifyInstance,
  sub: { status?: string; ending?: boolean } = {},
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
        status: sub.status ?? 'trialing',
        plan: 'monthly',
        quantity: 1,
        trialEnd: end,
        currentPeriodEnd: end,
        cancelAtPeriodEnd: sub.ending ?? false,
        cancelAt: sub.ending ? end : null,
      },
    }),
    headers: { 'content-type': 'application/json', 'stripe-signature': 'valid' },
  });
  expect(res.statusCode).toBe(200);
  return { site, orgId };
}

const post = (on: FastifyInstance, url: string, cookie: string) =>
  on.inject({
    method: 'POST',
    url,
    headers: { cookie, ...fromOurSite },
    payload: {},
    remoteAddress: nextIp(),
  });

const audits = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['actor_type', 'subject_type', 'subject_id', 'data'])
      .where('action', '=', 'billing.resumed')
      .execute(),
  );

describe('POST /api/billing/resume', () => {
  it('takes a scheduled cancellation off in Stripe, once, and records it', async () => {
    const { site, orgId } = await subscribed(app, { ending: true });
    const before = billing.resumes.length;
    const res = await post(app, '/api/billing/resume', site.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ resumed: true });
    expect(billing.resumes.slice(before)).toEqual([`sub_${orgId.slice(0, 8)}`]);
    expect(await audits(orgId)).toEqual([
      {
        actor_type: 'user',
        subject_type: 'subscription',
        subject_id: `sub_${orgId.slice(0, 8)}`,
        data: {},
      },
    ]);
    // The local row waits for Stripe's webhook: still set to end until then.
    const row = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('subscriptions').select('cancel_at_period_end').executeTakeFirstOrThrow(),
    );
    expect(row.cancel_at_period_end).toBe(true);
  });

  it('refuses a plan not set to end, an ended plan, or no subscription, without asking Stripe', async () => {
    const running = await subscribed(app);
    const ended = await subscribed(app, { status: 'canceled', ending: true });
    const none = await signUpAndSignIn(app);
    const before = billing.resumes.length;
    for (const site of [running.site, ended.site, none]) {
      const res = await post(app, '/api/billing/resume', site.cookie);
      expect(res.statusCode).toBe(400);
    }
    expect(billing.resumes.length).toBe(before);
    expect(await audits(running.orgId)).toEqual([]);
  });

  it('refuses with 400 when Stripe says the plan has already ended, and records nothing', async () => {
    const { site, orgId } = await subscribed(app, { ending: true });
    billing.resumeResult = 'ended';
    try {
      const res = await post(app, '/api/billing/resume', site.cookie);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: { message: 'This plan has ended.' } });
    } finally {
      billing.resumeResult = true;
    }
    expect(await audits(orgId)).toEqual([]);
  });

  it('records nothing more when a repeat click finds nothing left to change', async () => {
    const { site, orgId } = await subscribed(app, { ending: true });
    expect((await post(app, '/api/billing/resume', site.cookie)).statusCode).toBe(200);
    // Stripe has already taken it off; the webhook has not arrived yet.
    billing.resumeResult = false;
    try {
      expect((await post(app, '/api/billing/resume', site.cookie)).statusCode).toBe(200);
    } finally {
      billing.resumeResult = true;
    }
    expect(await audits(orgId)).toHaveLength(1);
  });

  it('when Stripe refuses (a key without permission), answers 502 with no Stripe text, and records nothing', async () => {
    const { site, orgId } = await subscribed(app, { ending: true });
    const original = billing.resumeSubscription.bind(billing);
    billing.resumeSubscription = () =>
      Promise.reject(
        new Stripe.errors.StripePermissionError({
          message:
            "Permission denied. The provided key 'rk_live_*****cQ7Z' does not have the required permissions.",
          statusCode: 403,
        }),
      );
    try {
      const res = await post(app, '/api/billing/resume', site.cookie);
      // Not 403: the app would read that as signed out.
      expect(res.statusCode).toBe(502);
      expect(res.json()).toMatchObject({ error: { code: 'billing_unavailable' } });
      for (const leak of ['rk_', 'Permission denied', 'Stripe'])
        expect(res.body).not.toContain(leak);
    } finally {
      billing.resumeSubscription = original;
    }
    expect(await audits(orgId)).toEqual([]);
  });

  it('is the owner’s alone', async () => {
    const { site } = await subscribed(app, { ending: true });
    const before = billing.resumes.length;
    for (const role of ['admin', 'staff'] as const) {
      const cookie = await staffMemberOf(db, site, role);
      expect((await post(app, '/api/billing/resume', cookie)).statusCode, role).toBe(403);
    }
    expect(billing.resumes.length).toBe(before);
  });

  it('is limited to 10 a minute from one address', async () => {
    const { site } = await subscribed(app);
    const address = nextIp();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++)
      codes.push(
        (
          await app.inject({
            method: 'POST',
            url: '/api/billing/resume',
            headers: { cookie: site.cookie, ...fromOurSite },
            payload: {},
            remoteAddress: address,
          })
        ).statusCode,
      );
    expect(codes.slice(0, 10).every((c) => c !== 429)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('the plain "manage" portal', () => {
  it('uses the manage configuration the provider found, and comes back with ?returned=portal', async () => {
    const { site } = await subscribed(app);
    const res = await post(app, '/api/billing/portal', site.cookie);
    expect(res.statusCode).toBe(200);
    RedirectTo.parse(res.json());
    const asked = billing.portalInputs.at(-1);
    expect(asked?.configuration).toBe('bpc_fake_manage');
    expect(asked?.returnUrl).toMatch(/^https?:\/\/[^/]+\/app\/billing\?returned=portal$/);
    expect(asked?.flow).toBeUndefined();
  });

  it('when none could be had, sends no configuration (the account’s default) and still opens', async () => {
    const { site } = await subscribed(plain);
    expect((await post(plain, '/api/billing/portal', site.cookie)).statusCode).toBe(200);
    expect(plainBilling.portalInputs.at(-1)).not.toHaveProperty('configuration');
  });

  it('the cancel flow never sends the manage configuration, and still comes back with ?cancelled=1', async () => {
    const { site } = await subscribed(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/billing/portal/cancel',
      headers: { cookie: site.cookie, ...fromOurSite },
      payload: { reason: 'other' },
      remoteAddress: nextIp(),
    });
    expect(res.statusCode).toBe(200);
    const asked = billing.portalInputs.at(-1);
    expect(asked).not.toHaveProperty('configuration');
    expect(asked?.flow?.returnUrl).toMatch(/\/app\/billing\?cancelled=1$/);
  });
});
