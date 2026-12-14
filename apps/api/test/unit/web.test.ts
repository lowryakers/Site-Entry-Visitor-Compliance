import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ErrorResponse } from '@app/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';

let db: Database;
let app: FastifyInstance;

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'web-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(root, 'assets', 'index-abc123.js'), 'console.log(1)');
  mkdirSync(join(root, 'guides'));
  writeFileSync(join(root, 'guides', 'quickstart-poster.png'), 'png');
  writeFileSync(join(root, 'guides', 'entrisa-quickstart.pdf'), 'pdf');
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', webRoot: root });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

// The app's own address (PUBLIC_URL's default); other addresses are redirected to it.
const APP_HOST = { host: 'localhost:5173' };

it('serves the app shell, never cached', async () => {
  const res = await app.inject({ method: 'GET', url: '/login', headers: APP_HOST });
  expect(res.statusCode).toBe(200);
  expect(res.body).toContain('<title>app</title>');
  expect(res.headers['cache-control']).toBe('no-cache');
});

it('answers the app’s own paths (a QR link, a pass) with the shell', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/e/some_token/pass/abc',
    headers: APP_HOST,
  });
  expect(res.statusCode).toBe(200);
  expect(res.body).toContain('<title>app</title>');
});

it('serves hashed build assets as immutable', async () => {
  const res = await app.inject({ method: 'GET', url: '/assets/index-abc123.js' });
  expect(res.statusCode).toBe(200);
  expect(res.headers['cache-control']).toContain('immutable');
});

it('keeps unknown API paths as JSON 404s', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/nope' });
  expect(res.statusCode).toBe(404);
  expect(ErrorResponse.parse(res.json()).error.code).toBe('not_found');
});

it('never serves a file from outside the app folder', async () => {
  for (const url of [
    '/../../package.json',
    '/..%2f..%2fpackage.json',
    '/assets/../../package.json',
  ]) {
    const res = await app.inject({ method: 'GET', url });
    expect(res.body, url).not.toContain('"name"');
  }
});

// Any address that is neither a file nor one of the app's pages is the public
// site's: it answers a real 404, in the site's layout, never the app shell.
it('answers an unknown public address with a real 404 page', async () => {
  for (const url of ['/nope', '/pricing/old', '/terms/extra', '/index.php']) {
    const res = await app.inject({ method: 'GET', url, headers: APP_HOST });
    expect(res.statusCode, url).toBe(404);
    expect(res.headers['content-type'], url).toContain('text/html');
    expect(res.body, url).toContain('<h1>Page not found</h1>');
    expect(res.body, url).toContain('<a href="/">');
    expect(res.body, url).not.toContain('<title>app</title>');
    // The public site's one script, and no other (decisions 0020, 0030).
    const scripts = [...res.body.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/g)].map((m) => m[0]);
    expect(scripts, url).toEqual(['<script src="/site/menu-v1.js" defer></script>']);
  }
});

it('still answers every one of the app’s own pages with the shell', async () => {
  for (const url of [
    '/app',
    '/app/visits/x',
    '/signup',
    '/login',
    '/auth/t',
    '/e/token',
    '/packs/food_plant/preview',
  ]) {
    const res = await app.inject({ method: 'GET', url, headers: APP_HOST });
    expect(res.statusCode, url).toBe(200);
    expect(res.body, url).toContain('<title>app</title>');
  }
});

it('keeps sign-in, sign-up and the visitor pages out of search results (decision 0043)', async () => {
  for (const url of ['/app', '/app/billing', '/signup', '/login', '/auth/abc', '/e/some_token']) {
    const res = await app.inject({ method: 'GET', url, headers: APP_HOST });
    expect(res.statusCode, url).toBe(200);
    expect(res.headers['x-robots-tag'], url).toBe('noindex');
  }
  // The public site's pages are for search engines.
  for (const url of ['/', '/terms', '/support']) {
    const res = await app.inject({ method: 'GET', url, headers: APP_HOST });
    expect(res.headers['x-robots-tag'], url).toBeUndefined();
  }
});

it('caches the guides’ screenshots for a day, not a year: they are replaced in place', async () => {
  const res = await app.inject({ method: 'GET', url: '/guides/quickstart-poster.png' });
  expect(res.statusCode).toBe(200);
  expect(res.headers['cache-control']).toBe('public, max-age=86400');
  // Other files keep no cache.
  const pdf = await app.inject({ method: 'GET', url: '/guides/entrisa-quickstart.pdf' });
  expect(pdf.headers['cache-control']).toBe('public, max-age=0');
});
