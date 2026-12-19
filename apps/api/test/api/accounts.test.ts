import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { LEGAL_VERSIONS } from '@app/shared/legal';
import { ErrorResponse, LinkSent, PackChoices, SessionInfo } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { PACKS_DIR } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox, emailsTo, latestLinkToken } from '../support/outbox.ts';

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

const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url,
    payload,
    headers: { ...fromOurSite, ...headers },
    remoteAddress: nextIp(),
  });
const code = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;

const signUpPayload = (over: Record<string, unknown> = {}) => ({
  organizationName: 'Acme Foods',
  locationName: 'Plant 1',
  timezone: 'America/Denver',
  packId: 'starter',
  setup: 'full',
  name: 'Sam Lee',
  email: `owner-${randomUUID().slice(0, 8)}@example.com`,
  language: 'en',
  acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
  ...over,
});

describe('packs offered at sign-up', () => {
  // Production runs without ALLOW_DRAFT_PACKS: what it offers is decided by
  // each pack (decision 0033), not by the flag.
  it('sign a warehouse up in production, with its four agreements and the NDA signed once', async () => {
    const strict = await buildServer({ db, logLevel: 'silent' });
    const email = `wh-${randomUUID().slice(0, 8)}@example.com`;
    const res = await strict.inject({
      method: 'POST',
      url: '/api/signup',
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: signUpPayload({ packId: 'warehouse_manufacturing', setup: 'full', email }),
    });
    expect(res.statusCode).toBe(200);
    const { rows } = await sql<{
      org_id: string;
    }>`SELECT org_id FROM app.find_login_accounts(${email})`.execute(db);
    const orgId = rows[0]?.org_id ?? '';
    const agreements = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('agreements').select(['key', 'reuse', 'reuse_months']).orderBy('key').execute(),
    );
    expect(agreements).toEqual([
      { key: 'confidentiality', reuse: 'until_changed', reuse_months: null },
      { key: 'contractor_rules', reuse: 'every_visit', reuse_months: null },
      { key: 'driver_rules', reuse: 'every_visit', reuse_months: null },
      { key: 'site_safety_rules', reuse: 'every_visit', reuse_months: null },
    ]);
    await strict.close();
  });

  it('offer the food plant and the general option in production, under their names', async () => {
    const strict = await buildServer({ db, logLevel: 'silent' });
    const offered = PackChoices.parse(
      (await strict.inject({ method: 'GET', url: '/api/packs' })).json(),
    );
    expect(offered.map((p) => [p.id, p.name.en, p.name.es])).toEqual([
      [
        'food_plant',
        'Food, beverage or supplement plant',
        'Planta de alimentos, bebidas o suplementos',
      ],
      [
        'warehouse_manufacturing',
        'Warehouse, 3PL or manufacturing site',
        'Almacén, operador logístico (3PL) o planta de manufactura',
      ],
      ['starter', 'Other site (general rules)', 'Otro sitio (reglas generales)'],
    ]);
    for (const packId of ['food_plant', 'warehouse_manufacturing', 'starter']) {
      const res = await strict.inject({
        method: 'POST',
        url: '/api/signup',
        headers: fromOurSite,
        remoteAddress: nextIp(),
        payload: signUpPayload({
          packId,
          email: `prod-${packId}-${randomUUID().slice(0, 8)}@example.com`,
        }),
      });
      expect(res.statusCode, packId).toBe(200);
    }
    await strict.close();
  });

  it('hide any other draft unless drafts are allowed, and refuse a sign-up for it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'packs-'));
    for (const id of ['food_plant', 'starter'])
      copyFileSync(join(PACKS_DIR, `${id}.json`), join(dir, `${id}.json`));
    const hidden = JSON.parse(readFileSync(join(PACKS_DIR, 'starter.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    writeFileSync(
      join(dir, 'hidden_draft.json'),
      JSON.stringify({ ...hidden, id: 'hidden_draft', status: 'draft', signUp: 'hide' }),
    );
    const ids = async (server: FastifyInstance) =>
      PackChoices.parse((await server.inject({ method: 'GET', url: '/api/packs' })).json()).map(
        (p) => p.id,
      );
    const signUpFor = (server: FastifyInstance, packId: string) =>
      server.inject({
        method: 'POST',
        url: '/api/signup',
        headers: fromOurSite,
        remoteAddress: nextIp(),
        payload: signUpPayload({ packId, email: `hid-${randomUUID().slice(0, 8)}@example.com` }),
      });

    const strict = await buildServer({ db, logLevel: 'silent', packsDir: dir });
    expect(await ids(strict)).toEqual(['food_plant', 'starter']);
    const refused = await signUpFor(strict, 'hidden_draft');
    expect(refused.statusCode).toBe(400);
    expect(ErrorResponse.parse(refused.json()).error.message).toBe(
      'Choose one of the industries offered',
    );
    expect(
      (
        await strict.inject({
          method: 'POST',
          url: '/api/signup',
          headers: fromOurSite,
          payload: {},
        })
      ).statusCode,
    ).toBe(400);
    await strict.close();

    const staging = await buildServer({
      db,
      logLevel: 'silent',
      packsDir: dir,
      allowDraftPacks: true,
    });
    expect(await ids(staging)).toContain('hidden_draft');
    expect((await signUpFor(staging, 'hidden_draft')).statusCode).toBe(200);
    await staging.close();
    rmSync(dir, { recursive: true });
  });

  it('says so loudly at start-up when nothing is offered', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'packs-'));
    const hidden = JSON.parse(readFileSync(join(PACKS_DIR, 'starter.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    writeFileSync(
      join(dir, 'starter.json'),
      JSON.stringify({ ...hidden, status: 'draft', signUp: 'hide' }),
    );
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const empty = await buildServer({ db, logLevel: 'error', logStream, packsDir: dir });
    expect(lines.join('')).toContain('no packs offered at sign-up');
    expect(
      PackChoices.parse((await empty.inject({ method: 'GET', url: '/api/packs' })).json()),
    ).toEqual([]);
    await empty.close();
    rmSync(dir, { recursive: true });
  });

  it('come industry first and the general option last, under their customer-facing names', async () => {
    const offered = PackChoices.parse(
      (await app.inject({ method: 'GET', url: '/api/packs' })).json(),
    );
    expect(offered.map((p) => [p.id, p.name.en, p.name.es])).toEqual([
      [
        'food_plant',
        'Food, beverage or supplement plant',
        'Planta de alimentos, bebidas o suplementos',
      ],
      [
        'warehouse_manufacturing',
        'Warehouse, 3PL or manufacturing site',
        'Almacén, operador logístico (3PL) o planta de manufactura',
      ],
      ['starter', 'Other site (general rules)', 'Otro sitio (reglas generales)'],
    ]);
  });
});

