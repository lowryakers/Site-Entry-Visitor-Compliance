// A site's owner or admin previewing their own visitor sign-in (decision
// 0057): the real types, questions and agreements, reachable only with a staff
// session, whatever the billing state, and nothing written anywhere. In a
// database of its own, so the whole-database proof sees only this file's rows.
import { EntryConfig, ErrorResponse, PreviewSignInResponse, type Question } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { readOnlyTenant } from '../../src/routes/preview.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { FakeBilling } from '../support/billing.ts';
import { adminClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { first, validSignIn } from '../support/sign-in.ts';

isolatedDatabase('preview');

let db: Database;
let admin: pg.Client;
// Billing on, and no subscription: the QR code itself says "not active".
let app: FastifyInstance;
let site: SignedUp;
let entryPointId: string;
let orgId: string;

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent', billing: new FakeBilling() });
  site = await signUpAndSignIn(app, 'Preview Foods');
  const points = await app.inject({
    method: 'GET',
    url: '/api/staff/entry-points',
    headers: { cookie: site.cookie },
  });
  entryPointId = first(
    points.json<{ id: string; kind: string }[]>().filter((p) => p.kind === 'qr'),
  ).id;
  const org = await admin.query<{ id: string }>(
    `SELECT org_id AS id FROM entry_points WHERE id = $1`,
    [entryPointId],
  );
  orgId = first(org.rows).id;
}, 60_000);
afterAll(async () => {
  await app.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const load = (cookie: string | undefined, id = entryPointId) =>
  app.inject({
    method: 'GET',
    url: `/api/staff/preview/${id}`,
    headers: cookie ? { cookie } : {},
  });
const submit = (cookie: string | undefined, payload: unknown, id = entryPointId) =>
  app.inject({
    method: 'POST',
    url: `/api/staff/preview/${id}/visits`,
    headers: { ...fromOurSite, ...(cookie ? { cookie } : {}) },
    payload: payload as Record<string, unknown>,
  });

/**
 * Every table in every schema of the database, with its row count and a hash
 * of its whole contents, read as a superuser past row-level security. A table
 * added later is covered without anyone listing it.
 */
async function everyRow(): Promise<Record<string, { rows: number; hash: string }>> {
  const tables = await admin.query<{ name: string }>(`
    SELECT format('%I.%I', table_schema, table_name) AS name
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY 1`);
  const out: Record<string, { rows: number; hash: string }> = {};
  for (const { name } of tables.rows) {
    const r = await admin.query<{ rows: string; hash: string }>(
      `SELECT count(*) AS rows, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS hash
       FROM ${name} t`,
    );
    const row = first(r.rows);
    out[name] = { rows: Number(row.rows), hash: row.hash };
  }
  return out;
}

const config = async () => EntryConfig.parse((await load(site.cookie)).json());

const screening = (q: Question): q is Extract<Question, { type: 'yes_no' }> =>
  q.type === 'yes_no' && q.allowedAnswer !== undefined;

describe('the preview', () => {
  it('is refused without a staff session, to plain staff, and for another site’s entry point', async () => {
    for (const cookie of [undefined, 'se_session=AAAAAAAAAAAAAAAAAAAAAAAA']) {
      expect((await load(cookie)).statusCode).toBe(401);
      expect((await submit(cookie, {})).statusCode).toBe(401);
    }
    // From another site's page, even with the session: the same-origin rule.
    const crossSite = await app.inject({
      method: 'POST',
      url: `/api/staff/preview/${entryPointId}/visits`,
      headers: { cookie: site.cookie, origin: 'https://attacker.example' },
      payload: {},
    });
    expect(crossSite.statusCode).toBe(403);
    const staff = await staffMemberOf(db, site);
    expect((await load(staff)).statusCode).toBe(403);
    expect((await submit(staff, {})).statusCode).toBe(403);
    // An admin sets the site up too.
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await load(adminCookie)).statusCode).toBe(200);
    // Row-level security: another site's entry point is not found, not shown.
    const other = await signUpAndSignIn(app, 'Other Co');
    const res = await load(other.cookie);
    expect(res.statusCode).toBe(404);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('not_found');
  });

  it('works before the trial, while the QR code itself is not active', async () => {
    const qr = await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` });
    expect(qr.statusCode).toBe(403);
    expect(ErrorResponse.parse(qr.json()).error.code).toBe('site_inactive');
    expect((await load(site.cookie)).statusCode).toBe(200);
  });

  it('shows the site’s real types, questions and agreements, as the QR code would', async () => {
    // The same config the visitor's phone gets, once the QR code is live.
    const live = await buildServer({ db, logLevel: 'silent' });
    try {
      const qr = EntryConfig.parse(
        (await live.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
      );
      const preview = await config();
      expect(preview.visitorTypes).toEqual(qr.visitorTypes);
      expect({ ...preview.site, logoUrl: null }).toEqual({ ...qr.site, logoUrl: null });
    } finally {
      await live.close();
    }
  });

  it('writes nothing for a whole walk: stopped, signed in for every type, with a host', async () => {
    const before = await everyRow();
    const c = await config();
    expect(c.visitorTypes.length).toBeGreaterThan(0);
    const host = first(c.site.hosts);
    let stopped = 0;
    let passes = 0;
    for (const type of c.visitorTypes) {
      for (const language of ['en', 'es'] as const) {
        const request = validSignIn(type, language, {
          firstName: 'Ana',
          lastName: 'Ruiz',
          email: 'ana@example.com',
          company: 'Ruiz Hauling',
        });
        // A failed screening answer: the site's own stop message.
        for (const q of type.questions.filter(screening)) {
          const res = await submit(site.cookie, {
            ...request,
            hostId: host.id,
            answers: { ...request.answers, [q.key]: q.allowedAnswer === 'no' ? 'yes' : 'no' },
          });
          expect(res.statusCode, res.body).toBe(200);
          const body = PreviewSignInResponse.parse(res.json());
          expect(body).toEqual({ outcome: 'blocked', message: q.blockedMessage });
          stopped++;
        }
        // Every answer passing: the pass the visitor would get.
        const res = await submit(site.cookie, { ...request, hostId: host.id });
        expect(res.statusCode, res.body).toBe(200);
        const body = PreviewSignInResponse.parse(res.json());
        expect(body.outcome).toBe('preview');
        if (body.outcome !== 'preview') continue;
        expect(body.pass).toMatchObject({
          visitorName: 'Ana Ruiz',
          company: 'Ruiz Hauling',
          visitorTypeName: type.name,
          organizationName: 'Preview Foods',
          hostName: host.name,
          signedOutAt: null,
        });
        passes++;
      }
    }
    expect(stopped).toBeGreaterThan(0);
    expect(passes).toBe(c.visitorTypes.length * 2);
    const after = await everyRow();
    // The proof, printed on request (PREVIEW_PROOF=1): every table, its rows before and after.
    if (process.env.PREVIEW_PROOF)
      process.stdout.write(
        'preview row counts (before → after):\n' +
          Object.entries(before)
            .map(([t, b]) => `  ${t}: ${b.rows} → ${after[t]?.rows ?? '?'}`)
            .join('\n') +
          '\n',
      );
    expect(after).toEqual(before);
  });

  it('applies the real checks: a missing signature, old wording, an unknown answer', async () => {
    const c = await config();
    const type = c.visitorTypes.find((t) => t.agreements.some((a) => a.requireSignature));
    if (!type) throw new Error('the pack has no agreement to sign');
    const request = validSignIn(type, 'en');
    expect((await submit(site.cookie, { ...request, signatures: [] })).statusCode).toBe(400);
    const stale = await submit(site.cookie, {
      ...request,
      signatures: request.signatures.map((s) => ({ ...s, contentHash: '0'.repeat(64) })),
    });
    expect(stale.statusCode).toBe(409);
    expect((await submit(site.cookie, { ...request, answers: { nonsense: 'x' } })).statusCode).toBe(
      400,
    );
  });

  it('refuses files, a returning phone and a booking: a preview takes none', async () => {
    const c = await config();
    const type = c.visitorTypes.find((t) => t.documents.length > 0) ?? first(c.visitorTypes);
    const request = validSignIn(type, 'en');
    for (const extra of [
      { documents: [{ kind: 'insurance', expiresOn: '2030-01-01', data: 'AAAA' }] },
      { documents: [] },
      { uploadsRefused: ['insurance'] },
      { returningToken: 'A'.repeat(32) },
      { booking: { code: 'ABC123' } },
    ]) {
      const res = await submit(site.cookie, { ...request, ...extra });
      expect(res.statusCode, JSON.stringify(extra)).toBe(400);
    }
  });

  it('runs in a transaction where Postgres refuses any write', async () => {
    const code = await sqlstateOf(() =>
      readOnlyTenant(db, orgId, (tx) =>
        tx
          .insertInto('audit_log')
          .values({
            org_id: orgId,
            actor_type: 'visitor',
            action: 'visit.blocked',
            subject_type: 'visitor_type',
            data: '{}',
          })
          .execute(),
      ),
    );
    // read_only_sql_transaction
    expect(code).toBe('25006');
  });
});
