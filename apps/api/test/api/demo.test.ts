// The live "try a check-in" demo (decision 0049): one made-up site, reachable
// only while DEMO_ENABLED is on, that nobody signs in to, that never sends an
// email, that billing, deletion, reminders and leads pass over, and whose
// visits are wiped nightly without touching any other site. In a database of
// its own: the demo is one site per database, and the wipe works across sites.
import { EntryConfig, ErrorResponse, SignInResponse } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { DEMO_ENTRY_TOKEN } from '../../src/domain/demo.ts';
import { SITEMAP_PATHS } from '../../src/site/registry.ts';
import { TRY_TEXT } from '../../src/site/try.ts';
import { dispatchDueEmails, sqlOutbox } from '../../src/email/dispatcher.ts';
import { MemoryTransport } from '../../src/email/transport.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { adminClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

isolatedDatabase('demo');

let db: Database;
let admin: pg.Client;
let demo: FastifyInstance;
let demoOrg: string;
beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  demo = await buildServer({
    db,
    logLevel: 'silent',
    demoEnabled: true,
    billing: new FakeBilling(),
    trustProxy: true,
  });
  const found = await sql<{ id: string }>`SELECT app.demo_organization() AS id`.execute(db);
  demoOrg = found.rows[0]?.id ?? '';
});
afterAll(async () => {
  await demo.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const config = async (server = demo) =>
  EntryConfig.parse(
    (await server.inject({ method: 'GET', url: `/api/entry/${DEMO_ENTRY_TOKEN}` })).json(),
  );

/** A demo check-in, from an address, choosing the sample host. */
async function checkIn(
  type: 'visitor' | 'contractor' | 'driver',
  address = nextIp(),
  extra: Record<string, unknown> = {},
) {
  const c = await config();
  const body = validSignIn(typeByKey(c, type), 'en', { firstName: 'Sam', lastName: 'Rivera' });
  return demo.inject({
    method: 'POST',
    url: `/api/entry/${DEMO_ENTRY_TOKEN}/visits`,
    headers: { ...fromOurSite, 'x-real-ip': address },
    payload: { ...body, hostId: c.site.hosts[0]?.id, ...extra },
  });
}

let people = 0;
/** A demo check-in by a distinct person (their own email), choosing the sample host. */
async function checkInAs(
  type: 'visitor' | 'contractor' | 'driver',
  extra: Record<string, unknown> = {},
  email = `demo-person-${String(++people)}@example.com`,
) {
  const c = await config();
  const body = validSignIn(typeByKey(c, type), 'en', {
    firstName: 'Sam',
    lastName: 'Rivera',
    email,
  });
  const res = await demo.inject({
    method: 'POST',
    url: `/api/entry/${DEMO_ENTRY_TOKEN}/visits`,
    headers: { ...fromOurSite, 'x-real-ip': nextIp() },
    payload: { ...body, hostId: c.site.hosts[0]?.id, ...extra },
  });
  const visit = (
    await admin.query<{ id: string; person_id: string }>(
      `SELECT id, person_id FROM visits WHERE org_id = $1 ORDER BY signed_in_at DESC LIMIT 1`,
      [demoOrg],
    )
  ).rows[0];
  return { res, visit };
}

/** Moves a demo visit, and the person it made, to two days ago: before the last 03:00. */
async function age(visit: { id: string; person_id: string }) {
  await admin.query('SET session_replication_role = replica');
  await admin.query(`UPDATE visits SET signed_in_at = now() - interval '2 days' WHERE id = $1`, [
    visit.id,
  ]);
  await admin.query(`UPDATE people SET created_at = now() - interval '2 days' WHERE id = $1`, [
    visit.person_id,
  ]);
  await admin.query(
    `UPDATE returning_tokens SET created_at = now() - interval '2 days' WHERE person_id = $1`,
    [visit.person_id],
  );
  await admin.query('SET session_replication_role = DEFAULT');
}

const rowsOf = async (query: string, params: unknown[]) =>
  (await admin.query(query, params)).rowCount ?? 0;

const count = async (table: string, orgId: string) =>
  (
    await admin.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE org_id = $1`, [
      orgId,
    ])
  ).rows[0]?.n ?? 0;

describe('the demo site', () => {
  it('is made once at start-up, from the food pack, with no users', async () => {
    expect(demoOrg).not.toBe('');
    const again = await buildServer({ db, logLevel: 'silent', demoEnabled: true });
    await again.close();
    const orgs = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM organizations WHERE is_demo',
    );
    expect(orgs.rows[0]?.n).toBe(1);
    const c = await config();
    expect(c.site.demo).toBe(true);
    expect(c.visitorTypes.map((t) => t.key).sort()).toEqual(['contractor', 'driver', 'visitor']);
    expect(await count('users', demoOrg)).toBe(0);
    expect(await count('subscriptions', demoOrg)).toBe(0);
  });

  it('demo user/membership insert refused', async () => {
    const code = await sqlstateOf(() =>
      withTenant(db, demoOrg, (tx) =>
        tx
          .insertInto('users')
          .values({
            org_id: demoOrg,
            email: 'someone@example.com',
            name: 'Some One',
            role: 'owner',
          })
          .execute(),
      ),
    );
    expect(code).toBe('42501');
    expect(await count('users', demoOrg)).toBe(0);
    // And the API's own role cannot mark or unmark a site as the demo.
    const site = await signUpAndSignIn(demo);
    const other = (
      await admin.query<{ id: string }>(
        `SELECT o.id FROM organizations o JOIN users u ON u.org_id = o.id WHERE u.email = $1`,
        [site.email],
      )
    ).rows[0]?.id;
    if (!other) throw new Error('no org');
    expect(
      await sqlstateOf(() =>
        withTenant(db, other, (tx) =>
          tx.updateTable('organizations').set({ is_demo: true }).execute(),
        ),
      ),
    ).toBe('42501');
  });

  it('demo never sends email or SMS', async () => {
    const res = SignInResponse.parse((await checkIn('visitor')).json());
    expect(res.outcome).toBe('signed_in');
    // A row written straight to the outbox for the demo is dropped too.
    await withTenant(db, demoOrg, (tx) =>
      tx
        .insertInto('outbound_emails')
        .values({
          org_id: demoOrg,
          to_address: 'someone@example.com',
          template: 'host_arrival',
          language: 'en',
          data: JSON.stringify({}),
        })
        .execute(),
    );
    expect(await count('outbound_emails', demoOrg)).toBe(0);
    const transport = new MemoryTransport();
    await dispatchDueEmails(sqlOutbox(db), transport, demo.log);
    expect(transport.sent.filter((m) => m.to === 'someone@example.com')).toEqual([]);
    expect(transport.sent.filter((m) => m.to.endsWith('@example.invalid'))).toEqual([]);

    // The dispatcher's own lock: a demo row that got past the outbox is not sent.
    const finished: [string, string | null][] = [];
    const leaky = {
      claim: () =>
        Promise.resolve([
          {
            id: 'x',
            to_address: 'leak@example.com',
            template: 'host_arrival',
            language: 'en' as const,
            data: {},
            demo: true,
          },
        ]),
      finish: (id: string, error: string | null) => {
        finished.push([id, error]);
        return Promise.resolve();
      },
    };
    const quiet = new MemoryTransport();
    await dispatchDueEmails(leaky, quiet, demo.log);
    expect(quiet.sent).toEqual([]);
    expect(finished).toEqual([['x', 'demo site: never sent']]);
  });

  it('demo rejects document uploads', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64');
    const res = await checkIn('contractor', nextIp(), {
      documents: [{ kind: 'insurance', expiresOn: '2030-01-01', data: pdf }],
    });
    expect(res.statusCode).toBe(400);
    expect(await count('documents', demoOrg)).toBe(0);
    expect(await count('visit_documents', demoOrg)).toBe(0);
    // Without one, the contractor signs in, as in a real check-in that skipped it.
    expect(SignInResponse.parse((await checkIn('contractor')).json()).outcome).toBe('signed_in');
  });

  it('demo per-IP cap', async () => {
    const address = '203.0.113.77';
    for (let i = 0; i < 20; i++) expect((await checkIn('visitor', address)).statusCode).toBe(200);
    const refused = await checkIn('visitor', address);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ error: { code: 'demo_busy' } });
    expect((await checkIn('visitor', '203.0.113.78')).statusCode).toBe(200);
  });

  it('DEMO_ENABLED off: /try 404, no band, demo token 404', async () => {
    const off = await buildServer({ db, logLevel: 'silent' });
    try {
      expect((await off.inject({ method: 'GET', url: '/try' })).statusCode).toBe(404);
      const home = await off.inject({ method: 'GET', url: '/' });
      expect(home.body).not.toContain('id="try-h"');
      expect(home.body).not.toContain('href="/try"');
      expect(
        (await off.inject({ method: 'GET', url: `/api/entry/${DEMO_ENTRY_TOKEN}` })).statusCode,
      ).toBe(404);
    } finally {
      await off.close();
    }
    // On: the band, and /try to the demo's check-in.
    const home = await demo.inject({ method: 'GET', url: '/' });
    expect(home.body).toContain('id="try-h"');
    const go = await demo.inject({ method: 'GET', url: '/try' });
    expect(go.statusCode).toBe(302);
    expect(go.headers.location).toMatch(new RegExp(`/e/${DEMO_ENTRY_TOKEN}$`));
  });

  it('the demo is easy to find while it is on, and nowhere while it is off', async () => {
    /** The links to /try inside one part of a page. */
    const linksIn = (html: string, part: RegExp) =>
      (html.match(part)?.[0] ?? '').match(/href="\/try"/g)?.length ?? 0;
    const HEADER = /<header class="top[^"]*">[\s\S]*?<\/header>/;
    const HERO = /<section class="hero"[\s\S]*?<\/section>/;
    const HOW_CTA = /<div class="actions how-cta">[\s\S]*?<\/div>/;
    const FOOTER =
      /<div class="foot"[^>]*>[\s\S]*?<\/footer>\n<div class="foot-art"[\s\S]*?<\/div><\/div>/;
    const pages = [...SITEMAP_PATHS, '/no-such-page'];

    const off = await buildServer({ db, logLevel: 'silent' });
    try {
      for (const path of pages) {
        const page = await off.inject({ method: 'GET', url: path });
        expect(page.body, path).not.toContain('href="/try"');
        expect(page.body, path).not.toContain('Try the demo');
      }
    } finally {
      await off.close();
    }

    for (const path of pages) {
      const page = await demo.inject({ method: 'GET', url: path });
      // The header (the wide nav's link and the phone's) and the footer (its
      // Product link, the QR badge and the phone's pill), on every page.
      expect(linksIn(page.body, HEADER), `${path} header`).toBe(2);
      expect(linksIn(page.body, FOOTER), `${path} footer`).toBe(3);
    }
    const home = (await demo.inject({ method: 'GET', url: '/' })).body;
    expect(linksIn(home, HERO), 'hero').toBe(1);
    expect(linksIn(home, HOW_CTA), 'how-cta').toBe(1);
    expect(home).toContain('<a class="btn ghost" href="/try">Try a check-in</a>');
    expect(home).toContain(
      '<a class="demo" href="/try"><span class="demo-long">Try the demo</span><span class="demo-short">Demo</span></a>',
    );
    expect(home).toContain('<a href="/try">Live demo</a>');
    expect(home).toContain(
      '<span class="foot-qr-t"><span class="foot-qr-k">Live demo</span> <span class="foot-qr-h">Try a check-in <br>on your phone</span></span></a>',
    );
    expect(home).toContain(
      '<a class="foot-try-m" href="/try">Try a check-in <svg aria-hidden="true"',
    );
    // The primary button is still the trial, first in the hero.
    const hero = home.match(HERO)?.[0] ?? '';
    expect(hero.indexOf('class="btn primary"')).toBeLessThan(hero.indexOf('href="/try"'));
  });

  it('every demo line on the site has its Spanish waiting', async () => {
    const home = (await demo.inject({ method: 'GET', url: '/' })).body;
    for (const [key, text] of Object.entries(TRY_TEXT)) {
      expect(text.en.trim(), key).not.toBe('');
      expect(text.es.trim(), key).not.toBe('');
      expect(text.es, key).not.toBe(text.en);
      expect(home, key).toContain(text.en);
    }
  });

  it('demo org is excluded from billing, deletion, reminders, leads and counts', async () => {
    // With billing on, the demo answers without a subscription...
    expect((await config()).site.demo).toBe(true);
    // ...and with the clock moved past 91 days, the sweeps pass it over.
    await admin.query('SET session_replication_role = replica');
    await admin.query(
      `UPDATE organizations SET created_at = now() - interval '91 days' WHERE id = $1`,
      [demoOrg],
    );
    await admin.query('SET session_replication_role = DEFAULT');
    await sql`SELECT app.delete_ended_organizations(true)`.execute(db);
    await sql`SELECT app.queue_document_reminders(30)`.execute(db);
    const still = await admin.query('SELECT 1 FROM organizations WHERE id = $1', [demoOrg]);
    expect(still.rowCount).toBe(1);
    expect(await count('subscriptions', demoOrg)).toBe(0);
    expect(await count('outbound_emails', demoOrg)).toBe(0);
    const leads = await admin.query('SELECT 1 FROM growth.leads WHERE org_id = $1', [demoOrg]);
    expect(leads.rowCount).toBe(0);
  });

  it('wipe deletes demo rows only and never touches another org', async () => {
    // A customer site with visits, signatures, documents and a booking.
    const customer = await signUpAndSignIn(demo);
    const orgId = (
      await admin.query<{ id: string }>(
        `SELECT o.id FROM organizations o JOIN users u ON u.org_id = o.id WHERE u.email = $1`,
        [customer.email],
      )
    ).rows[0]?.id;
    if (!orgId) throw new Error('no org');
    await withTenant(db, orgId, async (tx) => {
      for (const table of ['signatures', 'visit_documents', 'bookings'] as const)
        await FACTORIES[table](tx, orgId);
    });
    // Demo visits, as yesterday's.
    await checkIn('visitor');
    await checkIn('driver');
    await admin.query('SET session_replication_role = replica');
    for (const org of [demoOrg, orgId]) {
      await admin.query(
        `UPDATE visits SET signed_in_at = now() - interval '2 days' WHERE org_id = $1`,
        [org],
      );
      await admin.query(
        `UPDATE audit_log SET occurred_at = now() - interval '2 days' WHERE org_id = $1`,
        [org],
      );
      await admin.query(
        `UPDATE bookings SET created_at = now() - interval '2 days' WHERE org_id = $1`,
        [org],
      );
      for (const table of ['people', 'returning_tokens'])
        await admin.query(
          `UPDATE ${table} SET created_at = now() - interval '2 days' WHERE org_id = $1`,
          [org],
        );
    }
    await admin.query('SET session_replication_role = DEFAULT');
    const sideTables = [
      'visits',
      'signatures',
      'signature_reuses',
      'visit_documents',
      'documents',
      'people',
      'returning_tokens',
      'audit_log',
      'bookings',
    ];
    const configTables = ['locations', 'entry_points', 'visitor_types', 'agreements', 'hosts'];
    const snapshot = async (org: string, tables: string[]): Promise<Record<string, number>> =>
      Object.fromEntries(
        await Promise.all(tables.map(async (t) => [t, await count(t, org)] as const)),
      );
    const customerBefore = await snapshot(orgId, [...sideTables, ...configTables]);
    const demoConfigBefore = await snapshot(demoOrg, configTables);
    expect((await snapshot(demoOrg, ['visits'])).visits).toBeGreaterThan(0);

    await sql`SELECT app.wipe_demo_data()`.execute(db);

    expect(await snapshot(demoOrg, sideTables)).toEqual(
      Object.fromEntries(sideTables.map((t) => [t, 0])),
    );
    expect(await snapshot(demoOrg, configTables)).toEqual(demoConfigBefore);
    expect(await snapshot(orgId, [...sideTables, ...configTables])).toEqual(customerBefore);
    // Run again: nothing more.
    const again = await sql<{ n: number }>`SELECT app.wipe_demo_data() AS n`.execute(db);
    expect(again.rows[0]?.n).toBe(0);
  });

  it('wipe survives a reuse across the cutoff', async () => {
    const a = await checkInAs('visitor');
    const b = await checkInAs('visitor');
    if (!a.visit || !b.visit) throw new Error('no visits');
    // B reuses A's signature (as it could have before the demo stopped vouching).
    const signature = (
      await admin.query<{ id: string; agreement_revision_id: string }>(
        `SELECT id, agreement_revision_id FROM signatures WHERE visit_id = $1 LIMIT 1`,
        [a.visit.id],
      )
    ).rows[0];
    if (!signature) throw new Error('no signature');
    await admin.query(
      `INSERT INTO signature_reuses (org_id, visit_id, signature_id, agreement_revision_id, reuse_rule)
       VALUES ($1, $2, $3, $4, 'until_changed')`,
      [demoOrg, b.visit.id, signature.id, signature.agreement_revision_id],
    );
    await age(a.visit);

    await sql`SELECT app.wipe_demo_data()`.execute(db);

    expect(await rowsOf('SELECT 1 FROM visits WHERE id = $1', [a.visit.id])).toBe(0);
    expect(await rowsOf('SELECT 1 FROM signatures WHERE id = $1', [signature.id])).toBe(0);
    expect(await rowsOf('SELECT 1 FROM visits WHERE id = $1', [b.visit.id])).toBe(1);
    expect(await rowsOf('SELECT 1 FROM signature_reuses WHERE visit_id = $1', [b.visit.id])).toBe(
      0,
    );
  });

  it("wipe keeps today's rows", async () => {
    const old = await checkInAs('visitor');
    const today = await checkInAs('visitor');
    if (!old.visit || !today.visit) throw new Error('no visits');
    expect(old.visit.person_id).not.toBe(today.visit.person_id);
    await age(old.visit);

    await sql`SELECT app.wipe_demo_data()`.execute(db);

    expect(await rowsOf('SELECT 1 FROM visits WHERE id = $1', [old.visit.id])).toBe(0);
    expect(await rowsOf('SELECT 1 FROM signatures WHERE visit_id = $1', [old.visit.id])).toBe(0);
    expect(await rowsOf('SELECT 1 FROM people WHERE id = $1', [old.visit.person_id])).toBe(0);
    expect(await rowsOf('SELECT 1 FROM visits WHERE id = $1', [today.visit.id])).toBe(1);
    expect(
      await rowsOf('SELECT 1 FROM signatures WHERE visit_id = $1', [today.visit.id]),
    ).toBeGreaterThan(0);
    expect(await rowsOf('SELECT 1 FROM people WHERE id = $1', [today.visit.person_id])).toBe(1);
  });

  it('two demo visitors never sign each other out', async () => {
    // Everyone at the demo starts as the same made-up visitor (the same name,
    // phone and email), and two prospects can try it at once: the second
    // check-in must not close the first one's visit as "replaced".
    const before = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM visits WHERE org_id = $1 AND signed_out_method = 'replaced'`,
      [demoOrg],
    );
    const first = SignInResponse.parse((await checkIn('visitor')).json());
    const second = SignInResponse.parse((await checkIn('visitor')).json());
    if (first.outcome !== 'signed_in' || second.outcome !== 'signed_in')
      throw new Error('not signed in');
    const open = await admin.query<{ signed_out_at: Date | null }>(
      `SELECT v.signed_out_at FROM visits v
       WHERE v.org_id = $1 ORDER BY v.signed_in_at DESC LIMIT 2`,
      [demoOrg],
    );
    expect(open.rows.map((r) => r.signed_out_at)).toEqual([null, null]);
    const after = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM visits WHERE org_id = $1 AND signed_out_method = 'replaced'`,
      [demoOrg],
    );
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
  });

  it('demo ignores a returning token', async () => {
    // Make the drivers' agreement reusable at the demo, as a site could.
    await admin.query(
      `UPDATE agreements SET reuse = 'until_changed' WHERE org_id = $1 AND key = 'driver_rules'`,
      [demoOrg],
    );
    const email = 'returning-driver@example.com';
    const first = SignInResponse.parse((await checkInAs('driver', {}, email)).res.json());
    if (first.outcome !== 'signed_in') throw new Error('not signed in');
    const token = first.returningToken;
    if (!token) throw new Error('the first demo sign-in issued no token to present');
    const before = await count('signature_reuses', demoOrg);
    // The same person on the same phone, presenting the token and signing nothing.
    await checkInAs('driver', { returningToken: token, signatures: [] }, email);
    expect(await count('signature_reuses', demoOrg)).toBe(before);
    await admin.query(`UPDATE agreements SET reuse = 'every_visit' WHERE org_id = $1`, [demoOrg]);
  });

  it('marks only a site with no users as the demo', async () => {
    const customer = await signUpAndSignIn(demo);
    const orgId = (
      await admin.query<{ id: string }>(
        `SELECT o.id FROM organizations o JOIN users u ON u.org_id = o.id WHERE u.email = $1`,
        [customer.email],
      )
    ).rows[0]?.id;
    if (!orgId) throw new Error('no org');
    // The unique index allows one demo: set the real one aside, so only the
    // users rule decides.
    await admin.query('SET session_replication_role = replica');
    await admin.query('UPDATE organizations SET is_demo = false WHERE id = $1', [demoOrg]);
    await admin.query('SET session_replication_role = DEFAULT');
    await sql`SELECT app.mark_demo_organization(${orgId}::uuid)`.execute(db);
    expect(await rowsOf('SELECT 1 FROM organizations WHERE id = $1 AND is_demo', [orgId])).toBe(0);
    // The real demo, which has no users, is marked.
    await sql`SELECT app.mark_demo_organization(${demoOrg}::uuid)`.execute(db);
    expect(await rowsOf('SELECT 1 FROM organizations WHERE id = $1 AND is_demo', [demoOrg])).toBe(
      1,
    );
  });

  it('demo global cap', async () => {
    const { visit } = await checkInAs('visitor');
    if (!visit) throw new Error('no visit');
    const today =
      (await admin.query<{ n: number }>(`SELECT app.demo_visits_today() AS n`)).rows[0]?.n ?? 0;
    // Today's demo visits brought to 500: copies of one, each with its own pass.
    const copies = await admin.query<{ id: string }>(
      `INSERT INTO visits
       SELECT (json_populate_record(v, json_build_object(
                 'id', gen_random_uuid(),
                 'pass_token_hash', encode(sha256((random()::text || g::text)::bytea), 'hex')))).*
         FROM visits v, generate_series(1, $2::int) g
        WHERE v.id = $1
       RETURNING id`,
      [visit.id, 500 - today],
    );
    expect(copies.rowCount).toBe(500 - today);
    const res = await checkIn('visitor', '203.0.113.250');
    expect(res.statusCode).toBe(429);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('demo_busy');
    await admin.query('DELETE FROM visits WHERE id = ANY($1::uuid[])', [
      copies.rows.map((r) => r.id),
    ]);
  });
});
