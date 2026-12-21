// Staff emails (decision 0085): a host alert that does not go through shows a
// red note on Hosts and On site and is emailed to the owners; the owners' weekly
// line; the opt-in daily on-site log; the owner-only settings, audited. No
// email carries a visitor's answer, phone or email.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  EntryConfig,
  SignInResponse,
  SiteContent,
  StaffEmailSettings,
  VisitSummaries,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { queueDueEmails, queueStaffEmails, type Due } from '../../src/domain/staff-emails.ts';
import { dispatchDueEmails, sqlOutbox } from '../../src/email/dispatcher.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { MemoryTransport, type EmailTransport } from '../../src/email/transport.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { BANNED } from '../support/banned-phrases.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
import { TEST_PHONE, typeByKey, validSignIn } from '../support/sign-in.ts';

// The job and the dispatcher work across every organization.
isolatedDatabase('staff_emails');

const PUBLIC_URL = 'http://localhost:5173';
/** Typed into the contractor's free-text question; must never leave in an email. */
const ANSWER = 'ANSWER-SENTINEL-7Q';
/** Each visitor's email is <first name>@visitors.example.net: never in a staff email. */
const VISITOR_DOMAIN = '@visitors.example.net';
const quiet = { error: () => undefined };

let db: Database;
let admin: pg.Client;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const as = (cookie: string, method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { ...fromOurSite, cookie },
    ...(payload ? { payload } : {}),
  });

async function addHost(site: SignedUp, name: string, email: string) {
  const content = SiteContent.parse(
    (await as(site.cookie, 'POST', '/api/staff/hosts', { name, email, language: 'en' })).json(),
  );
  const host = content.hosts.find((h) => h.name === name);
  if (!host) throw new Error('host not added');
  return host;
}

async function signIn(site: SignedUp, hostId: string, firstName: string): Promise<void> {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const contractor = typeByKey(config, 'contractor');
  const base = validSignIn(contractor, 'en', {
    firstName,
    lastName: 'Diaz',
    company: 'Diaz Electric',
    email: `${firstName.toLowerCase()}${VISITOR_DOMAIN}`,
    phone: TEST_PHONE,
  });
  // Every free-text answer carries the marker.
  const answers = Object.fromEntries(
    Object.entries(base.answers).map(([k, v]) => [k, v === 'Line 3' ? ANSWER : v]),
  );
  const request: SignInRequest = { ...base, answers, hostId };
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`not signed in: ${res.body}`);
}

/** A transport that refuses one address, as a provider refuses a bad one. */
function refusing(address: string): EmailTransport & { sent: MemoryTransport['sent'] } {
  const memory = new MemoryTransport();
  return {
    sent: memory.sent,
    send: (email) =>
      email.to === address
        ? Promise.reject(new Error('422: recipient refused'))
        : memory.send(email),
  };
}

/** Runs the real dispatcher until nothing is due, making every retry due at once. */
async function dispatchUntilSettled(transport: EmailTransport) {
  for (let i = 0; i < 8; i++) {
    await admin.query(
      'UPDATE outbound_emails SET next_attempt_at = now() WHERE sent_at IS NULL AND failed_at IS NULL',
    );
    if (!(await dispatchDueEmails(sqlOutbox(db), transport, quiet, 100))) return;
  }
}

/** A site-local time, as an instant: `days` after today's midnight in Denver, plus `time`. */
async function denver(days: number, time: string): Promise<Date> {
  const { rows } = await admin.query<{ at: Date }>(
    `SELECT (date_trunc('day', now() AT TIME ZONE 'America/Denver')
             + make_interval(days => $1) + $2::interval) AT TIME ZONE 'America/Denver' AS at`,
    [days, time],
  );
  return rows[0]?.at ?? new Date(NaN);
}

/** Monday after this one, at `time`, in Denver. */
async function nextMonday(time: string): Promise<Date> {
  const { rows } = await admin.query<{ at: Date }>(
    `SELECT (date_trunc('week', now() AT TIME ZONE 'America/Denver')
             + interval '7 days' + $1::interval) AT TIME ZONE 'America/Denver' AS at`,
    [time],
  );
  return rows[0]?.at ?? new Date(NaN);
}

const queued = async (address: string, template: string) =>
  (await emailsTo(address)).filter((e) => e.template === template);

/** Every email a site's rows queued, rendered in both languages. */
async function everyEmailText(): Promise<string> {
  const { rows } = await admin.query<{ template: string; data: unknown }>(
    // Sent ones were cleared on sending (0003); what is left is what was queued.
    `SELECT template, data FROM outbound_emails WHERE data <> '{}'::jsonb`,
  );
  return rows
    .flatMap((r) =>
      (['en', 'es'] as const).map((l) => {
        const e = renderEmail(r.template, r.data, l);
        return `${e.subject}\n${e.text}`;
      }),
    )
    .join('\n');
}

