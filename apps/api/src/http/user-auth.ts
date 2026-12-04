// The 'user' access level: a signed-in staff member, by the session cookie.
import { sql } from 'kysely';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../db/database.ts';
import { hashToken } from '../domain/tokens.ts';
import type { Authenticator, UserRole } from './access.ts';
import { HttpError } from './http-error.ts';

export const SESSION_COOKIE = 'se_session';

export interface UserContext {
  orgId: string;
  userId: string;
  sessionId: string;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: UserContext;
  }
}

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const signInRequired = () => new HttpError(401, 'unauthorized', 'Sign in required');

export function userAuthenticator(db: Database): Authenticator {
  return async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token || !TOKEN.test(token)) throw signInRequired();
    const { rows } = await sql<{
      org_id: string;
      user_id: string;
      session_id: string;
      role: UserRole;
    }>`
      SELECT * FROM app.resolve_session(${hashToken(token)})`.execute(db);
    const row = rows[0];
    if (!row) throw signInRequired();
    request.user = {
      orgId: row.org_id,
      userId: row.user_id,
      sessionId: row.session_id,
      role: row.role,
    };
  };
}

/** The signed-in user of a request on a 'user' route. Always set by the authenticator. */
export function userOf(request: FastifyRequest): UserContext {
  if (!request.user)
    throw new Error('user context missing: route is not declared with access "user"');
  return request.user;
}
