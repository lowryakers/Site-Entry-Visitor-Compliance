// "Request a feature" (decision 0101): any signed-in staff member, one box, an
// email to Entrisa's inbox. The text lives in that queued email and nowhere
// else; the site's day has a cap and each address a rate limit, both answered
// in plain words.
import { FEATURE_REQUEST_MAX } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { renderEmail } from '../../src/email/templates.ts';
import {
  FEATURE_REQUEST_RATE,
  FEATURE_REQUESTS_PER_DAY,
} from '../../src/routes/feature-request.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

let db: Database;
let admin: pg.Client;
let app: FastifyInstance;

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent' });
});
afterAll(async () => {
  await app.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const URL_ = '/api/staff/feature-requests';
const send = (
  cookie: string | null,
  payload: object,
  opts: { headers?: Record<string, string>; ip?: string } = {},
) =>
  app.inject({
    method: 'POST',
    url: URL_,
    headers: { ...fromOurSite, ...(cookie ? { cookie } : {}), ...opts.headers },
    remoteAddress: opts.ip ?? nextIp(),
    payload,
  });

const orgOf = async (site: SignedUp) =>
  (await admin.query<{ org_id: string }>('SELECT org_id FROM users WHERE email = $1', [site.email]))
    .rows[0]?.org_id ?? '';

const emailsOf = async (orgId: string) =>
  (
    await admin.query<{
      to_address: string;
      template: string;
      language: string;
      data: Record<string, string>;
    }>(
      `SELECT to_address, template, language, data FROM outbound_emails
        WHERE org_id = $1 AND template = 'feature_request' ORDER BY created_at`,
      [orgId],
    )
  ).rows;

const marker = () => `zebra-${Math.random().toString(36).slice(2, 10)}`;

describe('request a feature', () => {
  it('an owner, an admin and a staff member each send one, emailed to hello@entrisa.com with the site, role and page', async () => {
    const site = await signUpAndSignIn(app, 'Ridgeline Packing');
    const orgId = await orgOf(site);
    const senders = {
      owner: site.cookie,
      admin: await staffMemberOf(db, site, 'admin'),
      staff: await staffMemberOf(db, site, 'staff'),
    };
    for (const [role, cookie] of Object.entries(senders)) {
      const res = await send(cookie, {
        text: `  A roll call by shift, from the ${role}.  `,
        page: '/app/visits#today',
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({ sent: true });
    }
    const emails = await emailsOf(orgId);
    expect(emails.map((e) => e.data.role)).toEqual(['owner', 'admin', 'staff']);
    for (const e of emails) {
      expect(e.to_address).toBe('hello@entrisa.com');
      expect(e.language).toBe('en');
      expect(e.data.organizationName).toBe('Ridgeline Packing');
      expect(e.data.page).toBe('/app/visits#today');
      // Trimmed, and otherwise as written.
      expect(e.data.text).toBe(`A roll call by shift, from the ${e.data.role}.`);
      const rendered = renderEmail('feature_request', e.data, 'en');
      expect(rendered.subject).toBe('Feature request from Ridgeline Packing');
      expect(rendered.text).toContain(e.data.senderEmail);
      expect(rendered.text).toContain(`${e.data.role} at Ridgeline Packing`);
      expect(rendered.text).toContain('Sent from: /app/visits#today');
      expect(rendered.text).toContain(e.data.text);
    }
    expect(emails[0]?.data.senderEmail).toBe(site.email);
    expect(emails[1]?.data.senderName).toBe('Pat Staff');
  });

  it('keeps the subject on one line when the site name has line breaks, and is English in either language', () => {
    const data = {
      organizationName: 'North\r\nPlant',
      senderName: 'Pat',
      senderEmail: 'pat@example.com',
      role: 'staff',
      page: '/app/',
      text: 'Hola',
    };
    for (const language of ['en', 'es'] as const) {
      const { subject, text } = renderEmail('feature_request', data, language);
      expect(subject).toBe('Feature request from North Plant');
      expect(subject).not.toMatch(/[\r\n]/);
      expect(text).toContain('Reply to pat@example.com.');
    }
  });

  it('names no page it was not given as a path, and keeps the page on one line', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    expect((await send(site.cookie, { text: 'x', page: 'javascript:alert(1)' })).statusCode).toBe(
      200,
    );
    expect((await send(site.cookie, { text: 'y', page: '/app/\nBcc: x' })).statusCode).toBe(200);
    expect((await emailsOf(orgId)).map((e) => e.data.page)).toEqual(['not given', '/app/ Bcc: x']);
  });

  it('keeps the text in the queued email and nowhere else; the audit entry holds no free text', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const words = marker();
    expect(
      (await send(site.cookie, { text: `Please add ${words}`, page: '/app/' })).statusCode,
    ).toBe(200);
    // Every table in the database, including ones added later.
    const { rows: tables } = await admin.query<{ schema: string; name: string }>(
      `SELECT table_schema AS schema, table_name AS name FROM information_schema.tables
        WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
    );
    const holding: string[] = [];
    for (const t of tables) {
      const { rows } = await admin.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM "${t.schema}"."${t.name}" AS r WHERE r::text LIKE $1`,
        [`%${words}%`],
      );
      if ((rows[0]?.n ?? 0) > 0) holding.push(`${t.schema}.${t.name}`);
    }
    expect(holding).toEqual(['public.outbound_emails']);
    const { rows: audit } = await admin.query<{ actor_type: string; data: object }>(
      `SELECT actor_type, data FROM audit_log WHERE org_id = $1 AND action = 'feature_request.sent'`,
      [orgId],
    );
    expect(audit).toEqual([{ actor_type: 'user', data: {} }]);
  });

  it('refuses empty and too-long text in plain words, and takes exactly the limit', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    for (const text of ['', '   \n  ']) {
      const res = await send(site.cookie, { text, page: '/app/' });
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { message: string } }>().error.message).toBe(
        'Write what would make Entrisa easier, then send it.',
      );
    }
    const long = await send(site.cookie, { text: 'a'.repeat(FEATURE_REQUEST_MAX + 1), page: '/' });
    expect(long.statusCode).toBe(400);
    expect(long.json<{ error: { message: string } }>().error.message).toBe(
      'That is longer than 2,000 characters. Shorten it and send it again.',
    );
    expect(await emailsOf(orgId)).toHaveLength(0);
    const exact = await send(site.cookie, { text: 'a'.repeat(FEATURE_REQUEST_MAX), page: '/' });
    expect(exact.statusCode).toBe(200);
    expect(await emailsOf(orgId)).toHaveLength(1);
  });

  it('refuses a signed-out caller and another origin', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    expect((await send(null, { text: 'x', page: '/' })).statusCode).toBe(401);
    expect(
      (await send('se_session=not-a-real-session-token', { text: 'x', page: '/' })).statusCode,
    ).toBe(401);
    const other = await send(
      site.cookie,
      { text: 'x', page: '/' },
      { headers: { origin: 'https://attacker.example' } },
    );
    expect(other.statusCode).toBe(403);
    expect(await emailsOf(orgId)).toHaveLength(0);
  });

  it(`caps a site at ${String(FEATURE_REQUESTS_PER_DAY)} a day, in plain words, and leaves other sites alone`, async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const staff = await staffMemberOf(db, site);
    // Sent together, from different addresses: the cap holds even so.
    const answers = await Promise.all(
      Array.from({ length: FEATURE_REQUESTS_PER_DAY + 2 }, (_, i) =>
        send(i % 2 ? staff : site.cookie, { text: `Idea ${String(i)}`, page: '/app/' }),
      ),
    );
    const codes = answers.map((a) => a.statusCode).sort();
    expect(codes.filter((c) => c === 200)).toHaveLength(FEATURE_REQUESTS_PER_DAY);
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
    const refused = answers.find((a) => a.statusCode === 429);
    expect(refused?.json<{ error: { message: string } }>().error.message).toBe(
      'Your site has sent as many requests as it can today. Try again tomorrow.',
    );
    expect(await emailsOf(orgId)).toHaveLength(FEATURE_REQUESTS_PER_DAY);

    const elsewhere = await signUpAndSignIn(app);
    expect((await send(elsewhere.cookie, { text: 'x', page: '/' })).statusCode).toBe(200);
  });

  it(`limits one address to ${String(FEATURE_REQUEST_RATE.max)} a minute, in plain words`, async () => {
    const site = await signUpAndSignIn(app);
    const ip = nextIp();
    for (let i = 0; i < FEATURE_REQUEST_RATE.max; i++)
      expect(
        (await send(site.cookie, { text: `x${String(i)}`, page: '/' }, { ip })).statusCode,
      ).toBe(200);
    const res = await send(site.cookie, { text: 'one more', page: '/' }, { ip });
    expect(res.statusCode).toBe(429);
    expect(res.json<{ error: { message: string } }>().error.message).toBe(
      'Too many requests. Wait a moment and try again.',
    );
  });
});
