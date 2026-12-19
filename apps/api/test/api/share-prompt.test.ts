// "Tell another plant manager" on On site (decision 0100): owners and admins,
// once the first visitor has signed in, never staff (the demo: unit test), never beside
// the review banner, and "Not now" ends it for the organization.
import { EntryConfig, SharePromptState, SignInResponse } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

const LINK = /^http:\/\/localhost:5173\/signup\?ref=[2-9A-HJKMNP-Z]{8}$/;

let db: Database;
/** The review banner off (the default). */
let app: FastifyInstance;
/** The review banner on, as decision 0064's tests turn it on. */
let withReview: FastifyInstance;

beforeAll(async () => {
  db = runtimeDatabase();
  const common = { db, logLevel: 'silent', allowDraftPacks: true } as const;
  app = await buildServer(common);
  // A clock 30 days on, so a site with 25 check-ins qualifies for the review banner.
  withReview = await buildServer({
    ...common,
    reviewAsk: { url: 'https://www.g2.com/products/entrisa/reviews' },
    now: () => new Date(Date.now() + 30 * 86_400_000),
  });
});
afterAll(async () => {
  await Promise.all([app.close(), withReview.close()]);
  await db.destroy();
  await closeOutbox();
});

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};

const ask = (on: FastifyInstance, cookie: string) =>
  on.inject({ method: 'GET', url: '/api/staff/share-prompt', headers: { cookie } });
const shown = async (cookie: string, on = app) => {
  const res = await ask(on, cookie);
  expect(res.statusCode).toBe(200);
  return SharePromptState.parse(res.json());
};
const answer = (cookie: string, payload: object) =>
  app.inject({
    method: 'POST',
    url: '/api/staff/share-prompt',
    headers: { ...fromOurSite, cookie },
    payload,
    remoteAddress: nextIp(),
  });

async function checkIns(site: SignedUp, n: number) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${site.entryToken}`,
    remoteAddress: nextIp(),
  });
  const guest = typeByKey(EntryConfig.parse(res.json()), 'guest');
  for (let i = 0; i < n; i += 1) {
    const r = await app.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/visits`,
      headers: fromOurSite,
      payload: validSignIn(guest, 'en'),
      remoteAddress: nextIp(),
    });
    expect(SignInResponse.parse(r.json()).outcome).toBe('signed_in');
  }
}

const auditOf = (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['action', 'actor_type', 'data'])
      .where('action', 'like', 'share_prompt.%')
      .orderBy('id')
      .execute(),
  );

describe('who sees it, and when', () => {
  it('waits for the first visitor (Getting Started shows until then)', async () => {
    const site = await signUpAndSignIn(app);
    expect(await shown(site.cookie)).toEqual({ show: false });
    // Nothing to answer before it could show.
    expect((await answer(site.cookie, { action: 'dismissed' })).json()).toEqual({
      recorded: false,
    });
    await checkIns(site, 1);
    const state = await shown(site.cookie);
    expect(state.show).toBe(true);
    if (state.show) expect(state.link).toMatch(LINK);
  });

  it('shows the admin the same link as the owner; staff get 403', async () => {
    const site = await signUpAndSignIn(app);
    await checkIns(site, 1);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    const staffCookie = await staffMemberOf(db, site, 'staff');
    expect(await shown(adminCookie)).toEqual(await shown(site.cookie));
    expect((await ask(app, staffCookie)).statusCode).toBe(403);
    expect((await answer(staffCookie, { action: 'dismissed' })).statusCode).toBe(403);
    expect((await ask(app, '')).statusCode).toBe(401);
  });

  it('gives way to the review banner: one prompt at a time', async () => {
    const site = await signUpAndSignIn(app);
    await checkIns(site, 25);
    const review = await withReview.inject({
      method: 'GET',
      url: '/api/review-ask',
      headers: { cookie: site.cookie },
    });
    expect(review.json()).toMatchObject({ show: true });
    expect(await shown(site.cookie, withReview)).toEqual({ show: false });
    // The admin never sees the review banner, so the prompt is theirs to see.
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await shown(adminCookie, withReview)).show).toBe(true);
    // With the review banner off, the owner sees it.
    expect((await shown(site.cookie)).show).toBe(true);
  });
});

describe('answers, kept per organization', () => {
  it('"Not now" ends it for everyone on the account, counted once', async () => {
    const site = await signUpAndSignIn(app);
    await checkIns(site, 1);
    const orgId = await orgOf(site);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await shown(site.cookie)).show).toBe(true);
    const both = await Promise.all([
      answer(adminCookie, { action: 'dismissed' }),
      answer(adminCookie, { action: 'dismissed' }),
    ]);
    expect(both.map((r) => r.json<{ recorded: boolean }>().recorded).sort()).toEqual([false, true]);
    expect(await shown(site.cookie)).toEqual({ show: false });
    expect(await shown(adminCookie)).toEqual({ show: false });
    expect(await auditOf(orgId)).toEqual([
      { action: 'share_prompt.dismissed', actor_type: 'user', data: {} },
    ]);
  });

  it('records each share click with its channel, and keeps showing', async () => {
    const site = await signUpAndSignIn(app);
    await checkIns(site, 1);
    const orgId = await orgOf(site);
    expect((await shown(site.cookie)).show).toBe(true);
    for (const channel of ['email', 'linkedin', 'copy']) {
      expect((await answer(site.cookie, { action: 'shared', channel })).json()).toEqual({
        recorded: true,
      });
    }
    expect((await answer(site.cookie, { action: 'shared', channel: 'sms' })).statusCode).toBe(400);
    expect((await shown(site.cookie)).show).toBe(true);
    expect(await auditOf(orgId)).toEqual(
      ['email', 'linkedin', 'copy'].map((channel) => ({
        action: 'share_prompt.shared',
        actor_type: 'user',
        data: { channel },
      })),
    );
  });

  it('refuses an answer from another site', async () => {
    const site = await signUpAndSignIn(app);
    const foreign = await app.inject({
      method: 'POST',
      url: '/api/staff/share-prompt',
      headers: { origin: 'https://evil.example', cookie: site.cookie },
      payload: { action: 'dismissed' },
    });
    expect(foreign.statusCode).toBe(403);
  });
});
