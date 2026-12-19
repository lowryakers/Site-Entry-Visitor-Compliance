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
import { runInLocationScope } from '../db/location-scope.ts';
import { HttpError } from './http-error.ts';
import type {} from './user-auth.ts';

export const ROUTE_ACCESS = ['public', 'entry', 'user'] as const;
export type RouteAccess = (typeof ROUTE_ACCESS)[number];

export type UserRole = 'owner' | 'admin' | 'staff';

/**
 * What a person scoped to some locations may do on a 'user' route (decision 0106):
 *
 *   scoped  allowed; they see and change their locations' records alone (the
 *           location_scope policies, migration 0060)
 *   first   kept at the site's first location (scheduling, invites, kiosk,
 *           paper sheets, previous records): allowed when it is one of theirs
 *   all     affects every location (Setup, team, billing, finishing a roll
 *           call): refused unless they have every location
 *
 * Undeclared, a read is 'scoped' and a change is 'all': a new change is
 * refused to a scoped person until someone decides otherwise. People with
 * every location are never affected.
 */
export const LOCATION_RULES = ['scoped', 'first', 'all'] as const;
export type LocationRule = (typeof LOCATION_RULES)[number];

const READS = ['GET', 'HEAD'];
/** The rule a route applies to a request with this method. */
export const locationRuleFor = (declared: LocationRule | undefined, method: string): LocationRule =>
  declared ?? (READS.includes(method) ? 'scoped' : 'all');

export const EVERY_LOCATION_MESSAGE =
  'This applies to every location. Ask an owner, or an admin with all locations.';
export const FIRST_LOCATION_MESSAGE =
  'This is kept at your site’s first location, which is not one of yours. Ask an owner or admin.';

export type Authenticator = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
export type Authenticators = Partial<Record<Exclude<RouteAccess, 'public'>, Authenticator>>;

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
    /** Responds with a file (the web app, a logo), not JSON: exempt from the response-schema rule. */
    file?: true;
    /** For 'user' routes: only these roles may call it. */
    roles?: readonly UserRole[];
    /** For 'user' routes: what a person with some of the locations may do (decision 0106). */
    locations?: LocationRule;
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
  const declared = route.config?.locations;
  if (declared !== undefined && (access !== 'user' || !LOCATION_RULES.includes(declared))) {
    throw new RouteDeclarationError(
      `${label}: locations must be one of ${LOCATION_RULES.join(' | ')}, on a 'user' route`,
    );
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
  const checkLocations =
    access === 'user'
      ? (request: FastifyRequest) => {
          const user = request.user;
          if (!user?.locations) return Promise.resolve();
          const rule = locationRuleFor(declared, request.method);
          if (rule === 'all')
            return Promise.reject(new HttpError(403, 'forbidden', EVERY_LOCATION_MESSAGE));
          if (rule === 'first' && !user.hasFirstLocation)
            return Promise.reject(new HttpError(403, 'forbidden', FIRST_LOCATION_MESSAGE));
          return Promise.resolve();
        }
      : undefined;
  // onRequest: the earliest point, before the body is read or validated, so a
  // caller without access learns nothing about what the route expects.
  const existing = route.onRequest;
  route.onRequest = [
    authenticate,
    ...(checkRole ? [checkRole] : []),
    ...(checkLocations ? [checkLocations] : []),
    ...(existing ? [existing].flat() : []),
  ];
  if (access === 'user') {
    // The handler, and every transaction it opens, sees the person's locations alone.
    const handler = route.handler;
    route.handler = function (this: unknown, request, reply) {
      const user = request.user;
      return runInLocationScope(
        user ? { orgId: user.orgId, locations: user.locations } : undefined,
        () => handler.call(this as never, request, reply),
      );
    };
  }
  return access;
}