describe('sign-up', () => {
  it('never makes a second site or trial for an address that already owns one', async () => {
    const { email } = await signUpAndSignIn(app);
    const before = await emailsTo(email);
    const again = await post(
      '/api/signup',
      signUpPayload({ email, organizationName: 'Second Site' }),
    );
    // The same answer as a new sign-up: nothing says the address has an account.
    expect(again.statusCode).toBe(200);
    expect(LinkSent.parse(again.json())).toEqual({ sent: true });
    const { rows } = await sql<{
      org_name: string;
    }>`SELECT org_name FROM app.find_login_accounts(${email})`.execute(db);
    expect(rows.map((r) => r.org_name)).toEqual(['Acme Foods']);
    // It is sent a sign-in link for the site it has, not a welcome to a new one.
    const sent = (await emailsTo(email)).slice(before.length);
    expect(sent.map((e) => [e.template, e.data.organizationName])).toEqual([
      ['login_link', 'Acme Foods'],
    ]);
  });

  it('still lets a staff member of one site sign up a site of their own', async () => {
    const site = await signUpAndSignIn(app);
    const cookie = await staffMemberOf(db, site, 'staff');
    const staff = SessionInfo.parse(
      (await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).json(),
    ).user;
    const res = await post(
      '/api/signup',
      signUpPayload({ email: staff.email, organizationName: 'Own Site' }),
    );
    expect(res.statusCode).toBe(200);
    const { rows } = await sql<{
      n: number;
    }>`SELECT count(*)::int AS n FROM app.find_login_accounts(${staff.email})`.execute(db);
    expect(rows[0]?.n).toBe(2);
  });

  it('creates the customer and emails its owner a link that signs them in once', async () => {
    const { email, cookie } = await signUpAndSignIn(app);
    const mail = await emailsTo(email);
    expect(mail.map((m) => m.template)).toEqual(['welcome_link']);
    expect(mail[0]?.data.link).toMatch(/^http:\/\/localhost:5173\/auth\/[A-Za-z0-9_-]+$/);

    const me = SessionInfo.parse(
      (await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).json(),
    );
    expect(me).toEqual({
      // An owner always has every location (decision 0106).
      user: {
        id: expect.any(String) as string,
        name: 'Sam Lee',
        email,
        role: 'owner',
        locations: null,
      },
      organization: { name: 'Acme Foods' },
      // Off by default (decision 0047): the server does not offer scheduling.
      scheduling: { available: false, enabled: false },
      // No file bucket on this server: late documents are sent inline (decision 0058).
      uploads: 'inline',
      // No model key on this server: no "Start from your current form" (decision 0083).
      paperFormDrafts: false,
      // Nor AI reading of certificates and paper sheets (decision 0108).
      aiReading: false,
      // No webhook key on this server: Setup shows no Integrations (decision 0077).
      webhooks: false,
      chatAlerts: false,
    });

    const again = await post('/api/auth/consume', { token: await latestLinkToken(email) });
    expect(again.statusCode).toBe(400);
    expect(code(again)).toBe('link_invalid');
  });

  it('refuses an industry that is not offered, and a time zone that does not exist', async () => {
    const base = {
      organizationName: 'X',
      locationName: 'Y',
      name: 'Z',
      email: 'z@example.com',
      language: 'en',
      acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
      setup: 'full',
    };
    expect(
      (await post('/api/signup', { ...base, timezone: 'America/Denver', packId: 'nope' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await post('/api/signup', { ...base, timezone: 'Mars/Olympus', packId: 'starter' }))
        .statusCode,
    ).toBe(400);
  });
});

describe('setups', () => {
  const base = {
    organizationName: 'X',
    locationName: 'Y',
    timezone: 'America/Denver',
    name: 'Z',
    language: 'en',
    acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
  };
  it('offers lean only for packs that mark essentials, and refuses it elsewhere', async () => {
    const choices = PackChoices.parse(
      (await app.inject({ method: 'GET', url: '/api/packs' })).json(),
    );
    expect(choices.find((c) => c.id === 'food_plant')?.hasLean).toBe(true);
    expect(choices.find((c) => c.id === 'starter')?.hasLean).toBe(false);
    const refused = await post('/api/signup', {
      ...base,
      email: 'lean-starter@example.com',
      packId: 'starter',
      setup: 'lean',
    });
    expect(refused.statusCode).toBe(400);
    const lean = await post('/api/signup', {
      ...base,
      email: 'lean-food@example.com',
      packId: 'food_plant',
      setup: 'lean',
    });
    expect(lean.statusCode).toBe(200);
  });
});

describe('sessions', () => {
  it('are HttpOnly, SameSite=Lax cookies, Secure on https', async () => {
    const { email } = await signUpAndSignIn(app);
    await post('/api/auth/login', { email, language: 'en' });
    const res = await post('/api/auth/consume', { token: await latestLinkToken(email) });
    const cookie = [res.headers['set-cookie']].flat()[0] ?? '';
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).not.toMatch(/Secure/);

    const https = await buildServer({
      db,
      logLevel: 'silent',
      publicUrl: 'https://site.example',
      allowDraftPacks: true,
    });
    await https.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'https://site.example' },
      payload: { email, language: 'en' },
    });
    const secure = await https.inject({
      method: 'POST',
      url: '/api/auth/consume',
      headers: { origin: 'https://site.example' },
      payload: { token: await latestLinkToken(email) },
    });
    expect([secure.headers['set-cookie']].flat()[0]).toMatch(/Secure/);
    await https.close();
  });

  it('end at sign-out', async () => {
    const { cookie } = await signUpAndSignIn(app);
    expect((await post('/api/auth/logout', {}, { cookie })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).statusCode,
    ).toBe(401);
  });
});

