// Security headers on every response (the Dec 11 audit), and rate limits keyed
// by the address Railway's edge vouches for, not one the caller can choose.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EntryConfig, SignInResponse, VisitSummaries } from '@app/shared';
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { CONTENT_SECURITY_POLICY, securityHeaders } from '../../src/http/security-headers.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

const PDF = Buffer.from('%PDF-1.4\n% a certificate\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const APP_HOST = { host: 'localhost:5173' };

let db: Database;
let app: FastifyInstance;
let https: FastifyInstance;
beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'web-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(root, 'assets', 'index-abc123.js'), 'console.log(1)');
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', webRoot: root, allowDraftPacks: true });
  https = await buildServer({
    db,
    logLevel: 'silent',
    webRoot: root,
    publicUrl: 'https://app.entrisa.com',
  });
});
afterAll(async () => {
  await app.close();
  await https.close();
  await db.destroy();
  await closeOutbox();
});

const expectBaseHeaders = (res: LightMyRequestResponse) => {
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['x-frame-options']).toBe('DENY');
  expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(res.headers['permissions-policy']).toBe('camera=(self), microphone=(), geolocation=()');
};

describe('every response carries the headers', () => {
  it('HTML: the app shell and the public site, with the CSP (frame-ancestors none)', async () => {
    for (const res of [
      await app.inject({ method: 'GET', url: '/login', headers: APP_HOST }),
      await app.inject({ method: 'GET', url: '/', headers: APP_HOST }),
      await app.inject({ method: 'GET', url: '/no-such-page', headers: APP_HOST }),
    ]) {
      expect(res.headers['content-type']).toMatch(/^text\/html/);
      expectBaseHeaders(res);
      expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
      expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(res.headers['content-security-policy']).toContain("script-src 'self';");
      expect(res.headers['content-security-policy']).not.toMatch(/script-src[^;]*unsafe/);
    }
  });

  it('JSON, errors included: the base headers, no page CSP', async () => {
    for (const res of [
      await app.inject({ method: 'GET', url: '/api/health' }),
      await app.inject({ method: 'GET', url: '/api/nope' }),
    ]) {
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expectBaseHeaders(res);
      expect(res.headers['content-security-policy']).toBeUndefined();
    }
  });

  it('a static asset: the base headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/index-abc123.js' });
    expect(res.statusCode).toBe(200);
    expectBaseHeaders(res);
  });

  it('HSTS only when the public address is https, without includeSubDomains', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/api/health' })).headers[
        'strict-transport-security'
      ],
    ).toBeUndefined();
    const res = await https.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['strict-transport-security']).toBe('max-age=15552000');
  });
});

describe('a route keeps a header it sets itself', () => {
  it('GET /api/staff/documents/:id keeps its own sandbox CSP', async () => {
    const site = await signUpAndSignIn(app);
    const config = EntryConfig.parse(
      (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
    );
    const signIn = await app.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/visits`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: {
        ...validSignIn(typeByKey(config, 'contractor'), 'en', {
          firstName: 'Head',
          lastName: 'Ers',
        }),
        documents: [{ kind: 'insurance', expiresOn: '2099-01-01', data: PDF.toString('base64') }],
      },
    });
    expect(SignInResponse.parse(signIn.json()).outcome).toBe('signed_in');
    const [visit] = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/on-site',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    const file = await app.inject({
      method: 'GET',
      url: `/api/staff/documents/${visit?.documents[0]?.documentId ?? ''}`,
      headers: { cookie: site.cookie },
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-security-policy']).toContain("sandbox; default-src 'none'");
    expect(file.headers['content-security-policy']).not.toContain('frame-ancestors');
    expectBaseHeaders(file);
  });

  it('any route’s own value wins, HTML included, for every header the hook adds', async () => {
    const bare = Fastify();
    securityHeaders(bare, 'https://app.entrisa.com');
    const own = {
      'content-security-policy': "default-src 'none'",
      'x-frame-options': 'SAMEORIGIN',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'permissions-policy': 'camera=()',
      'strict-transport-security': 'max-age=60',
    };
    bare.get('/own', (_request, reply) =>
      reply.headers(own).type('text/html; charset=utf-8').send('<p>own</p>'),
    );
    const res = await bare.inject({ method: 'GET', url: '/own' });
    for (const [name, value] of Object.entries(own)) expect(res.headers[name]).toBe(value);
    await bare.close();
  });

  it('the staff logo is served with nosniff', async () => {
    const site = await signUpAndSignIn(app);
    const put = await app.inject({
      method: 'PUT',
      url: '/api/staff/logo',
      payload: PNG,
      headers: { ...fromOurSite, cookie: site.cookie, 'content-type': 'image/png' },
    });
    expect(put.statusCode).toBe(200);
    const logo = await app.inject({
      method: 'GET',
      url: '/api/staff/logo',
      headers: { cookie: site.cookie },
    });
    expect(logo.statusCode).toBe(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('rate limits behind the proxy go by X-Real-IP', () => {
  let proxied: FastifyInstance;
  beforeAll(async () => {
    proxied = await buildServer({ db, logLevel: 'silent', trustProxy: true });
  });
  afterAll(async () => proxied.close());

  const login = (realIp: string, forwardedFor: string) =>
    proxied.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...fromOurSite, 'x-real-ip': realIp, 'x-forwarded-for': forwardedFor },
      payload: { email: `nobody-${forwardedFor}@example.com`, language: 'en' },
    });

  it('a new X-Forwarded-For each time does not reset the limit; another X-Real-IP is its own', async () => {
    const a = '203.0.113.7';
    for (let i = 1; i <= 5; i++) expect((await login(a, `198.51.100.${i}`)).statusCode).toBe(200);
    expect((await login(a, '198.51.100.6')).statusCode).toBe(429);
    expect((await login('203.0.113.8', '198.51.100.7')).statusCode).toBe(200);
  });
});
