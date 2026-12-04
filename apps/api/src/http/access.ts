// Every route declares who may call it, and the server refuses to start if one
// does not. Access is enforced here, once, rather than by each handler
// remembering to check.
//
//   public  anyone (health checks, and later the visitor's own sign-in page)
//   entry   a QR poster or kiosk tablet, by the token in its URL. Resolves
//           which customer and location the request is for.
//   user    a signed-in customer user
//
// A route whose access level has no authenticator registered makes start-up
// fail. Nothing is ever left reachable because its check was not written yet.
import type { FastifyRequest, FastifyReply, RouteOptions } from 'fastify';

export const ROUTE_ACCESS = ['public', 'entry', 'user'] as const;
export type RouteAccess = (typeof ROUTE_ACCESS)[number];

export type Authenticator = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
export type Authenticators = Partial<Record<Exclude<RouteAccess, 'public'>, Authenticator>>;

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
    /** Serves files (the web app), not JSON. Exempt from the response-schema rule; public only. */
    asset?: true;
  }
}

export class RouteDeclarationError extends Error {
  override name = 'RouteDeclarationError';
}

const isAccess = (v: unknown): v is RouteAccess => ROUTE_ACCESS.includes(v as RouteAccess);

/** Checks a route as it is registered and attaches its authenticator. */
export function applyRouteAccess(route: RouteOptions, authenticators: Authenticators): RouteAccess {
  const label = `${String(route.method)} ${route.url}`;
  const access = route.config?.access;
  if (!isAccess(access)) {
    throw new RouteDeclarationError(
      `${label} must declare config.access (${ROUTE_ACCESS.join(' | ')})`,
    );
  }
  if (route.config?.asset) {
    if (access !== 'public')
      throw new RouteDeclarationError(`${label}: asset routes must be public`);
    return access;
  }
  if (!route.schema?.response) {
    throw new RouteDeclarationError(`${label} must declare a response schema`);
  }
  if (access === 'public') return access;
  const authenticate = authenticators[access];
  if (!authenticate) {
    throw new RouteDeclarationError(
      `${label} needs '${access}' access, but no '${access}' authenticator is registered`,
    );
  }
  const existing = route.preHandler;
  route.preHandler = [authenticate, ...(existing ? [existing].flat() : [])];
  return access;
}
