import { SessionInfo, Team, type TeamInvite } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox, emailsTo, latestLinkToken } from '../support/outbox.ts';

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) =>
  app.inject({
    method,
    url,
    headers: { ...fromOurSite, cookie },
    ...(payload ? { payload } : {}),
  });

const newEmail = (who: string) => `${who}-${Math.random().toString(36).slice(2, 8)}@example.com`;

async function invite(
  by: string,
  role: TeamInvite['role'],
  name = 'Pat Lee',
  email = newEmail('pat'),
) {
  const res = await call(by, 'POST', '/api/staff/team', { name, email, role, language: 'en' });
  return { res, email };
}

/** Opens the newest emailed link to this address, as the invited person would. */
async function accept(email: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/consume',
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { token: await latestLinkToken(email) },
  });
  const cookie = [res.headers['set-cookie']].flat()[0]?.split(';')[0];
  if (res.statusCode !== 200 || !cookie) throw new Error(`could not accept: ${res.body}`);
  return cookie;
}

const team = async (site: { cookie: string }) =>
  Team.parse((await call(site.cookie, 'GET', '/api/staff/team')).json());

describe('inviting a coworker', () => {
  it('emails a link that works for 7 days, signs them in with their role, and lists them', async () => {
    const site = await signUpAndSignIn(app, 'Team Foods');
    const { res, email } = await invite(site.cookie, 'staff');
    expect(res.statusCode).toBe(200);
    expect(Team.parse(res.json()).find((m) => m.email === email)).toMatchObject({
      role: 'staff',
      invited: true,
      you: false,
    });

    const [mail] = (await emailsTo(email)).filter((e) => e.template === 'invite_link');
    const rendered = renderEmail('invite_link', mail?.data, 'en');
    expect(rendered.subject).toBe('Sam Lee invited you to Team Foods on Entrisa');
    expect(rendered.text).toContain('It works once, for 7 days.');

    const cookie = await accept(email);
    const me = SessionInfo.parse((await call(cookie, 'GET', '/api/me')).json());
    expect(me.user.role).toBe('staff');
    expect((await team(site)).find((m) => m.email === email)?.invited).toBe(false);

    // Staff can run the site's day, including a roll call, but not manage the team.
    expect((await call(cookie, 'GET', '/api/staff/on-site')).statusCode).toBe(200);
    expect((await call(cookie, 'POST', '/api/staff/roll-calls')).statusCode).toBe(200);
    expect((await call(cookie, 'GET', '/api/staff/team')).statusCode).toBe(403);
    expect((await invite(cookie, 'staff')).res.statusCode).toBe(403);
  });

  it('refuses someone already on the team', async () => {
    const site = await signUpAndSignIn(app);
    expect((await invite(site.cookie, 'staff', 'Self', site.email)).res.statusCode).toBe(400);
  });
});

describe('who can do what', () => {
  it('lets only an owner make, change or remove an owner', async () => {
    const site = await signUpAndSignIn(app);
    const { email: adminEmail } = await invite(site.cookie, 'admin', 'Ada Admin');
    const admin = await accept(adminEmail);
    const owner = (await team(site)).find((m) => m.role === 'owner');

    expect((await invite(admin, 'owner')).res.statusCode).toBe(403);
    expect((await call(admin, 'DELETE', `/api/staff/team/${owner?.id ?? ''}`)).statusCode).toBe(
      403,
    );
    expect(
      (await call(admin, 'PUT', `/api/staff/team/${owner?.id ?? ''}`, { role: 'staff' }))
        .statusCode,
    ).toBe(403);
    // An admin can bring in and manage staff.
    expect((await invite(admin, 'staff')).res.statusCode).toBe(200);
  });

  it('never lets anyone change or remove themselves, so a site always has a manager', async () => {
    const site = await signUpAndSignIn(app);
    const me = (await team(site)).find((m) => m.you);
    expect(
      (await call(site.cookie, 'PUT', `/api/staff/team/${me?.id ?? ''}`, { role: 'staff' }))
        .statusCode,
    ).toBe(400);
    expect((await call(site.cookie, 'DELETE', `/api/staff/team/${me?.id ?? ''}`)).statusCode).toBe(
      400,
    );
  });

  it('keeps each site’s team to itself', async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    const bOwner = (await team(b)).find((m) => m.you);
    expect((await call(a.cookie, 'DELETE', `/api/staff/team/${bOwner?.id ?? ''}`)).statusCode).toBe(
      404,
    );
    expect((await team(a)).map((m) => m.email)).toEqual([a.email]);
  });
});

describe('removing someone', () => {
  it('signs them out at once, and inviting them again brings back the same person', async () => {
    const site = await signUpAndSignIn(app);
    const { email } = await invite(site.cookie, 'staff', 'Rae');
    const cookie = await accept(email);
    const member = (await team(site)).find((m) => m.email === email);

    expect(
      (await call(site.cookie, 'DELETE', `/api/staff/team/${member?.id ?? ''}`)).statusCode,
    ).toBe(200);
    expect((await call(cookie, 'GET', '/api/me')).statusCode).toBe(401);
    expect((await team(site)).some((m) => m.email === email)).toBe(false);

    await invite(site.cookie, 'admin', 'Rae', email);
    const back = (await team(site)).find((m) => m.email === email);
    expect(back).toMatchObject({ id: member?.id, role: 'admin', invited: false });
  });
});