describe('sign-in links', () => {
  it('are sent for a known address, any case, and nothing reveals whether an address has an account', async () => {
    const { email } = await signUpAndSignIn(app);
    const known = await post('/api/auth/login', { email: email.toUpperCase(), language: 'es' });
    const unknown = await post('/api/auth/login', {
      email: 'nobody-here@example.com',
      language: 'es',
    });
    expect(LinkSent.parse(known.json())).toEqual(LinkSent.parse(unknown.json()));
    expect((await emailsTo(email)).at(-1)).toMatchObject({
      template: 'login_link',
      language: 'es',
    });
    expect(await emailsTo('nobody-here@example.com')).toEqual([]);
  });

  it('expire', async () => {
    const { email } = await signUpAndSignIn(app);
    await post('/api/auth/login', { email, language: 'en' });
    const token = await latestLinkToken(email);
    // Expire it without waiting: backdate as a superuser-free path is not
    // available to the runtime role, so the owner does it inside its org.
    const { ownerClient } = await import('../support/db.ts');
    const owner = await ownerClient();
    const org = await sql<{
      org_id: string;
    }>`SELECT org_id FROM app.resolve_login_token(${hashToken(token)})`.execute(db);
    await owner.query('BEGIN');
    await owner.query(`SELECT set_config('app.org_id', $1, true)`, [org.rows[0]?.org_id]);
    await owner.query(
      `UPDATE login_tokens SET created_at = now() - interval '30 minutes', expires_at = now() - interval '15 minutes' WHERE token_hash = $1`,
      [hashToken(token)],
    );
    await owner.query('COMMIT');
    await owner.end();
    const res = await post('/api/auth/consume', { token });
    expect(code(res)).toBe('link_invalid');
  });
});

