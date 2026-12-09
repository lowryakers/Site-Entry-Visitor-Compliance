// Capturing a lead at sign-up (decision 0023): after the sign-up commits,
// never a reason for it to fail, and a phone number kept only with consent.
import { LEGAL_VERSIONS } from '@app/shared/legal';
import { SMS_CONSENT } from '@app/shared/leads';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { suppressionHash } from '../../src/leads/capture.ts';
import type { LeadsSettings } from '../../src/leads/settings.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

const ON: LeadsSettings = {
  enabled: true,
  phoneCapture: true,
  retentionDays: 365,
  signingSecret: 'test-signing-secret',
  inboundSecret: null,
  smsEnabled: false,
  providerHandlesKeywords: false,
};

let db: Database;
const servers: FastifyInstance[] = [];
let queued = 0;
async function server(leads?: LeadsSettings): Promise<FastifyInstance> {
  const app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    ...(leads ? { leads } : {}),
    onLeadQueued: () => {
      queued++;
    },
  });
  servers.push(app);
  return app;
}
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  for (const app of servers) await app.close();
  await db.destroy();
  await closeOutbox();
});

const signUp = (app: FastifyInstance, extra: Record<string, unknown> = {}, email?: string) =>
  app.inject({
    method: 'POST',
    url: '/api/signup',
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      organizationName: 'Ruiz Cold Storage',
      locationName: 'Dock 2',
      timezone: 'America/Chicago',
      packId: 'starter',
      setup: 'full',
      name: 'Ana Ruiz',
      email: email ?? `Owner-${randomUUID().slice(0, 8)}@Example.com`,
      language: 'es',
      acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
      ...extra,
    },
  });

const consent = { granted: true, textVersion: SMS_CONSENT.version };
const leadOf = async (email: string) =>
  db
    .selectFrom('growth.leads')
    .selectAll()
    .where('email', '=', email.toLowerCase())
    .executeTakeFirst();
const touchesOf = async (leadId: string) =>
  db
    .selectFrom('growth.touches')
    .select(['key', 'status', 'due_at'])
    .where('lead_id', '=', leadId)
    .execute();
const orgsNamed = async (email: string) =>
  (
    await sql<{
      n: number;
    }>`SELECT count(*)::int AS n FROM app.find_login_accounts(${email})`.execute(db)
  ).rows[0]?.n ?? 0;

describe('with lead follow-up off (the default)', () => {
  it('signs up as before, keeps no lead, and hides the phone field', async () => {
    const app = await server();
    const email = `off-${randomUUID().slice(0, 8)}@example.com`;
    const res = await signUp(app, { phone: '801 555 0123', smsConsent: consent }, email);
    expect(res.statusCode).toBe(200);
    expect(await leadOf(email)).toBeUndefined();
    const config = await app.inject({ method: 'GET', url: '/api/leads/config' });
    expect(config.json()).toEqual({ phoneCapture: false });
  });
});

