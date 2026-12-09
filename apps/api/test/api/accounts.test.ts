import { LEGAL_VERSIONS } from '@app/shared/legal';
import { ErrorResponse, LinkSent, PackChoices, SessionInfo } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn } from '../support/accounts.ts';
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

describe('packs offered at sign-up', () => {
  it('include drafts only where drafts are allowed', async () => {
    const withDrafts = PackChoices.parse(
      (await app.inject({ method: 'GET', url: '/api/packs' })).json(),
    );
    expect(withDrafts.map((p) => p.id)).toContain('starter');
    const strict = await buildServer({ db, logLevel: 'silent' });
    const reviewedOnly = PackChoices.parse(
      (await strict.inject({ method: 'GET', url: '/api/packs' })).json(),
    );
    expect(reviewedOnly.map((p) => p.id)).not.toContain('starter');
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
      ['starter', 'Other site (general rules)', 'Otro sitio (reglas generales)'],
    ]);
  });
});

describe('sign-up', () => {
  it('creates the customer and emails its owner a link that signs them in once', async () => {
    const { email, cookie } = await signUpAndSignIn(app);
    const mail = await emailsTo(email);
    expect(mail.map((m) => m.template)).toEqual(['welcome_link']);
    expect(mail[0]?.data.link).toMatch(/^http:\/\/localhost:5173\/auth\/[A-Za-z0-9_-]+$/);

    const me = SessionInfo.parse(
      (await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).json(),
    );
    expect(me).toEqual({
      user: { name: 'Sam Lee', email, role: 'owner' },
      organization: { name: 'Acme Foods' },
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
