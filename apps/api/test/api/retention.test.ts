// Retention (decision 0021): what is kept, for how long, and the one way
// evidence is ever deleted.
import { EntryConfig, SignInResponse, VisitDetail, VisitSummaries } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, createOrg, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { FACTORIES, TENANT_KEY, type TenantTable } from '../support/factories.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
let admin: pg.Client;

// The nightly purge works across every organization: this file has its own database.
isolatedDatabase('retention');

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await admin.end();
  await closeOutbox();
});

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
}

async function guestSignsIn(site: SignedUp, firstName: string) {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: validSignIn(typeByKey(config, 'guest'), 'en', { firstName, lastName: 'Ruiz' }),
  });
  if (SignInResponse.parse(res.json()).outcome !== 'signed_in') throw new Error('not signed in');
}

const visitsOf = async (site: SignedUp) =>
  VisitSummaries.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/visits',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );

/** Makes a visit look as if it happened this many years ago (test set-up only). */
async function age(visitName: string, orgId: string, years: number) {
  await admin.query('SET session_replication_role = replica');
  await admin.query(
    `UPDATE visits v SET signed_in_at = now() - make_interval(years => $3),
            signed_out_at = now() - make_interval(years => $3) + interval '1 hour',
            signed_out_method = 'self'
       FROM people p
      WHERE p.id = v.person_id AND v.org_id = $1 AND p.first_name = $2`,
    [orgId, visitName, years],
  );
  await admin.query('SET session_replication_role = DEFAULT');
}

const purge = async () =>
  (await sql<{ n: number }>`SELECT app.purge_expired_records() AS n`.execute(db)).rows[0]?.n ?? 0;

