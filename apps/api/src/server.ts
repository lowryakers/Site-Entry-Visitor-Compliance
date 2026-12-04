import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Database } from './db/database.ts';
import { applyRouteAccess, type Authenticators, type RouteAccess } from './http/access.ts';
import { entryAuthenticator } from './http/entry-auth.ts';
import { registerErrorHandling } from './http/errors.ts';
import { entryRoutes } from './routes/entry.ts';
import { healthRoutes } from './routes/health.ts';
import { DEFAULT_WEB_ROOT, webRoutes } from './routes/web.ts';

/** Every route the server answers, with its declared access. Read by the route invariants. */
export interface RouteRecord {
  method: string;
  url: string;
  access: RouteAccess;
  rateLimited: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    routeTable: readonly RouteRecord[];
  }
}

export interface ServerDeps {
  db: Database;
  /** Replaces the default authenticators, e.g. to test an access level in isolation. */
  authenticators?: Authenticators;
  logLevel?: string;
  /** Behind the host's proxy, the client IP comes from X-Forwarded-For. */
  trustProxy?: boolean;
  /** The built web app to serve. Defaults to apps/web/dist. */
  webRoot?: string;
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const authenticators: Authenticators = deps.authenticators ?? {
    entry: entryAuthenticator(deps.db),
  };
  const app = Fastify({
    trustProxy: deps.trustProxy ?? false,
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
    const access = applyRouteAccess(route, authenticators);
    for (const method of [route.method].flat()) {
      routeTable.push({
        method,
        url: route.url,
        access,
        rateLimited: route.config?.rateLimit !== undefined,
      });
    }
  });
  registerErrorHandling(app);
  // Limits are opt-in per route (config.rateLimit); in-memory, per instance.
  // Running more than one instance needs a shared store (see docs/architecture.md).
  await app.register(rateLimit, { global: false });

  await app.register(healthRoutes(deps.db));
  await app.register(entryRoutes(deps.db));
  await webRoutes(app, deps.webRoot ?? DEFAULT_WEB_ROOT);

  await app.ready();
  return app;
}
