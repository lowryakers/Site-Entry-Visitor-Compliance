// INVARIANT: no route is reachable unless it says who may call it, and the
// public surface is an explicit, reviewed list.
import type { RouteOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../src/db/database.ts';
import { applyRouteAccess, RouteDeclarationError } from '../../src/http/access.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';

// Adding to this list widens what strangers can reach. It changes in review, on purpose.
const PUBLIC_ROUTES = ['GET /api/health'];

let db: Database;
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  await db.destroy();
});

describe('the server', () => {
  it('exposes exactly the reviewed public routes', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const publicRoutes = app.routeTable
      .filter((r) => r.access === 'public' && r.method !== 'HEAD')
      .map((r) => `${r.method} ${r.url}`)
      .sort();
    expect(publicRoutes).toEqual([...PUBLIC_ROUTES].sort());
    await app.close();
  });
});

describe('applyRouteAccess', () => {
  const response = { 200: z.object({ ok: z.boolean() }) };
  const route = (overrides: Partial<RouteOptions>): RouteOptions => ({
    method: 'GET',
    url: '/api/x',
    handler: () => Promise.resolve({ ok: true }),
    schema: { response },
    ...overrides,
  });

  it('refuses a route that does not declare its access', () => {
    expect(() => applyRouteAccess(route({}), {})).toThrow(RouteDeclarationError);
  });

  it('refuses a route without a response schema', () => {
    expect(() => applyRouteAccess(route({ config: { access: 'public' }, schema: {} }), {})).toThrow(
      /response schema/,
    );
  });

  it('refuses a protected route when its authenticator does not exist yet', () => {
    expect(() => applyRouteAccess(route({ config: { access: 'user' } }), {})).toThrow(
      /no 'user' authenticator/,
    );
  });

  it('puts the authenticator in front of every other pre-handler', () => {
    const authenticate = () => Promise.resolve();
    const own = () => Promise.resolve();
    const r = route({ config: { access: 'kiosk' }, preHandler: own });
    applyRouteAccess(r, { kiosk: authenticate });
    expect(r.preHandler).toEqual([authenticate, own]);
  });
});
