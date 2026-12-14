// The follow-up job against the database (decision 0023): claims, stops that
// cancel even a claimed touch, refresh, retention, and the 60-second promise.
import { LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { captureLead } from '../../src/leads/capture.ts';
import type { TouchKey } from '../../src/leads/rules.ts';
import {
  claimDue,
  processTouch,
  refreshLeads,
  sendDueTouches,
  startLeadJobs,
  stopLead,
  type LeadJobDeps,
  type LeadRow,
} from '../../src/leads/scheduler.ts';
import type { LeadsSettings } from '../../src/leads/settings.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp } from '../support/accounts.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

const ON: LeadsSettings = {
  enabled: true,
  phoneCapture: false,
  retentionDays: 365,
  signingSecret: 'test-signing-secret',
  inboundSecret: null,
  smsEnabled: false,
  providerHandlesKeywords: false,
};
const quiet = { info: () => undefined, error: () => undefined };

let db: Database;
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  await db.destroy();
  await closeOutbox();
});

/** Collects what would have been sent. */
function memorySender() {
  const sent: { email: string; key: TouchKey }[] = [];
  return {
    sent,
    send: (lead: LeadRow, key: TouchKey) => {
      sent.push({ email: lead.email, key });
      return Promise.resolve({ dryRun: false });
    },
  };
}

async function newLead(createdAt = new Date()) {
  const orgId = await createOrg(db);
  const email = `lead-${randomUUID().slice(0, 8)}@example.com`;
  await captureLead(
    db,
    ON,
    {
      orgId,
      name: 'Ana Ruiz',
      email,
      language: 'en',
      timezone: 'America/Denver',
      company: 'Ruiz Cold Storage',
      contact: null,
    },
    createdAt,
  );
  const lead = await db
    .selectFrom('growth.leads')
    .selectAll()
    .where('email', '=', email)
    .executeTakeFirstOrThrow();
  return { orgId, lead };
}

const touchesOf = async (leadId: string) =>
  Object.fromEntries(
    (
      await db
        .selectFrom('growth.touches')
        .select(['key', 'status'])
        .where('lead_id', '=', leadId)
        .execute()
    ).map((t) => [t.key, t.status]),
  );
const eventsOf = async (leadId: string) =>
  db
    .selectFrom('growth.lead_events')
    .select(['type', 'touch', 'meta', 'dry_run'])
    .where('lead_id', '=', leadId)
    .orderBy('at')
    .execute();

describe('stopping', () => {
  it.each(['unsubscribed', 'paid', 'replied', 'bounced', 'complaint'] as const)(
    '%s cancels every pending touch, including one a sender has already claimed',
    async (why) => {
      const { lead } = await newLead();
      const sender = memorySender();
      const only = { leadIds: [lead.id] };
      const deps: LeadJobDeps = { db, settings: ON, sender, log: quiet, only };
      await refreshLeads(deps); // schedules V1-E2 for tomorrow
      const claimed = await claimDue(db, new Date(), { only });
      expect(claimed.map((t) => t.key)).toEqual(['V1-E1']);

      await stopLead(db, lead.id, why, new Date());
      for (const touch of claimed) await processTouch(deps, touch);
      expect(sender.sent.filter((s) => s.email === lead.email)).toEqual([]);
      expect(await touchesOf(lead.id)).toEqual({ 'V1-E1': 'canceled', 'V1-E2': 'canceled' });
      expect((await eventsOf(lead.id)).map((e) => e.type)).toContain('stopped');
    },
  );

  it('marks a lead whose site pays as stopped, on the next refresh', async () => {
    const { orgId, lead } = await newLead();
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('subscriptions')
        .values({
          org_id: orgId,
          stripe_customer_id: `cus_${orgId.slice(0, 8)}`,
          stripe_subscription_id: `sub_${orgId.slice(0, 8)}`,
          status: 'active',
          last_event_at: new Date(),
        })
        .execute(),
    );
    const deps: LeadJobDeps = {
      db,
      settings: ON,
      sender: memorySender(),
      log: quiet,
      only: { leadIds: [lead.id] },
    };
    await refreshLeads(deps);
    const after = await db
      .selectFrom('growth.leads')
      .select(['status', 'stop_reason'])
      .where('id', '=', lead.id)
      .executeTakeFirstOrThrow();
    expect(after).toEqual({ status: 'stopped', stop_reason: 'paid' });
    expect(await touchesOf(lead.id)).toEqual({ 'V1-E1': 'canceled' });
  });
});