describe('screening answers', () => {
  it('are kept as "passed" with the version of the questions, never the answer', async () => {
    const site = await signUpAndSignIn(app);
    await guestSignsIn(site, 'Ana');
    const [visit] = await visitsOf(site);
    const detail = VisitDetail.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/staff/visits/${visit?.id ?? ''}`,
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(detail.answers.find((a) => a.key === 'illness')).toMatchObject({
      answer: null,
      screening: 'passed',
    });
    const stored = await withTenant(db, await orgOf(site), (tx) =>
      tx.selectFrom('visits').select(['answers', 'questions_sha256']).executeTakeFirstOrThrow(),
    );
    expect(JSON.stringify(stored.answers)).not.toMatch(/"answer":\s*"(yes|no)"/);
    expect(stored.questions_sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('the nightly purge', () => {
  it('deletes visits and their signatures past the site’s period, and keeps the rest', async () => {
    const twoYears = await signUpAndSignIn(app);
    const fiveYears = await signUpAndSignIn(app);
    const fiveOrg = await orgOf(fiveYears);
    await withTenant(db, fiveOrg, (tx) =>
      tx.updateTable('organizations').set({ retention_years: 5 }).execute(),
    );
    for (const site of [twoYears, fiveYears]) {
      await guestSignsIn(site, 'Old');
      await guestSignsIn(site, 'Recent');
    }
    await age('Old', await orgOf(twoYears), 3);
    await age('Old', fiveOrg, 3);

    expect(await purge()).toBeGreaterThanOrEqual(1);
    expect((await visitsOf(twoYears)).map((v) => v.visitorName)).toEqual(['Recent Ruiz']);
    expect((await visitsOf(fiveYears)).map((v) => v.visitorName).sort()).toEqual([
      'Old Ruiz',
      'Recent Ruiz',
    ]);
    // The old visitor's signatures and person record went with the visit.
    const left = await withTenant(db, await orgOf(twoYears), async (tx) => ({
      people: await tx.selectFrom('people').select('first_name').execute(),
      signatures: await tx.selectFrom('signatures').select('id').execute(),
    }));
    expect(left.people.map((p) => p.first_name)).toEqual(['Recent']);
    expect(left.signatures.length).toBeGreaterThan(0);
    // Running it again changes nothing.
    await purge();
    expect((await visitsOf(fiveYears)).length).toBe(2);
  });

  it('never lets the API delete evidence itself, even with the purge’s flag set', async () => {
    const site = await signUpAndSignIn(app);
    await guestSignsIn(site, 'Kept');
    const orgId = await orgOf(site);
    await withTenant(db, orgId, (tx) => FACTORIES.booking_files(tx, orgId));
    const deleteWithFlag = (table: 'signatures' | 'booking_files') =>
      sqlstateOf(() =>
        withTenant(db, orgId, async (tx) => {
          await sql`SELECT set_config('app.retention_purge', 'on', true)`.execute(tx);
          await sql`DELETE FROM ${sql.table(table)}`.execute(tx);
        }),
      );
    // A sealed table: the API's role holds no DELETE at all (0082, December 15).
    expect(await deleteWithFlag('signatures')).toBe('42501');
    // An append-only table outside the seal: the trigger refuses the flag
    // from anyone but app_resolver.
    expect(await deleteWithFlag('booking_files')).toBe('SEA01');
  });
});

describe('a cancelled site', () => {
  async function ended(daysAgo: number): Promise<string> {
    const orgId = await createOrg(db);
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('subscriptions')
        .values({
          org_id: orgId,
          stripe_customer_id: `cus_${orgId.slice(0, 8)}`,
          stripe_subscription_id: `sub_${orgId.slice(0, 8)}`,
          status: 'canceled',
          last_event_at: new Date(),
          ended_at: new Date(Date.now() - daysAgo * 86_400_000),
        })
        .execute(),
    );
    return orgId;
  }
  const exists = async (orgId: string) =>
    (await admin.query('SELECT 1 FROM organizations WHERE id = $1', [orgId])).rowCount === 1;

  it('is deleted 30 days after its subscription ended, and not before', async () => {
    const past = await ended(31);
    const within = await ended(29);
    await sql`SELECT app.delete_ended_organizations(${true})`.execute(db);
    expect(await exists(past)).toBe(false);
    expect(await exists(within)).toBe(true);
  });
});

describe('a site that never started its trial', () => {
  async function signedUpDaysAgo(days: number): Promise<string> {
    const orgId = await createOrg(db);
    await admin.query(
      `UPDATE organizations SET created_at = now() - make_interval(days => $2) WHERE id = $1`,
      [orgId, days],
    );
    return orgId;
  }
  const exists = async (orgId: string) =>
    (await admin.query('SELECT 1 FROM organizations WHERE id = $1', [orgId])).rowCount === 1;

  it('is deleted 90 days after sign-up when billing is on, and never when it is off', async () => {
    const stale = await signedUpDaysAgo(91);
    const fresh = await signedUpDaysAgo(89);
    // Billing off (development, staging): no site has a subscription, so none is touched.
    await sql`SELECT app.delete_ended_organizations(${false})`.execute(db);
    expect(await exists(stale)).toBe(true);
    await sql`SELECT app.delete_ended_organizations(${true})`.execute(db);
    expect(await exists(stale)).toBe(false);
    expect(await exists(fresh)).toBe(true);
  });
});

describe('the activity log', () => {
  it('expires visitor and staff entries with the site’s period, and keeps system entries', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('audit_log')
        .values(
          (['user', 'visitor', 'system'] as const).map((actor_type) => ({
            org_id: orgId,
            actor_type,
            action: `old.${actor_type}`,
            occurred_at: new Date(Date.now() - 3 * 365 * 86_400_000),
          })),
        )
        .execute(),
    );
    await purge();
    const left = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('audit_log').select('action').where('action', 'like', 'old.%').execute(),
    );
    expect(left.map((r) => r.action)).toEqual(['old.system']);
  });
});

describe('deleting a site', () => {
  it('removes its rows from every table, now and in tables added later, and nobody else’s', async () => {
    const doomed = await createOrg(db);
    const bystander = await createOrg(db);
    for (const org of [doomed, bystander]) {
      for (const table of Object.keys(FACTORIES) as TenantTable[]) {
        if (table === 'organizations') continue;
        await withTenant(db, org, (tx) => FACTORIES[table](tx, org));
      }
    }
    await admin.query('SELECT app.delete_organization($1)', [doomed]);
    const count = async (org: string) => {
      const counts: Record<string, number> = {};
      for (const table of Object.keys(TENANT_KEY) as TenantTable[]) {
        const { rows } = await admin.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${table} WHERE ${TENANT_KEY[table]} = $1`,
          [org],
        );
        counts[table] = rows[0]?.n ?? 0;
      }
      return counts;
    };
    const left = await count(doomed);
    expect(Object.entries(left).filter(([, n]) => n > 0)).toEqual([]);
    const kept = await count(bystander);
    expect(Object.entries(kept).filter(([, n]) => n === 0)).toEqual([]);
  });
});
