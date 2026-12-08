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
