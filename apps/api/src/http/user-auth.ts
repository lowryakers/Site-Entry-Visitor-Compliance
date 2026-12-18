// The 'user' access level: a signed-in staff member, by the session cookie.
import { sql } from 'kysely';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../db/database.ts';
import { userLocations } from '../db/location-scope.ts';
import { hashToken } from '../domain/tokens.ts';
import type { Authenticator, UserRole } from './access.ts';
import { HttpError } from './http-error.ts';

export const SESSION_COOKIE = 'se_session';

export interface UserContext {
  orgId: string;
  userId: string;
  sessionId: string;
  role: UserRole;
  /** The locations this person may see (decision 0097); null for every location. */
  locations: readonly string[] | null;
  /** Whether the site's first location is theirs: scheduling, invites, kiosk, paper sheets. */
  hasFirstLocation: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: UserContext;
  }
}

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const signInRequired = () => new HttpError(401, 'unauthorized', 'Sign in required');

/**
 * `now` is the clock a helper's end is checked against (decision 0074); tests
 * move it. The session lookup also refuses a helper past its end by the
 * database's own clock, so either one ending it is enough.
 */
export function userAuthenticator(db: Database, now: () => Date = () => new Date()): Authenticator {
  return async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token || !TOKEN.test(token)) throw signInRequired();
    const { rows } = await sql<{
      org_id: string;
      user_id: string;
      session_id: string;
      role: UserRole;
      helper_until: Date | null;
    }>`
      SELECT * FROM app.resolve_session(${hashToken(token)})`.execute(db);
    const row = rows[0];
    if (!row) throw signInRequired();
    if (row.helper_until && row.helper_until.getTime() <= now().getTime()) throw signInRequired();
    // Worked out here, once per request, from the database alone (decision 0097).
    const scope = await userLocations(db, {
      orgId: row.org_id,
      userId: row.user_id,
      role: row.role,
      helper: row.helper_until !== null,
    });
    request.user = {
      orgId: row.org_id,
      userId: row.user_id,
      sessionId: row.session_id,
      role: row.role,
      locations: scope.locations,
      hasFirstLocation: scope.hasFirstLocation,
    };
  };
}

/** The signed-in user of a request on a 'user' route. Always set by the authenticator. */
export function userOf(request: FastifyRequest): UserContext {
  if (!request.user)
    throw new Error('user context missing: route is not declared with access "user"');
  return request.user;
}
