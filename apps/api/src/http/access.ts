// Every route declares who may call it, and the server refuses to start if one
// does not. Access is enforced here, once, rather than by each handler
// remembering to check.
//
//   public  anyone (health checks, and later the visitor's own sign-in page)
//   entry   a QR poster or kiosk tablet, by the token in its URL. Resolves
//           which customer and location the request is for.
//   user    a signed-in customer user; `roles` narrows it further (e.g. only
//           owners and admins may change what visitors are asked to sign)
//
// A route whose access level has no authenticator registered makes start-up
// fail. Nothing is ever left reachable because its check was not written yet.
import type { FastifyRequest, FastifyReply, RouteOptions } from 'fastify';
import { HttpError } from './http-error.ts';
import type {} from './user-auth.ts';

export const ROUTE_ACCESS = ['public', 'entry', 'user'] as const;
export type RouteAccess = (typeof ROUTE_ACCESS)[number];

export type UserRole = 'owner' | 'admin' | 'staff';

export type Authenticator = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
export type Authenticators = Partial<Record<Exclude<RouteAccess, 'public'>, Authenticator>>;

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
    /** Responds with a file (the web app, a logo), not JSON: exempt from the response-schema rule. */
    file?: true;
    /** For 'user' routes: only these roles may call it. */
    roles?: readonly UserRole[];
    /**
     * A webhook proven by its signature instead of by coming from our site:
     * exempt from the same-origin rule. Reviewed in routes.test.ts.
     */
    signedWebhook?: true;
    /**
     * A form on the public website (entrisa.com) that posts to itself: the
     * website's own origin is accepted as well as the app's (decision 0053).
     * Still refused from any other origin, or with none. Reviewed in routes.test.ts.
     */
    websiteForm?: true;
    /**
     * Sent with no Content-Security-Policy header. Only the temporary video
     * diagnostic page, to tell a CSP problem from anything else. Reviewed in
     * routes.test.ts.
     */
    noContentSecurityPolicy?: true;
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
  if (!route.config?.file && !route.schema?.response) {
    throw new RouteDeclarationError(`${label} must declare a response schema`);
  }
  if (access === 'public') return access;
  const authenticate = authenticators[access];
  if (!authenticate) {
    throw new RouteDeclarationError(
      `${label} needs '${access}' access, but no '${access}' authenticator is registered`,
    );
  }
  const roles = route.config?.roles;
  if (roles && access !== 'user') {
    throw new RouteDeclarationError(`${label}: roles apply only to 'user' routes`);
  }
  const checkRole = roles
    ? (request: FastifyRequest) => {
        const role = request.user?.role;
        if (!role || !roles.includes(role)) {
          return Promise.reject(
            new HttpError(403, 'forbidden', 'Your role cannot do this. Ask an owner or admin.'),
          );
        }
        return Promise.resolve();
      }
    : undefined;
  // onRequest: the earliest point, before the body is read or validated, so a
  // caller without access learns nothing about what the route expects.
  const existing = route.onRequest;
  route.onRequest = [
    authenticate,
    ...(checkRole ? [checkRole] : []),
    ...(existing ? [existing].flat() : []),
  ];
  return access;
}