describe('the terms a new customer accepts', () => {
  it('records which versions of the Terms and Privacy Policy the owner accepted, and when', async () => {
    const { cookie } = await signUpAndSignIn(app);
    const token = cookie.split('=')[1] ?? '';
    const session = (
      await sql<{
        org_id: string;
        user_id: string;
      }>`SELECT org_id, user_id FROM app.resolve_session(${hashToken(token)})`.execute(db)
    ).rows[0];
    if (!session) throw new Error('no session');
    const rows = await withTenant(db, session.org_id, (tx) =>
      tx
        .selectFrom('legal_acceptances as a')
        .innerJoin('users as u', 'u.id', 'a.user_id')
        .select(['a.document', 'a.version', 'a.accepted_at', 'u.role'])
        .where('a.user_id', '=', session.user_id)
        .orderBy('a.document')
        .execute(),
    );
    expect(rows.map((r) => [r.document, r.version, r.role])).toEqual([
      ['privacy', LEGAL_VERSIONS.privacy, 'owner'],
      ['terms', LEGAL_VERSIONS.terms, 'owner'],
    ]);
    expect(Date.now() - (rows[0]?.accepted_at.getTime() ?? 0)).toBeLessThan(60_000);
  });

  it('refuses a sign-up that accepted versions no longer in force', async () => {
    const res = await post('/api/signup', {
      organizationName: 'Stale Foods',
      locationName: 'Plant',
      timezone: 'America/Denver',
      packId: 'starter',
      setup: 'full',
      name: 'Sam',
      email: `stale-${Date.now()}@example.com`,
      language: 'en',
      acceptedLegal: { terms: '2020-01', privacy: LEGAL_VERSIONS.privacy },
    });
    expect(res.statusCode).toBe(400);
  });
});
