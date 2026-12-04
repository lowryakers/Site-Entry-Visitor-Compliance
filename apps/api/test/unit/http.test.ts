import { afterAll, beforeAll, expect, it } from 'vitest';
import { ErrorResponse, HealthResponse } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';

let db: Database;
let app: FastifyInstance;

beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

it('reports health in the shared contract shape', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/health' });
  expect(res.statusCode).toBe(200);
  expect(HealthResponse.parse(res.json())).toEqual({ status: 'ok', database: 'ok' });
});

it('answers unknown routes in the shared error shape', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/nope' });
  expect(res.statusCode).toBe(404);
  expect(ErrorResponse.parse(res.json()).error.code).toBe('not_found');
});

it('says the database is unreachable, with 503, when it cannot connect', async () => {
  const { createDatabase } = await import('../../src/db/database.ts');
  const unreachable = createDatabase('postgres://nobody:wrong@127.0.0.1:1/none', { max: 1 });
  const broken = await buildServer({ db: unreachable, logLevel: 'silent' });
  const res = await broken.inject({ method: 'GET', url: '/api/health' });
  expect(res.statusCode).toBe(503);
  expect(HealthResponse.parse(res.json())).toEqual({
    status: 'unavailable',
    database: 'unreachable',
  });
  await broken.close();
  await unreachable.destroy();
});
