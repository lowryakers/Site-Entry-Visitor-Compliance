// The one text after sign-up (decision 0023): scheduled only with the flag,
// a number and consent; held to its window; and texts back handled.
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { captureLead, suppressionHash } from '../../src/leads/capture.ts';
import { sendDueTouches } from '../../src/leads/scheduler.ts';
import { leadSender } from '../../src/leads/senders.ts';
import type { LeadsSettings } from '../../src/leads/settings.ts';
import { logLeadTransport } from '../../src/leads/email-transport.ts';
import { MemorySmsProvider } from '../../src/leads/sms/provider.ts';
import { buildServer } from '../../src/server.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';

const ON: LeadsSettings = {
  enabled: true,
  phoneCapture: true,
  retentionDays: 365,
  signingSecret: 'test-signing-secret',
  inboundSecret: null,
  smsEnabled: true,
  providerHandlesKeywords: false,
};
const quiet = { info: () => undefined, error: () => undefined };

let db: Database;
let app: FastifyInstance;
const sms = new MemorySmsProvider();
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', leads: ON, leadsSms: sms });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

/** A distinct, valid, fictional NANP number per test (555-01xx). */
let n = 0;
const phone = () => `+1801555${String(100 + (n++ % 100)).padStart(4, '0')}`;

async function lead(settings: LeadsSettings, contact: { phone: string } | null) {
  const email = `sms-${randomUUID().slice(0, 8)}@example.com`;
  await captureLead(db, settings, {
    orgId: await createOrg(db),
    name: 'José Ruiz',
    email,
    language: 'en',
    timezone: 'America/Denver',
    company: 'Ruiz Cold Storage',
    contact: contact ? { phone: contact.phone, consentVersion: 'draft-0' } : null,
  });
  return db
    .selectFrom('growth.leads')
    .selectAll()
    .where('email', '=', email)
    .executeTakeFirstOrThrow();
}
const touchKeys = async (leadId: string) =>
  (await db.selectFrom('growth.touches').select('key').where('lead_id', '=', leadId).execute()).map(
    (t) => t.key,
  );

describe('scheduling the one text', () => {
  it('only with the flag on, a number and the ticked box', async () => {
    expect(
      await touchKeys((await lead({ ...ON, smsEnabled: false }, { phone: phone() })).id),
    ).toEqual(['V1-E1']);
    expect(await touchKeys((await lead(ON, null)).id)).toEqual(['V1-E1']);
    expect((await touchKeys((await lead(ON, { phone: phone() })).id)).sort()).toEqual([
      'V1-E1',
      'V1-SMS1',
    ]);
  });

  it('never for a number that has said STOP before', async () => {
    const number = phone();
    await db
      .insertInto('growth.suppressions')
      .values({ kind: 'phone', hash: suppressionHash(number), reason: 'sms_stop' })
      .execute();
    expect(await touchKeys((await lead(ON, { phone: number })).id)).toEqual(['V1-E1']);
  });
});

describe('sending it', () => {
  it('goes inside the texting window, folded to ASCII, with the STOP line', async () => {
    const number = phone();
    const { id } = await lead(ON, { phone: number });
    // Tuesday 10:00 in Denver.
    const at = new Date('2026-12-08T17:00:00Z');
    await db.updateTable('growth.touches').set({ due_at: at }).where('lead_id', '=', id).execute();
    await sendDueTouches({
      db,
      settings: ON,
      sender: leadSender({
        email: logLeadTransport(quiet),
        sms,
        publicUrl: 'https://app.entrisa.test',
        signingSecret: ON.signingSecret,
      }),
      log: quiet,
      now: () => at,
      only: { leadIds: [id] },
    });
    const text = sms.sent.find((m) => m.to === number);
    expect(text?.body).toMatch(/^Hi Jose, Lowry at Entrisa\..*Reply STOP to opt out\.$/);
    expect(text?.idempotencyKey).toBe(`${id}:V1-SMS1`);
  });

  it('is held to 9:00 local on a Sunday', async () => {
    const number = phone();
    const { id } = await lead(ON, { phone: number });
    const sunday = new Date('2026-12-13T17:00:00Z');
    await db
      .updateTable('growth.touches')
      .set({ due_at: sunday })
      .where('lead_id', '=', id)
      .execute();
    await sendDueTouches({
      db,
      settings: ON,
      sender: leadSender({
        email: logLeadTransport(quiet),
        sms,
        publicUrl: 'https://app.entrisa.test',
        signingSecret: ON.signingSecret,
      }),
      log: quiet,
      now: () => sunday,
      only: { leadIds: [id] },
    });
    expect(sms.sent.some((m) => m.to === number)).toBe(false);
    const held = await db
      .selectFrom('growth.touches')
      .select(['status', 'next_attempt_at'])
      .where('lead_id', '=', id)
      .where('key', '=', 'V1-SMS1')
      .executeTakeFirstOrThrow();
    expect(held.status).toBe('pending');
    expect(held.next_attempt_at?.toISOString()).toBe('2026-12-14T16:00:00.000Z'); // Mon 9:00 MST
  });
});

describe('texts back', () => {
  const inbound = (body: string, from: string, signed = true) =>
    app.inject({
      method: 'POST',
      url: '/api/leads/sms/inbound',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(signed ? { 'x-test-signature': MemorySmsProvider.SIGNATURE } : {}),
      },
      payload: new URLSearchParams({ From: from, To: '+18015550000', Body: body }).toString(),
    });

  it('are refused unsigned', async () => {
    expect((await inbound('STOP', phone(), false)).statusCode).toBe(403);
  });

  it('STOP suppresses the number and cancels the pending text', async () => {
    const number = phone();
    const { id } = await lead(ON, { phone: number });
    const res = await inbound('Stop', number);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<Response/>');
    const suppressed = await db
      .selectFrom('growth.suppressions')
      .select('reason')
      .where('kind', '=', 'phone')
      .where('hash', '=', suppressionHash(number))
      .executeTakeFirst();
    expect(suppressed?.reason).toBe('sms_stop');
    const text = await db
      .selectFrom('growth.touches')
      .select('status')
      .where('lead_id', '=', id)
      .where('key', '=', 'V1-SMS1')
      .executeTakeFirstOrThrow();
    expect(text.status).toBe('canceled');
  });

  it('HELP gets a short answer, unless the provider answers it itself', async () => {
    const number = phone();
    await lead(ON, { phone: number });
    expect((await inbound('HELP', number)).body).toContain('<Message>Entrisa: questions');
    const quietApp = await buildServer({
      db,
      logLevel: 'silent',
      leads: { ...ON, providerHandlesKeywords: true },
      leadsSms: sms,
    });
    const res = await quietApp.inject({
      method: 'POST',
      url: '/api/leads/sms/inbound',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-test-signature': MemorySmsProvider.SIGNATURE,
      },
      payload: new URLSearchParams({ From: number, Body: 'HELP' }).toString(),
    });
    expect(res.body).toContain('<Response/>');
    await quietApp.close();
  });

  it('anything else is only recorded: no answer, and not the words', async () => {
    const number = phone();
    const { id } = await lead(ON, { phone: number });
    const res = await inbound('Can you call me about the poster?', number);
    expect(res.body).toContain('<Response/>');
    const events = await db
      .selectFrom('growth.lead_events')
      .select(['type', 'channel', 'meta'])
      .where('lead_id', '=', id)
      .where('type', '=', 'replied')
      .execute();
    expect(events).toEqual([{ type: 'replied', channel: 'sms', meta: { characters: 33 } }]);
  });
});
