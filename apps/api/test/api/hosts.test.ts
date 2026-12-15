import { EntryConfig, SignInResponse, SiteContent, type SignInRequest } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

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

const config = async (site: SignedUp) =>
  EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );

const signIn = (site: SignedUp, payload: SignInRequest) =>
  app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload,
  });

const editHosts = (
  site: { cookie: string },
  method: 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) =>
  app.inject({
    method,
    url,
    headers: { ...fromOurSite, cookie: site.cookie },
    ...(payload ? { payload } : {}),
  });

const alertsTo = async (email: string) =>
  (await emailsTo(email)).filter((e) => e.template.startsWith('visitor_'));

describe('who visitors can ask for', () => {
  it('starts with the owner, so alerts work from the first visitor, and shows names only', async () => {
    const site = await signUpAndSignIn(app);
    const res = await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` });
    const c = EntryConfig.parse(res.json());
    expect(c.site.hosts.map((h) => h.name)).toEqual(['Sam Lee']);
    expect(res.body).not.toContain(site.email);
  });

  it('is managed by owners and admins; removed people disappear from the sign-in', async () => {
    const site = await signUpAndSignIn(app);
    const added = SiteContent.parse(
      (
        await editHosts(site, 'POST', '/api/staff/hosts', {
          name: 'Luz Ortega',
          email: 'Luz@Example.com',
          language: 'es',
        })
      ).json(),
    );
    const luz = added.hosts.find((h) => h.name === 'Luz Ortega');
    expect(luz).toMatchObject({ email: 'luz@example.com', language: 'es' });
    expect(
      (
        await editHosts(site, 'POST', '/api/staff/hosts', {
          name: 'Dup',
          email: 'luz@example.com',
          language: 'en',
        })
      ).statusCode,
    ).toBe(400);
    const staff = await staffMemberOf(db, site);
    expect(
      (
        await editHosts({ cookie: staff }, 'POST', '/api/staff/hosts', {
          name: 'X',
          email: 'x@example.com',
          language: 'en',
        })
      ).statusCode,
    ).toBe(403);

    await editHosts(site, 'DELETE', `/api/staff/hosts/${luz?.id ?? ''}`);
    expect((await config(site)).site.hosts.map((h) => h.name)).toEqual(['Sam Lee']);
  });
});

describe('when a visitor names their host', () => {
  it('the host is emailed in their own language, with what to watch for', async () => {
    const site = await signUpAndSignIn(app, 'Host Foods');
    const content = SiteContent.parse(
      (
        await editHosts(site, 'POST', '/api/staff/hosts', {
          name: 'Luz Ortega',
          email: `luz-${Date.now()}@example.com`,
          language: 'es',
        })
      ).json(),
    );
    const luz = content.hosts.find((h) => h.name === 'Luz Ortega');
    if (!luz) throw new Error('host not added');
    const contractor = typeByKey(await config(site), 'contractor');
    const request = validSignIn(contractor, 'en', {
      firstName: 'Rosa',
      lastName: 'Diaz',
      company: 'Diaz Electric',
    });
    const res = await signIn(site, { ...request, hostId: luz.id });
    const body = SignInResponse.parse(res.json());
    expect(body.outcome).toBe('signed_in');
    if (body.outcome === 'signed_in') expect(body.pass.hostName).toBe('Luz Ortega');

    const [alert] = await alertsTo(luz.email);
    expect(alert?.template).toBe('visitor_arrived');
    expect(alert?.language).toBe('es');
    const email = renderEmail(alert?.template ?? '', alert?.data, 'es');
    expect(email.subject).toBe('Rosa Diaz (Diaz Electric) llegó a Plant 1 y pregunta por usted');
    // No certificate given: the host is told.
    expect(email.text).toContain('No entregó un certificado de seguro.');
    // Nobody else was told.
    expect(await alertsTo(site.email)).toEqual([]);
  });

  it('a visitor stopped by screening brings the host to the gate, without saying why', async () => {
    const site = await signUpAndSignIn(app);
    const c = await config(site);
    const guest = typeByKey(c, 'guest');
    const request = validSignIn(guest, 'en');
    const res = await signIn(site, {
      ...request,
      answers: { ...request.answers, illness: 'yes' },
      hostId: c.site.hosts[0]?.id ?? '',
    });
    expect(SignInResponse.parse(res.json()).outcome).toBe('blocked');
    const [alert] = await alertsTo(site.email);
    expect(alert?.template).toBe('visitor_stopped');
    const email = renderEmail(alert?.template ?? '', alert?.data, 'en');
    expect(email.text).toContain('may be waiting at the entrance');
    expect(JSON.stringify(alert?.data)).not.toMatch(/ill|vomit|fever|diarrh/i);
  });

  it('refuses a host who is not on this site’s list', async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    const bHost = (await config(b)).site.hosts[0]?.id ?? '';
    const request = validSignIn(typeByKey(await config(a), 'driver'), 'en');
    expect((await signIn(a, { ...request, hostId: bHost })).statusCode).toBe(400);
    expect(await alertsTo(b.email)).toEqual([]);
  });

  it('a typed name, at a site that prefers it, is recorded and alerts no one', async () => {
    const site = await signUpAndSignIn(app);
    const request = validSignIn(typeByKey(await config(site), 'driver'), 'en');
    const body = SignInResponse.parse(
      (await signIn(site, { ...request, hostName: 'Dock 4' })).json(),
    );
    if (body.outcome !== 'signed_in') throw new Error('expected signed_in');
    expect(body.pass.hostName).toBe('Dock 4');
    expect(await alertsTo(site.email)).toEqual([]);
  });
});
