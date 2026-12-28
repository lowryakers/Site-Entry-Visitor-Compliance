// INVARIANT: no bearer token reaches the request log (decision 0123).
//
// Every registered route with a path parameter named as a token or a secret
// (the auditor's link, a visitor's pass, a booking's manage and details links,
// a document, an invite, a video ticket, a certificate link, the entry code,
// the lead webhook) is requested with made-up tokens, and every line the
// server logs is searched for them. So is every page of the web app with a
// token in its path, read from the web app's router, and a token in a query.
// The routes come from the server's own table, so a route added later is
// checked without anyone listing it.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer, DEFAULT_PUBLIC_URL } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { webAppRoutes } from '../support/web-routes.ts';

const logged: string[] = [];
const stream = new Writable({
  write(chunk: Buffer, _encoding, done) {
    logged.push(chunk.toString());
    done();
  },
});
const host = new URL(DEFAULT_PUBLIC_URL).host;
let db: Database;
let app: FastifyInstance;

beforeAll(async () => {
  db = runtimeDatabase();
  const webRoot = mkdtempSync(join(tmpdir(), 'web-'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>app shell</title>');
  app = await buildServer({
    db,
    logLevel: 'info',
    logStream: stream,
    webRoot,
    schedulingEnabled: true,
  });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

// The test's own rule, not the server's: a parameter named as a token or a
// secret is a bearer secret.
const isSecretName = (name: string) => /token|secret/i.test(name);
const REDACTED = '[redacted]';

const paramsOf = (url: string) => [...url.matchAll(/:(\w+)\??/g)].map(([, name = '']) => name);

/** The URL with each parameter filled: a made-up token for a secret, a plain value otherwise. */
function fill(url: string, label: string): { path: string; tokens: string[] } {
  const tokens: string[] = [];
  const path = url.replace(/:(\w+)\??/g, (_whole, name: string) => {
    if (!isSecretName(name))
      return name === 'language' ? 'en' : '00000000-0000-4000-8000-000000000000';
    // Obviously fake, and unique to this request and parameter.
    const token = `FAKETOKEN${label}${name}NOTREAL`;
    tokens.push(token);
    return token;
  });
  return { path, tokens };
}

async function logsOf(method: string, url: string): Promise<string> {
  const from = logged.length;
  await app.inject({
    method: method as 'GET',
    url,
    headers: { host, origin: DEFAULT_PUBLIC_URL, 'content-type': 'application/json' },
    ...(method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? {} : { payload: '{}' }),
  });
  return logged.slice(from).join('');
}

const secretRoutes = () =>
  app.routeTable.filter((r) => !r.url.includes('*') && paramsOf(r.url).some(isSecretName));

describe('no token from a route parameter reaches the log', () => {
  it('finds the routes that carry a token', () => {
    const urls = new Set(secretRoutes().map((r) => r.url));
    for (const url of [
      '/api/auditor/:token',
      '/api/auditor/:token/packet.pdf',
      '/api/entry/:entryToken/passes/:passToken',
      '/api/entry/:entryToken/documents/:documentToken',
      '/api/bookings/manage/:token',
      '/api/bookings/details/:token',
      '/api/book/:pageToken',
      '/api/invites/:token',
      '/api/video-tickets/:token',
      '/api/certificate-links/:token',
      '/api/leads/email/inbound/:secret',
    ])
      expect(urls, url).toContain(url);
  });

  it('every route with a token parameter, requested with made-up tokens, logs none of them', async () => {
    let i = 0;
    for (const route of secretRoutes()) {
      const { path, tokens } = fill(route.url, String(i++));
      const lines = await logsOf(route.method, path);
      const label = `${route.method} ${route.url}`;
      // The request was logged, its token masked: the check is not vacuous.
      expect.soft(lines, `${label}: logged with its token masked`).toContain(REDACTED);
      for (const token of tokens)
        expect.soft(lines, `${label}: token in the log`).not.toContain(token);
    }
  });

  it('a token in a query is masked too', async () => {
    const lines = await logsOf('GET', '/api/health?token=FAKETOKENqueryNOTREAL&x=1');
    expect(lines).not.toContain('FAKETOKENqueryNOTREAL');
    expect(lines).toContain('x=1');
  });
});

describe('no token from a web page path reaches the log', () => {
  const pages = webAppRoutes()
    .map((r) => r.pattern)
    .filter((pattern) => paramsOf(pattern).some(isSecretName));

  it('reads the pages it checks', () => {
    expect(pages).toContain('/auditor/:token');
    expect(pages).toContain('/e/:entryToken/pass/:passToken');
    expect(pages).toContain('/auth/:token');
  });

  it.each(pages)('%s, requested with a made-up token, logs none of it', async (pattern) => {
    const { path, tokens } = fill(pattern, 'page');
    const lines = await logsOf('GET', path);
    expect(lines).toContain(REDACTED);
    for (const token of tokens) expect(lines).not.toContain(token);
  });
});