describe('the settings', () => {
  it('are the owner’s alone, and every change of address is audited with it', async () => {
    const site = await signUpAndSignIn(app);
    expect(
      StaffEmailSettings.parse((await as(site.cookie, 'GET', '/api/staff/email-settings')).json()),
    ).toEqual({ weeklySummary: true, dailyLogTo: null });

    const body = { weeklySummary: true, dailyLogTo: 'Gate@Example.org', language: 'es' };
    for (const role of ['admin', 'staff'] as const) {
      const cookie = await staffMemberOf(db, site, role);
      expect((await as(cookie, 'GET', '/api/staff/email-settings')).statusCode).toBe(403);
      expect((await as(cookie, 'PUT', '/api/staff/email-settings', body)).statusCode).toBe(403);
    }
    expect(
      (
        await as(site.cookie, 'PUT', '/api/staff/email-settings', {
          ...body,
          dailyLogTo: 'not an address',
        })
      ).statusCode,
    ).toBe(400);

    const saved = await as(site.cookie, 'PUT', '/api/staff/email-settings', body);
    expect(saved.json()).toEqual({ weeklySummary: true, dailyLogTo: 'gate@example.org' });
    // The same again changes nothing and writes nothing.
    await as(site.cookie, 'PUT', '/api/staff/email-settings', body);
    await as(site.cookie, 'PUT', '/api/staff/email-settings', {
      ...body,
      dailyLogTo: 'night@example.org',
    });
    await as(site.cookie, 'PUT', '/api/staff/email-settings', { ...body, dailyLogTo: null });

    const { rows } = await admin.query<{ actor_type: string; data: object }>(
      `SELECT a.actor_type, a.data FROM audit_log a JOIN users u ON u.id::text = a.actor_id
        WHERE a.action = 'staff_emails.updated' AND u.email = $1 ORDER BY a.id`,
      [site.email],
    );
    expect(rows).toEqual([
      { actor_type: 'user', data: { dailyLogTo: 'gate@example.org', dailyLogWas: null } },
      {
        actor_type: 'user',
        data: { dailyLogTo: 'night@example.org', dailyLogWas: 'gate@example.org' },
      },
      { actor_type: 'user', data: { dailyLogTo: null, dailyLogWas: 'night@example.org' } },
    ]);
  });
});

describe('a host alert that does not go through', () => {
  it('shows a red note on Hosts and On site, and is emailed to the owners once', async () => {
    const site = await signUpAndSignIn(app, 'Note Foods');
    const bad = `luz-${Date.now()}@example.com`;
    const luz = await addHost(site, 'Luz Ortega', bad);
    const content = SiteContent.parse((await as(site.cookie, 'GET', '/api/staff/content')).json());
    const sam = content.hosts.find((h) => h.name !== 'Luz Ortega');
    if (!sam) throw new Error('owner is not a host');
    await signIn(site, luz.id, 'Rosa');
    await signIn(site, sam.id, 'Tomas');
    const forLuz = 'Rosa Diaz';
    const forSam = 'Tomas Diaz';

    // Before any send: no note.
    const before = SiteContent.parse((await as(site.cookie, 'GET', '/api/staff/content')).json());
    expect(before.hosts.every((h) => !h.alertFailed)).toBe(true);

    const transport = refusing(bad);
    // One refused attempt: the alert is being retried, and the host was not told yet.
    await dispatchDueEmails(sqlOutbox(db), transport, quiet, 100);
    const notes = async () => {
      const hosts = SiteContent.parse(
        (await as(site.cookie, 'GET', '/api/staff/content')).json(),
      ).hosts;
      const onSite = VisitSummaries.parse(
        (await as(site.cookie, 'GET', '/api/staff/on-site')).json(),
      );
      return {
        hosts: Object.fromEntries(hosts.map((h) => [h.name, h.alertFailed])),
        visits: Object.fromEntries(onSite.map((v) => [v.visitorName, v.hostAlertFailed])),
      };
    };
    expect(await notes()).toEqual({
      hosts: { 'Luz Ortega': true, [sam.name]: false },
      visits: { [forLuz]: true, [forSam]: false },
    });

    // Not given up yet: the owners are not emailed.
    await queueStaffEmails(db, PUBLIC_URL, new Date(), quiet);
    expect(await queued(site.email, 'host_alert_failed')).toEqual([]);

    // Given up on after its fifth attempt: the owners are told, once.
    await dispatchUntilSettled(transport);
    expect(await queueStaffEmails(db, PUBLIC_URL, new Date(), quiet)).toMatchObject({
      alertFailed: 1,
    });
    expect(await queueStaffEmails(db, PUBLIC_URL, new Date(), quiet)).toMatchObject({
      alertFailed: 0,
    });
    const [told] = await queued(site.email, 'host_alert_failed');
    if (!told) throw new Error('owner not told');
    for (const language of ['en', 'es'] as const) {
      const email = renderEmail(told.template, told.data, language);
      expect(email.text).toContain(`Luz Ortega (${bad})`);
      expect(email.text).toContain(`${PUBLIC_URL}/app/setup#hosts`);
      expect(email.text).toContain(
        language === 'es' ? 'Configuración, Anfitriones' : 'Setup, Hosts',
      );
    }
    expect(await notes()).toEqual({
      hosts: { 'Luz Ortega': true, [sam.name]: false },
      visits: { [forLuz]: true, [forSam]: false },
    });

    // The address corrected: Hosts is clear; the visit's own alert still was not delivered.
    await as(site.cookie, 'PUT', `/api/staff/hosts/${luz.id}`, {
      name: 'Luz Ortega',
      email: `fixed-${bad}`,
      language: 'en',
    });
    expect((await notes()).hosts['Luz Ortega']).toBe(false);
    expect((await notes()).visits[forLuz]).toBe(true);
  });
});

