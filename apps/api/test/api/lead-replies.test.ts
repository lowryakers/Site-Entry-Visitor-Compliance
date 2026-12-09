// A reply to a follow-up stops the follow-ups (decision 0023): only when the
// inbound webhook is switched on, never for an out-of-office, and without
// keeping the reply itself.
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { captureLead } from '../../src/leads/capture.ts';
import type { LeadsSettings } from '../../src/leads/settings.ts';
import { buildServer } from '../../src/server.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';

const SECRET = 'inbound-secret-for-tests-0123456789';
const ON: LeadsSettings = {
  enabled: true,
  phoneCapture: false,
  retentionDays: 365,
  signingSecret: 'test-signing-secret',
  inboundSecret: SECRET,
  smsEnabled: false,
  providerHandlesKeywords: false,
};

let db: Database;
let app: FastifyInstance;
let off: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', leads: ON });
  off = await buildServer({ db, logLevel: 'silent', leads: { ...ON, inboundSecret: null } });
});
afterAll(async () => {
  await app.close();
  await off.close();
  await db.destroy();
});

async function lead() {
  const email = `reply-${randomUUID().slice(0, 8)}@example.com`;
  await captureLead(db, ON, {
    orgId: await createOrg(db),
    name: 'Ana Ruiz',
    email,
    language: 'en',
    timezone: 'America/Denver',
    company: 'Ruiz Cold Storage',
    contact: null,
  });
  return db
    .selectFrom('growth.leads')
    .selectAll()
    .where('email', '=', email)
    .executeTakeFirstOrThrow();
}

const inbound = (server: FastifyInstance, secret: string, payload: object) =>
  server.inject({ method: 'POST', url: `/api/leads/email/inbound/${secret}`, payload });

const stateOf = async (leadId: string) => ({
  lead: await db
    .selectFrom('growth.leads')
    .select(['status', 'stop_reason'])
    .where('id', '=', leadId)
    .executeTakeFirstOrThrow(),
  touches: (
    await db.selectFrom('growth.touches').select('status').where('lead_id', '=', leadId).execute()
  ).map((t) => t.status),
});

describe('the inbound reply webhook', () => {
  it('is not there without LEADS_INBOUND_SECRET, or with the wrong secret, whatever is sent', async () => {
    const { email } = await lead();
    expect((await inbound(off, SECRET, { from: email })).statusCode).toBe(404);
    expect((await inbound(app, 'wrong-secret', { from: email })).statusCode).toBe(404);
    expect((await inbound(app, 'wrong-secret', { nonsense: true })).statusCode).toBe(404);
  });

  it('stops the follow-ups when the lead replies, keeping only a subject snippet', async () => {
    const { id, email } = await lead();
    const subject = 'Re: Quick question about Ruiz Cold Storage — we need COIs from contractors';
    const res = await inbound(app, SECRET, {
      from: `Ana Ruiz <${email.toUpperCase()}>`,
      subject,
      headers: {},
    });
    expect(res.statusCode).toBe(200);
    expect(await stateOf(id)).toEqual({
      lead: { status: 'stopped', stop_reason: 'replied' },
      touches: ['canceled'],
    });
    const replied = await db
      .selectFrom('growth.lead_events')
      .select('meta')
      .where('lead_id', '=', id)
      .where('type', '=', 'replied')
      .executeTakeFirstOrThrow();
    expect(replied.meta).toEqual({ subject: subject.slice(0, 60) });
  });

  it.each([
    [{ 'Auto-Submitted': 'auto-replied' }, 'Re: Quick question'],
    [{ 'X-Autoreply': 'yes' }, 'Re: Quick question'],
    [{}, 'Automatic reply: Quick question'],
    [{}, 'Out of Office: back Monday'],
    [{}, 'Respuesta automática: Una pregunta rápida'],
  ])('ignores a machine reply (%o, "%s")', async (headers, subject) => {
    const { id, email } = await lead();
    expect((await inbound(app, SECRET, { from: email, subject, headers })).statusCode).toBe(200);
    expect((await stateOf(id)).lead.status).toBe('active');
  });

  it('answers the same for an address that is not a lead', async () => {
    const res = await inbound(app, SECRET, { from: 'stranger@example.com', subject: 'Hi' });
    expect(res.statusCode).toBe(200);
  });

  it('never writes its secret to a log', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const logged = await buildServer({ db, leads: ON, logLevel: 'info', logStream: stream });
    await inbound(logged, SECRET, { from: 'stranger@example.com' });
    await logged.close();
    expect(lines.join('')).toContain('/api/leads/email/inbound/[redacted]');
    expect(lines.join('')).not.toContain(SECRET);
  });
});
