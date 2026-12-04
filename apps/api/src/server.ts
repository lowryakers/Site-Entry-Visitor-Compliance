import Fastify, { type FastifyInstance } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Database } from './db/database.ts';
import { applyRouteAccess, type Authenticators, type RouteAccess } from './http/access.ts';
import { registerErrorHandling } from './http/errors.ts';
import { healthRoutes } from './routes/health.ts';

/** Every route the server answers, with its declared access. Read by the route invariants. */
export interface RouteRecord {
  method: string;
  url: string;
  access: RouteAccess;
}

declare module 'fastify' {
  interface FastifyInstance {
    routeTable: readonly RouteRecord[];
  }
}

export interface ServerDeps {
  db: Database;
  authenticators?: Authenticators;
  logLevel?: string;
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: deps.logLevel ?? 'info',
      redact: ['req.headers.authorization', 'req.headers.cookie'],
    },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  const routeTable: RouteRecord[] = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (route) => {
    const access = applyRouteAccess(route, deps.authenticators ?? {});
    for (const method of [route.method].flat()) {
      routeTable.push({ method, url: route.url, access });
    }
  });
  registerErrorHandling(app);

  await app.register(healthRoutes(deps.db));

  await app.ready();
  return app;
}
