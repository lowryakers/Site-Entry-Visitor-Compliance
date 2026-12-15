// Signs up a new customer through the API and signs its owner in, the way a
// browser would. Returns what the tests need: the session cookie and QR token.
import { randomUUID } from 'node:crypto';
import { LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken, newToken } from '../../src/domain/tokens.ts';
import { fromOurSite } from './http.ts';
import { latestLinkToken } from './outbox.ts';

let ip = 0;
export const nextIp = () => `10.20.${Math.floor(++ip / 250)}.${ip % 250}`;

export interface SignedUp {
  email: string;
  cookie: string;
  entryToken: string;
}

export async function signUpAndSignIn(
  app: FastifyInstance,
  organizationName = 'Acme Foods',
  packId = 'starter',
): Promise<SignedUp> {
  const email = `owner-${randomUUID().slice(0, 8)}@example.com`;
  const res = await app.inject({
    method: 'POST',
    url: '/api/signup',
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      organizationName,
      locationName: 'Plant 1',
      timezone: 'America/Denver',
      packId,
      setup: 'full',
      name: 'Sam Lee',
      email,
      language: 'en',
      acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
    },
  });
  if (res.statusCode !== 200) throw new Error(`sign-up failed: ${res.body}`);
  const consumed = await app.inject({
    method: 'POST',
    url: '/api/auth/consume',
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { token: await latestLinkToken(email) },
  });
  const setCookie = [consumed.headers['set-cookie']].flat()[0];
  if (consumed.statusCode !== 200 || !setCookie)
    throw new Error(`sign-in failed: ${consumed.body}`);
  const cookie = setCookie.split(';')[0] ?? '';
  const points = await app.inject({
    method: 'GET',
    url: '/api/staff/entry-points',
    headers: { cookie },
  });
  const url = points.json<{ url: string | null }[]>()[0]?.url;
  const entryToken = url ? new URL(url).pathname.split('/').at(-1) : undefined;
  if (!entryToken) throw new Error('no QR link for the new customer');
  return { email, cookie, entryToken };
}

/**
 * A second, plain 'staff' member of the same site, signed in. There is no
 * invitation feature yet, so the user and session are written directly.
 */
export async function staffMemberOf(
  db: Database,
  site: SignedUp,
  role: 'staff' | 'admin' = 'staff',
): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('site session not found');
  const sessionToken = newToken();
  await withTenant(db, orgId, async (tx) => {
    const user = await tx
      .insertInto('users')
      .values({
        org_id: orgId,
        email: `staff-${randomUUID().slice(0, 8)}@example.com`,
        name: 'Pat Staff',
        role,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('sessions')
      .values({
        org_id: orgId,
        user_id: user.id,
        token_hash: hashToken(sessionToken),
        expires_at: new Date(Date.now() + 3_600_000),
      })
      .execute();
  });
  return `se_session=${sessionToken}`;
}
