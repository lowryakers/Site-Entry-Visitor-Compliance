// "Download everything now" (decision 0069): the cancel page asks for the
// ranges that cover the site's whole history, then downloads each through the
// visit log's own export routes. Every visit kept is in exactly one range's
// file, and the list is for the people who may export (owners and admins).
import { ExportHistory, SignInResponse, type EntryConfig } from '@app/shared';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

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

/** Today at the test site (sign-up puts it in Denver). */
const siteDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format();

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};

async function signsIn(site: SignedUp, lastName: string) {
  const config = (
    await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })
  ).json<EntryConfig>();
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: validSignIn(typeByKey(config, 'contractor'), 'en', { firstName: 'Ana', lastName }),
  });
  if (res.statusCode !== 200) throw new Error(res.body);
  if (SignInResponse.parse(res.json()).outcome !== 'signed_in') throw new Error('not signed in');
}

const history = (cookie: string) =>
  app.inject({ method: 'GET', url: '/api/staff/exports/history', headers: { cookie } });

const rangesOf = async (cookie: string) => {
  const res = await history(cookie);
  expect(res.statusCode, res.body).toBe(200);
  return ExportHistory.parse(res.json()).ranges;
};

describe('the whole history', () => {
  it('nothing yet: no ranges', async () => {
    const site = await signUpAndSignIn(app);
    expect(await rangesOf(site.cookie)).toEqual([]);
  });

  it('every visit, however old, is in exactly one range’s spreadsheet', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const ages = { Today: 0, LastYear: 400, Older: 800 };
    await signsIn(site, 'Today');
    // Two more, back-dated as if the site had used Entrisa for years. A visit's
    // sign-in time never changes once made, so these are written as old.
    await withTenant(db, orgId, async (tx) => {
      const like = await tx
        .selectFrom('visits')
        .select(['location_id', 'entry_point_id', 'visitor_type_id'])
        .executeTakeFirstOrThrow();
      for (const [name, days] of Object.entries(ages).filter(([n]) => n !== 'Today')) {
        const person = await tx
          .insertInto('people')
          .values({ org_id: orgId, first_name: 'Ana', last_name: name })
          .returning('id')
          .executeTakeFirstOrThrow();
        await tx
          .insertInto('visits')
          .values({
            org_id: orgId,
            ...like,
            person_id: person.id,
            language: 'en',
            pass_token_hash: randomBytes(32).toString('hex'),
            signed_in_at: sql<Date>`now() - make_interval(days => ${days})`,
          })
          .execute();
      }
    });

    const ranges = await rangesOf(site.cookie);
    expect(ranges[0]?.to).toBe(siteDay());
    expect(ranges).toHaveLength(3);
    const found: string[] = [];
    for (const range of ranges) {
      for (const format of ['csv', 'pdf'] as const) {
        const res = await app.inject({
          method: 'GET',
          url: `/api/staff/exports/visits.${format}?${new URLSearchParams({ ...range, language: 'en' }).toString()}`,
          headers: { cookie: site.cookie },
        });
        expect(res.statusCode, `${format} ${JSON.stringify(range)}`).toBe(200);
        if (format === 'csv')
          for (const name of Object.keys(ages)) if (res.body.includes(name)) found.push(name);
      }
    }
    expect(found.sort()).toEqual(Object.keys(ages).sort());
  });

  it('a previous-system file dated before the first visit starts the history', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await signsIn(site, 'Now');
    await withTenant(db, orgId, async (tx) => {
      await FACTORIES.previous_records(tx, orgId);
      await tx
        .updateTable('previous_records')
        .set({
          covered_from: sql<Date>`(now() - interval '500 days')::date`,
          covered_to: sql<Date>`(now() - interval '470 days')::date`,
        })
        .execute();
    });
    const ranges = await rangesOf(site.cookie);
    expect(ranges).toHaveLength(2);
  });
});

describe('who may list it', () => {
  it('owners and admins; never staff', async () => {
    const site = await signUpAndSignIn(app);
    expect((await history(site.cookie)).statusCode).toBe(200);
    expect((await history(await staffMemberOf(db, site, 'admin'))).statusCode).toBe(200);
    expect((await history(await staffMemberOf(db, site, 'staff'))).statusCode).toBe(403);
  });
});