describe('sending', () => {
  it('re-checks at send time, holds a follow-up to the lead’s window, and records the send', async () => {
    const { lead } = await newLead(new Date('2026-12-07T17:00:00Z'));
    const sender = memorySender();
    // 3:00 in Denver: the instant email goes, the next morning's waits.
    const night = new Date('2026-12-08T10:00:00Z');
    const deps: LeadJobDeps = {
      db,
      settings: ON,
      sender,
      log: quiet,
      now: () => night,
      only: { leadIds: [lead.id] },
    };
    await refreshLeads(deps);
    await db
      .updateTable('growth.touches')
      .set({ due_at: night })
      .where('lead_id', '=', lead.id)
      .execute();
    await sendDueTouches(deps);
    expect(sender.sent.filter((s) => s.email === lead.email).map((s) => s.key)).toEqual(['V1-E1']);
    const e2 = await db
      .selectFrom('growth.touches')
      .select(['status', 'next_attempt_at'])
      .where('lead_id', '=', lead.id)
      .where('key', '=', 'V1-E2')
      .executeTakeFirstOrThrow();
    expect(e2.status).toBe('pending');
    expect(e2.next_attempt_at?.toISOString()).toBe('2026-12-08T15:00:00.000Z'); // 8:00 local
    const sent = (await eventsOf(lead.id)).find((e) => e.type === 'email_sent');
    expect(sent).toMatchObject({ touch: 'V1-E1', dry_run: false });
  });

  it('skips the confirm-your-email follow-up once the owner has confirmed', async () => {
    const { orgId, lead } = await newLead(new Date(Date.now() - 2 * 86_400_000));
    // The owner used a sign-in link: confirmed.
    await withTenant(db, orgId, async (tx) => {
      const user = await tx
        .insertInto('users')
        .values({ org_id: orgId, email: lead.email, name: 'Ana', role: 'owner' })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('login_tokens')
        .values({
          org_id: orgId,
          user_id: user.id,
          token_hash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
          // Ahead of the row's own created_at (the database's now()), as the table requires;
          // the bare current time could land on or before it and fail the check.
          expires_at: new Date(Date.now() + 60_000),
          used_at: new Date(),
        })
        .execute();
    });
    const sender = memorySender();
    const noon = new Date();
    const only = { leadIds: [lead.id] };
    const deps: LeadJobDeps = { db, settings: ON, sender, log: quiet, now: () => noon, only };
    await refreshLeads(deps);
    await db
      .updateTable('growth.touches')
      .set({ due_at: noon, next_attempt_at: null })
      .where('lead_id', '=', lead.id)
      .execute();
    const [e2] = (await claimDue(db, noon, { only })).filter((t) => t.key === 'V1-E2');
    if (!e2) throw new Error('V1-E2 not claimed');
    await processTouch(deps, e2);
    expect((await touchesOf(lead.id))['V1-E2']).toBe('skipped');
    const skipped = (await eventsOf(lead.id)).find((e) => e.type === 'email_skipped');
    expect(skipped?.meta).toEqual({ reason: 'confirmed' });
  });

  it('retries a failed send with backoff, and records the failure without the address', async () => {
    const { lead } = await newLead();
    const failing = {
      send: () => Promise.reject(new Error('provider said 503')),
    };
    const deps: LeadJobDeps = {
      db,
      settings: ON,
      sender: failing,
      log: quiet,
      only: { leadIds: [lead.id] },
    };
    await sendDueTouches(deps);
    const e1 = await db
      .selectFrom('growth.touches')
      .select(['status', 'attempts', 'next_attempt_at'])
      .where('lead_id', '=', lead.id)
      .where('key', '=', 'V1-E1')
      .executeTakeFirstOrThrow();
    expect(e1).toMatchObject({ status: 'pending', attempts: 1 });
    expect(e1.next_attempt_at?.getTime()).toBeGreaterThan(Date.now());
    const failed = (await eventsOf(lead.id)).find((e) => e.type === 'send_failed');
    expect(JSON.stringify(failed?.meta)).not.toContain(lead.email);
  });
});

describe('retention', () => {
  it('deletes a lead’s personal data after the period, and keeps the events record', async () => {
    const { lead } = await newLead(new Date(Date.now() - 400 * 86_400_000));
    const deps: LeadJobDeps = {
      db,
      settings: ON,
      sender: memorySender(),
      log: quiet,
      only: { leadIds: [lead.id] },
    };
    const r = await refreshLeads(deps);
    expect(r.purged).toBeGreaterThanOrEqual(1);
    expect(
      await db.selectFrom('growth.leads').select('id').where('id', '=', lead.id).execute(),
    ).toEqual([]);
    expect(await touchesOf(lead.id)).toEqual({});
    const events = await eventsOf(lead.id);
    expect(events.map((e) => e.type)).toEqual(['lead_created']);
    expect(JSON.stringify(events)).not.toContain(lead.email);
  });
});

describe('the 60-second promise', () => {
  it('sends the instant email within seconds of sign-up, not at the next tick', async () => {
    const sender = memorySender();
    const email = `fast-${randomUUID().slice(0, 8)}@example.com`;
    const jobs = startLeadJobs({ db, settings: ON, sender, log: quiet, only: { emails: [email] } });
    let app: FastifyInstance | undefined;
    try {
      app = await buildServer({
        db,
        logLevel: 'silent',
        allowDraftPacks: true,
        leads: ON,
        onLeadQueued: jobs.kick,
      });
      const started = Date.now();
      const res = await app.inject({
        method: 'POST',
        url: '/api/signup',
        headers: fromOurSite,
        remoteAddress: nextIp(),
        payload: {
          organizationName: 'Fast Foods',
          locationName: 'Plant 1',
          timezone: 'America/Denver',
          packId: 'starter',
          setup: 'full',
          name: 'Sam Lee',
          email,
          language: 'en',
          acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
        },
      });
      expect(res.statusCode).toBe(200);
      await expect
        .poll(() => sender.sent.some((s) => s.email === email && s.key === 'V1-E1'), {
          timeout: 5_000,
          interval: 50,
        })
        .toBe(true);
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      jobs.stop();
      await app?.close();
    }
  });
});