describe('with lead follow-up on', () => {
  it('keeps the lead and schedules the instant email, at once', async () => {
    const app = await server(ON);
    const email = `On-${randomUUID().slice(0, 8)}@Example.com`;
    const before = queued;
    expect((await signUp(app, {}, email)).statusCode).toBe(200);
    const lead = await leadOf(email);
    expect(lead).toMatchObject({
      email: email.toLowerCase(),
      name: 'Ana Ruiz',
      language: 'es',
      timezone: 'America/Chicago',
      company: 'Ruiz Cold Storage',
      phone_e164: null,
      status: 'active',
    });
    const touches = await touchesOf(lead?.id ?? '');
    expect(touches.map((t) => [t.key, t.status])).toEqual([['V1-E1', 'pending']]);
    expect(Date.now() - (touches[0]?.due_at.getTime() ?? 0)).toBeLessThan(10_000);
    expect(queued).toBe(before + 1);
    const events = await db
      .selectFrom('growth.lead_events')
      .select('type')
      .where('lead_id', '=', lead?.id ?? '')
      .execute();
    expect(events.map((e) => e.type)).toEqual(['lead_created']);
  });

  it('keeps one conversation per person: signing up again with the same address starts nothing new', async () => {
    const app = await server(ON);
    const email = `twice-${randomUUID().slice(0, 8)}@example.com`;
    await signUp(app, {}, email);
    expect((await signUp(app, { organizationName: 'Second Site' }, email)).statusCode).toBe(200);
    // One address, one site and one trial (decision 0033): the second try is sent a sign-in link.
    expect(await orgsNamed(email)).toBe(1);
    const lead = await leadOf(email);
    expect(lead?.company).toBe('Ruiz Cold Storage');
    expect(await touchesOf(lead?.id ?? '')).toHaveLength(1);
  });

  it('never emails an address that unsubscribed before, whatever signs up with it later', async () => {
    const app = await server(ON);
    const email = `gone-${randomUUID().slice(0, 8)}@example.com`;
    await db
      .insertInto('growth.suppressions')
      .values({ kind: 'email', hash: suppressionHash(email), reason: 'unsubscribed' })
      .execute();
    expect((await signUp(app, {}, email)).statusCode).toBe(200);
    const lead = await leadOf(email);
    expect(lead).toMatchObject({ status: 'stopped', stop_reason: 'unsubscribed' });
    expect(await touchesOf(lead?.id ?? '')).toEqual([]);
  });

  it('still signs up when keeping the lead fails', async () => {
    const broken = {
      ...ON,
      get enabled(): boolean {
        throw new Error('lead store unavailable');
      },
    };
    const app = await server(broken);
    const email = `broken-${randomUUID().slice(0, 8)}@example.com`;
    expect((await signUp(app, {}, email)).statusCode).toBe(200);
    expect(await orgsNamed(email)).toBe(1);
  });
});

describe('the optional mobile number', () => {
  it('is offered only when phone capture is switched on', async () => {
    const app = await server(ON);
    expect((await app.inject({ method: 'GET', url: '/api/leads/config' })).json()).toEqual({
      phoneCapture: true,
    });
    const hidden = await server({ ...ON, phoneCapture: false });
    expect((await hidden.inject({ method: 'GET', url: '/api/leads/config' })).json()).toEqual({
      phoneCapture: false,
    });
  });

  it('is kept, in E.164, only with the ticked box', async () => {
    const app = await server(ON);
    const withBox = `box-${randomUUID().slice(0, 8)}@example.com`;
    await signUp(app, { phone: '(801) 555-0123', smsConsent: consent }, withBox);
    expect(await leadOf(withBox)).toMatchObject({
      phone_e164: '+18015550123',
      sms_consent_version: SMS_CONSENT.version,
    });
    expect((await leadOf(withBox))?.sms_consent_at).toBeInstanceOf(Date);

    const noBox = `nobox-${randomUUID().slice(0, 8)}@example.com`;
    expect((await signUp(app, { phone: '801 555 0123' }, noBox)).statusCode).toBe(200);
    expect(await leadOf(noBox)).toMatchObject({ phone_e164: null, sms_consent_at: null });
  });

  it('is stored nowhere while phone capture is off, even with the box ticked', async () => {
    const app = await server({ ...ON, phoneCapture: false });
    const email = `hidden-${randomUUID().slice(0, 8)}@example.com`;
    await signUp(app, { phone: '801 555 0123', smsConsent: consent }, email);
    expect(await leadOf(email)).toMatchObject({ phone_e164: null, sms_consent_at: null });
  });

  it('refuses the box without a number, stale consent wording, or a number we cannot text, and creates nothing', async () => {
    const app = await server(ON);
    for (const extra of [
      { smsConsent: consent },
      { phone: '801 555 0123', smsConsent: { granted: true, textVersion: 'old' } },
      { phone: '+44 20 7946 0958', smsConsent: consent },
      { phone: '123', smsConsent: consent },
    ]) {
      const email = `bad-${randomUUID().slice(0, 8)}@example.com`;
      const res = await signUp(app, extra, email);
      expect(res.statusCode, JSON.stringify(extra)).toBe(400);
      expect(await orgsNamed(email)).toBe(0);
      expect(await leadOf(email)).toBeUndefined();
    }
  });
});
