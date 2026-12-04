// INVARIANT: no route is reachable unless it says who may call it, and the
// public surface is an explicit, reviewed list.
import type { RouteOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../src/db/database.ts';
import { applyRouteAccess, RouteDeclarationError } from '../../src/http/access.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';

// Everything reachable without signing in: 'public' routes, and 'entry' routes,
// which anyone holding a poster's QR code can call. Adding to either list widens
// what strangers can reach. It changes in review, on purpose.
const UNAUTHENTICATED_ROUTES = {
  // GET /* serves the built web app's files (an asset route; see routes/web.ts).
  public: ['GET /*', 'GET /api/health'],
  entry: [
    'GET /api/entry/:entryToken',
    'GET /api/entry/:entryToken/passes/:passToken',
    'POST /api/entry/:entryToken/passes/:passToken/sign-out',
    'POST /api/entry/:entryToken/visits',
  ],
};

let db: Database;
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  await db.destroy();
});

describe('the server', () => {
  it('exposes exactly the reviewed unauthenticated routes', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const routesWith = (access: string) =>
      app.routeTable
        .filter((r) => r.access === access && r.method !== 'HEAD')
        .map((r) => `${r.method} ${r.url}`)
        .sort();
    expect({ public: routesWith('public'), entry: routesWith('entry') }).toEqual({
      public: [...UNAUTHENTICATED_ROUTES.public].sort(),
      entry: [...UNAUTHENTICATED_ROUTES.entry].sort(),
    });
    await app.close();
  });

  it('rate-limits every unauthenticated route that touches customer data', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const unlimited = app.routeTable
      .filter((r) => r.access === 'entry' && r.method !== 'HEAD' && !r.rateLimited)
      .map((r) => `${r.method} ${r.url}`);
    expect(unlimited).toEqual([]);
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

  it('allows only public routes to serve files instead of JSON', () => {
    expect(() =>
      applyRouteAccess(route({ config: { access: 'entry', asset: true }, schema: {} }), {
        entry: () => Promise.resolve(),
      }),
    ).toThrow(/asset routes must be public/);
    expect(
      applyRouteAccess(route({ config: { access: 'public', asset: true }, schema: {} }), {}),
    ).toBe('public');
  });

  it('puts the authenticator in front of every other pre-handler', () => {
    const authenticate = () => Promise.resolve();
    const own = () => Promise.resolve();
    const r = route({ config: { access: 'entry' }, preHandler: own });
    applyRouteAccess(r, { entry: authenticate });
    expect(r.preHandler).toEqual([authenticate, own]);
  });
});
