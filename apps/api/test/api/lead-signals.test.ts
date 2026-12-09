// The one cross-tenant read for lead follow-up (decision 0023): getting-started
// milestones for the sites asked about, and nothing else.
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';
import { closeOutbox } from '../support/outbox.ts';

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

interface Signals {
  org_id: string;
  confirmed_at: Date | null;
  trial_started_at: Date | null;
  trial_end: Date | null;
  status: string | null;
  cancel_at_period_end: boolean;
  first_visitor_at: Date | null;
}
const signals = async (orgs: string[]) =>
  (await sql<Signals>`SELECT * FROM app.growth_lead_signals(${orgs}::uuid[])`.execute(db)).rows;

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  return rows[0]?.org_id ?? '';
}

describe('lead signals', () => {
  it('say only where a site is in getting started, for the sites asked about', async () => {
    const confirmed = await orgOf(await signUpAndSignIn(app));
    const untouched = await createOrg(db);
    const other = await createOrg(db);
    const rows = await signals([confirmed, untouched]);
    expect(rows.map((r) => r.org_id).sort()).toEqual([confirmed, untouched].sort());
    const byOrg = new Map(rows.map((r) => [r.org_id, r]));
    expect(byOrg.get(confirmed)?.confirmed_at).toBeInstanceOf(Date);
    expect(byOrg.get(untouched)).toEqual({
      org_id: untouched,
      confirmed_at: null,
      trial_started_at: null,
      trial_end: null,
      status: null,
      cancel_at_period_end: false,
      first_visitor_at: null,
    });
    expect(rows.some((r) => r.org_id === other)).toBe(false);
  });

  it('report the trial from the subscription and its first billing event', async () => {
    const org = await createOrg(db);
    const trialEnd = new Date(Date.now() + 12 * 86_400_000);
    await withTenant(db, org, async (tx) => {
      await tx
        .insertInto('subscriptions')
        .values({
          org_id: org,
          stripe_customer_id: `cus_${org.slice(0, 8)}`,
          stripe_subscription_id: `sub_${org.slice(0, 8)}`,
          status: 'trialing',
          trial_end: trialEnd,
          last_event_at: new Date(),
        })
        .execute();
      await tx
        .insertInto('billing_events')
        .values({
          org_id: org,
          stripe_event_id: `evt_${org}`,
          type: 'customer.subscription.created',
        })
        .execute();
    });
    const [row] = await signals([org]);
    expect(row?.status).toBe('trialing');
    expect(row?.trial_end?.toISOString()).toBe(trialEnd.toISOString());
    expect(row?.trial_started_at).toBeInstanceOf(Date);
  });

  it('give the columns above and nothing more', async () => {
    const { rows } = await sql<{ name: string }>`
      SELECT unnest(p.proargnames[2:]) AS name FROM pg_proc p
      WHERE p.proname = 'growth_lead_signals'`.execute(db);
    expect(rows.map((r) => r.name)).toEqual([
      'org_id',
      'confirmed_at',
      'trial_started_at',
      'trial_end',
      'status',
      'cancel_at_period_end',
      'first_visitor_at',
    ]);
  });
});