describe('the weekly line and the daily log', () => {
  it('reach the owners and the chosen address once, at their hour, with nothing a visitor answered', async () => {
    const site = await signUpAndSignIn(app, 'Week Foods');
    const bad = `gone-${Date.now()}@example.com`;
    const gone = await addHost(site, 'Gone Host', bad);
    const content = SiteContent.parse((await as(site.cookie, 'GET', '/api/staff/content')).json());
    const sam = content.hosts.find((h) => h.name !== 'Gone Host');
    if (!sam) throw new Error('owner is not a host');
    await signIn(site, sam.id, 'Rosa');
    await signIn(site, gone.id, 'Tomas');
    await dispatchUntilSettled(refusing(bad));
    const outside = `log-${Date.now()}@outside.example.org`;
    await as(site.cookie, 'PUT', '/api/staff/email-settings', {
      weeklySummary: true,
      dailyLogTo: outside,
      language: 'es',
    });

    // Not the log before 06:00. (The weekly line's 07:00 is checked after the
    // log: on a Sunday, next Monday 06:59 is tomorrow, when the log is due.)
    await queueStaffEmails(db, PUBLIC_URL, await denver(1, '5 hours 59 minutes'), quiet);
    expect(await queued(site.email, 'weekly_summary')).toEqual([]);
    expect(await queued(outside, 'daily_log')).toEqual([]);

    // Tomorrow at 06:30: yesterday's log, once, to the address typed. Two
    // instances that both found it due write it once.
    const morning = await denver(1, '6 hours 30 minutes');
    const { rows: listed } = await admin.query<Due>(
      'SELECT org_id, kind, key, timezone FROM app.staff_emails_due($1)',
      [morning],
    );
    const daily = listed.filter((d) => d.kind === 'daily');
    expect(daily).toHaveLength(1);
    await queueDueEmails(db, PUBLIC_URL, daily, quiet);
    await queueDueEmails(db, PUBLIC_URL, daily, quiet);
    await queueStaffEmails(db, PUBLIC_URL, morning, quiet);
    const logs = await queued(outside, 'daily_log');
    expect(logs).toHaveLength(1);
    expect(logs[0]?.language).toBe('es');
    const log = renderEmail('daily_log', logs[0]?.data, 'es');
    expect(log.subject).toContain('2 visitas');
    expect(log.text).toContain('Rosa Diaz (Diaz Electric)');
    expect(log.text).toContain('anfitrión: Gone Host');
    expect(log.text).toContain('Configuración, Correos');

    // Not before Monday 07:00, and the log still went once.
    await queueStaffEmails(db, PUBLIC_URL, await nextMonday('6 hours 59 minutes'), quiet);
    expect(await queued(site.email, 'weekly_summary')).toEqual([]);
    expect(await queued(outside, 'daily_log')).toHaveLength(1);

    // Monday after this one: last week's line to the owner, once.
    const monday = await nextMonday('7 hours 30 minutes');
    await queueStaffEmails(db, PUBLIC_URL, monday, quiet);
    await queueStaffEmails(db, PUBLIC_URL, monday, quiet);
    const weekly = await queued(site.email, 'weekly_summary');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]?.data).toMatchObject({ signIns: 2, alertsSent: 1, alertsFailed: 1 });
    const en = renderEmail('weekly_summary', weekly[0]?.data, 'en');
    expect(en.text.split('\n\n')[0]).toMatch(
      /^Week Foods, week of .+: 2 sign-ins, 1 host alert sent, 1 failed\.$/,
    );
    expect(en.text).toContain('Turn this weekly email off in Setup, Emails');
    expect(en.text).toContain(`${PUBLIC_URL}/app/setup#emails`);
    expect(renderEmail('weekly_summary', weekly[0]?.data, 'es').text).toContain(
      '2 registros, 1 aviso enviado a anfitriones, 1 fallido.',
    );
    // No day of the week sealed yet: said plainly, in both languages.
    expect(weekly[0]?.data.seals).toEqual([]);
    expect(en.text).toContain('Records seals: no day of this week is sealed yet.');
    expect(renderEmail('weekly_summary', weekly[0]?.data, 'es').text).toContain(
      'Sellos de los registros: ningún día de esta semana tiene sello todavía.',
    );

    // Turned off: the next Monday sends nothing.
    await as(site.cookie, 'PUT', '/api/staff/email-settings', {
      weeklySummary: false,
      dailyLogTo: null,
      language: 'en',
    });
    const { rows } = await admin.query<{ at: Date }>(
      `SELECT $1::timestamptz + interval '7 days' AS at`,
      [monday],
    );
    await queueStaffEmails(db, PUBLIC_URL, rows[0]?.at ?? new Date(NaN), quiet);
    expect(await queued(site.email, 'weekly_summary')).toHaveLength(1);

    // Nothing queued anywhere in this file carries an answer, a phone or a visitor's email.
    const all = await everyEmailText();
    expect(all).toContain('Rosa Diaz');
    expect(all).not.toContain(ANSWER);
    expect(all).not.toContain(TEST_PHONE);
    expect(all).not.toContain(VISITOR_DOMAIN);
    // The copy rules hold for every email queued here (decision 0067, rule 4).
    expect(all).not.toMatch(BANNED);
  });

  it('lists the week’s seven records seals under the line, oldest first, each with its date', async () => {
    const site = await signUpAndSignIn(app, 'Seal Foods');
    const { rows: org } = await admin.query<{ org_id: string }>(
      'SELECT org_id FROM users WHERE email = $1',
      [site.email],
    );
    const orgId = org[0]?.org_id ?? '';
    // This week's seven days, Monday first, as the nightly seal would chain them.
    const { rows: days } = await admin.query<{ day: string }>(
      `SELECT (date_trunc('week', now() AT TIME ZONE 'America/Denver')::date + n)::text AS day
         FROM generate_series(0, 6) AS n ORDER BY n`,
    );
    const hashes: string[] = [];
    let previous: { id: string; hash: string } | null = null;
    for (const [i, { day }] of days.entries()) {
      const hash = (i + 10).toString(16).repeat(64).slice(0, 64);
      const made: { id: string }[] = (
        await admin.query<{ id: string }>(
          `INSERT INTO record_seals (org_id, day, timezone, evidence_rows, digest, previous_seal_id, previous_hash, hash)
         VALUES ($1, $2, 'America/Denver', 0, $3, $4, $5, $3) RETURNING id`,
          [orgId, day, hash, previous?.id ?? null, previous?.hash ?? null],
        )
      ).rows;
      previous = { id: made[0]?.id ?? '', hash };
      hashes.push(hash);
    }

    await queueStaffEmails(db, PUBLIC_URL, await nextMonday('7 hours 30 minutes'), quiet);
    const [weekly] = await queued(site.email, 'weekly_summary');
    expect(weekly?.data.seals).toEqual(days.map(({ day }, i) => ({ day, hash: hashes[i] })));
    for (const language of ['en', 'es'] as const) {
      const text = renderEmail('weekly_summary', weekly?.data, language).text;
      const [line, seals] = text.split('\n\n');
      // The one line first; the seals under it, a heading and seven dated lines.
      expect(line).toContain(language === 'es' ? 'semana del' : 'week of');
      const listed = (seals ?? '').split('\n').slice(1);
      expect(listed).toHaveLength(7);
      const label = new Intl.DateTimeFormat(language, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      listed.forEach((l, i) => {
        expect(l).toBe(
          `- ${label.format(new Date(`${days[i]?.day ?? ''}T00:00:00Z`))}: ${hashes[i] ?? ''}`,
        );
      });
    }
  });

  it('never reads an answer: the module that writes them does not touch visits.answers', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../../src/domain/staff-emails.ts', import.meta.url)),
      'utf8',
    )
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    expect(source).not.toMatch(/answers/);
  });
});
