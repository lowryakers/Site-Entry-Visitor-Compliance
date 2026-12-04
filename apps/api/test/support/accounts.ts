// Signs up a new customer through the API and signs its owner in, the way a
// browser would. Returns what the tests need: the session cookie and QR token.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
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
      packId: 'starter',
      setup: 'full',
      name: 'Sam Lee',
      email,
      language: 'en',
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
