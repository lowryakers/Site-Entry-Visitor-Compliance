// Unsubscribing from follow-up email (decision 0023): a page with one button,
// and mail apps' one-click POST. Either stops everything, for good.
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { captureLead, suppressionHash } from '../../src/leads/capture.ts';
import { claimDue } from '../../src/leads/scheduler.ts';
import type { LeadsSettings } from '../../src/leads/settings.ts';
import { unsubscribeToken } from '../../src/leads/unsubscribe.ts';
import { buildServer } from '../../src/server.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';

const ON: LeadsSettings = {
  enabled: true,
  phoneCapture: false,
  retentionDays: 365,
  signingSecret: 'test-signing-secret',
  inboundSecret: null,
  smsEnabled: false,
  providerHandlesKeywords: false,
};

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', leads: ON });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

async function lead() {
  const email = `unsub-${randomUUID().slice(0, 8)}@example.com`;
  await captureLead(db, ON, {
    orgId: await createOrg(db),
    name: 'Ana Ruiz',
    email,
    language: 'en',
    timezone: 'America/Denver',
    company: 'Ruiz Cold Storage',
    contact: null,
  });
  const row = await db
    .selectFrom('growth.leads')
    .selectAll()
    .where('email', '=', email)
    .executeTakeFirstOrThrow();
  return { email, row, url: `/leads/unsubscribe/${unsubscribeToken(ON.signingSecret, email)}` };
}

describe('the unsubscribe page', () => {
  it('shows one button and no script, and changes nothing by being opened', async () => {
    const { url, row } = await lead();
    const res = await app.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(`<form method="post" action="${url}">`);
    expect(res.body).not.toContain('<script');
    const after = await db
      .selectFrom('growth.leads')
      .select('status')
      .where('id', '=', row.id)
      .executeTakeFirstOrThrow();
    expect(after.status).toBe('active');
  });

  it('refuses a link we did not sign', async () => {
    const { url } = await lead();
    const forged = `/leads/unsubscribe/${unsubscribeToken('another-secret', 'x@example.com')}`;
    for (const u of [forged, `${url.slice(0, -2)}AA`, '/leads/unsubscribe/nonsense'])
      expect((await app.inject({ method: 'POST', url: u })).statusCode, u).toBe(404);
  });
});

describe('unsubscribing', () => {
  it('by one-click, from a mail app on another origin: stops every follow-up, claimed ones too', async () => {
    const { url, row, email } = await lead();
    await claimDue(db, new Date(), { only: { leadIds: [row.id] } }); // mid-send
    const res = await app.inject({
      method: 'POST',
      url,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://mail.example',
      },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('You’re unsubscribed');
    const after = await db
      .selectFrom('growth.leads')
      .select(['status', 'stop_reason'])
      .where('id', '=', row.id)
      .executeTakeFirstOrThrow();
    expect(after).toEqual({ status: 'stopped', stop_reason: 'unsubscribed' });
    const touches = await db
      .selectFrom('growth.touches')
      .select('status')
      .where('lead_id', '=', row.id)
      .execute();
    expect(touches.map((t) => t.status)).toEqual(['canceled']);
    const suppressed = await db
      .selectFrom('growth.suppressions')
      .select('reason')
      .where('kind', '=', 'email')
      .where('hash', '=', suppressionHash(email))
      .executeTakeFirst();
    expect(suppressed?.reason).toBe('unsubscribed');
    const events = await db
      .selectFrom('growth.lead_events')
      .select('type')
      .where('lead_id', '=', row.id)
      .execute();
    expect(events.map((e) => e.type)).toEqual(['lead_created', 'unsubscribed', 'stopped']);
  });

  it('is idempotent, and still works after the lead’s data is gone', async () => {
    const { url, row, email } = await lead();
    await db.deleteFrom('growth.leads').where('id', '=', row.id).execute();
    for (let i = 0; i < 2; i++)
      expect((await app.inject({ method: 'POST', url })).statusCode).toBe(200);
    const rows = await db
      .selectFrom('growth.suppressions')
      .select('hash')
      .where('hash', '=', suppressionHash(email))
      .execute();
    expect(rows).toHaveLength(1);
  });
});
