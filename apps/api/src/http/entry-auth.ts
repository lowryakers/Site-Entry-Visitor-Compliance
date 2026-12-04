// The 'entry' access level: the token printed in a QR poster's URL (or saved on
// a kiosk tablet) identifies the customer, location and entry point. A revoked
// or unknown token gets the same 404 as a page that does not exist.
import { sql } from 'kysely';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../db/database.ts';
import { hashToken } from '../domain/tokens.ts';
import type { Authenticator } from './access.ts';
import { notFound } from './http-error.ts';

export interface EntryContext {
  orgId: string;
  locationId: string;
  entryPointId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    entry?: EntryContext;
  }
}

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export function entryAuthenticator(db: Database): Authenticator {
  return async (request) => {
    const token = (request.params as { entryToken?: unknown }).entryToken;
    if (typeof token !== 'string' || !TOKEN.test(token)) throw notFound();
    const { rows } = await sql<{ org_id: string; location_id: string; entry_point_id: string }>`
      SELECT * FROM app.resolve_entry_point(${hashToken(token)})`.execute(db);
    const row = rows[0];
    if (!row) throw notFound();
    request.entry = {
      orgId: row.org_id,
      locationId: row.location_id,
      entryPointId: row.entry_point_id,
    };
  };
}

/** The entry context of a request on an 'entry' route. Always set by the authenticator. */
export function entryOf(request: FastifyRequest): EntryContext {
  if (!request.entry)
    throw new Error('entry context missing: route is not declared with access "entry"');
  return request.entry;
}
