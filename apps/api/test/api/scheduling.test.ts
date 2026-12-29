// Appointment scheduling (decision 0047): the booking page, its two links, the
// dock's schedule, and the visit a booking becomes at check-in. Off by default;
// these tests switch it on through buildServer, except where they prove off.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BookResult,
  DetailsView,
  EntryConfig,
  ManageView,
  ScheduleDay,
  ScheduleSettings,
  SignInResponse,
  SlotDays,
  type BookRequest,
  type ScheduleSettingsUpdate,
} from '@app/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hasCapacity, refusal, siteDate, slotDays, zonedInstant } from '../../src/domain/slots.ts';
import { bookingTokens } from '../../src/domain/scheduling.ts';
import { hashToken, newToken } from '../../src/domain/tokens.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { textToHtml } from '../../src/email/html.ts';
import { buildServer, DEFAULT_PUBLIC_URL } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { slotsAfter } from '../support/slots.ts';
import type pg from 'pg';

const PDF = Buffer.from('%PDF-1.4\n% a bill of lading\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let db: Database;
let app: FastifyInstance;
let admin: pg.Client;

// The nightly purge works across every organization: this file has its own database.
isolatedDatabase('scheduling');

beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    schedulingEnabled: true,
  });
  admin = await adminClient();
});
afterAll(async () => {
  await app.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

// Open every day, all day, no notice: tests pick times freely.
const OPEN_ALWAYS: ScheduleSettingsUpdate = {
  enabled: true,
  doors: 1,
  hours: Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' })),
  minutes: { delivery: 60, pickup: 60, visit: 30 },
  minNoticeMinutes: 0,
  requireApproval: false,
  address: null,
  instructions: null,
};

const req = (
  server: FastifyInstance,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  payload?: object | Buffer,
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> =>
  server.inject({
    method,
    url,
    headers: { ...fromOurSite, ...headers },
    remoteAddress: nextIp(),
    ...(payload === undefined ? {} : { payload }),
  });

async function setUp(
  settings: Partial<ScheduleSettingsUpdate> = {},
  server = app,
): Promise<{ site: SignedUp; page: string; settings: ScheduleSettings }> {
  const site = await signUpAndSignIn(server);
  const res = await req(
    server,
    'PUT',
    '/api/staff/schedule/settings',
    { ...OPEN_ALWAYS, ...settings },
    { cookie: site.cookie },
  );
  if (res.statusCode !== 200) throw new Error(`settings: ${res.body}`);
  const parsed = ScheduleSettings.parse(res.json());
  return { site, page: parsed.bookingUrl.split('/').at(-1) ?? '', settings: parsed };
}

/**
 * A fixed-offset time zone where it is about midday now, so a site there has a
 * slot later today whatever hour the suite runs (in Denver, after about 10:30 PM
 * the first open slot is already tomorrow).
 */
function middayZone(now = new Date()): string {
  const east = 12 - now.getUTCHours(); // hours east of UTC, -11 to 12
  // Etc/GMT names count the other way: Etc/GMT-5 is five hours east.
  return east === 0 ? 'Etc/UTC' : `Etc/GMT${east > 0 ? '-' : '+'}${String(Math.abs(east))}`;
}

/** Moves a signed-up site to where it is midday, and says which zone that is. */
async function moveToMidday(site: SignedUp): Promise<string> {
  const zone = middayZone();
  const res = await admin.query(
    'UPDATE locations SET timezone = $1 WHERE org_id = (SELECT org_id FROM users WHERE email = $2)',
    [zone, site.email],
  );
  if (res.rowCount !== 1) throw new Error('site not moved');
  return zone;
}

const slotList = async (
  page: string,
  kind: 'delivery' | 'pickup' | 'visit' = 'delivery',
  server = app,
) => {
  const res = await req(server, 'GET', `/api/book/${page}/slots?kind=${kind}`);
  if (res.statusCode !== 200) throw new Error(`slots: ${res.body}`);
  return SlotDays.parse(res.json()).days.flatMap((d) => d.slots.map((s) => s.startsAt));
};
/**
 * Open times a test can book: those at least five minutes away. The first open
 * time can start within seconds, and a booking sent after it begins is refused
 * as started. slotList stays the whole list, for what is or is not offered.
 */
const bookable = async (
  page: string,
  kind: 'delivery' | 'pickup' | 'visit' = 'delivery',
  server = app,
) => slotsAfter(await slotList(page, kind, server));

let emailN = 0;
const booking = (startsAt: string, over: Partial<BookRequest> = {}): BookRequest => ({
  kind: 'delivery',
  startsAt,
  name: 'Sam Carrier',
  company: 'Acme Freight',
  email: `booker-${String(++emailN)}-${Date.now()}@example.com`,
  language: 'en',
  ...over,
});
const bookAt = (page: string, body: BookRequest, server = app) =>
  req(server, 'POST', `/api/book/${page}/bookings`, body);
async function booked(page: string, body: BookRequest, server = app): Promise<BookResult> {
  const res = await bookAt(page, body, server);
  if (res.statusCode !== 200) throw new Error(`book: ${res.statusCode} ${res.body}`);
  return BookResult.parse(res.json());
}

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};
/** The booking row behind a code, as the database holds it. */
const rowOf = async (site: SignedUp, code: string) =>
  withTenant(db, await orgOf(site), (tx) =>
    tx
      .selectFrom('bookings')
      .selectAll()
      .where('confirmation_code', '=', code)
      .executeTakeFirstOrThrow(),
  );
/** Moves a booking to start now (for check-in today, whatever the clock says). */
const moveToNow = async (site: SignedUp, code: string, hoursFromNow = 0) =>
  withTenant(db, await orgOf(site), (tx) =>
    tx
      .updateTable('bookings')
      .set({
        starts_at: sql`now() + make_interval(secs => ${hoursFromNow * 3600})`,
        ends_at: sql`now() + make_interval(secs => ${(hoursFromNow + 1) * 3600})`,
      })
      .where('confirmation_code', '=', code)
      .execute(),
  );

const entryConfig = async (site: SignedUp) =>
  EntryConfig.parse((await req(app, 'GET', `/api/entry/${site.entryToken}`)).json());

async function checkIn(
  site: SignedUp,
  extra: { booking?: { token?: string; code?: string }; company?: string; typeKey?: string } = {},
) {
  const config = await entryConfig(site);
  const type = typeByKey(config, extra.typeKey ?? 'driver');
  const body = {
    ...validSignIn(type, 'en', {
      firstName: 'Dale',
      lastName: 'Okafor',
      ...(extra.company ? { company: extra.company } : {}),
    }),
    ...(extra.booking ? { booking: extra.booking } : {}),
  };
  return req(app, 'POST', `/api/entry/${site.entryToken}/visits`, body);
}

const schedule = async (site: SignedUp, date?: string) =>
  ScheduleDay.parse(
    (
      await req(app, 'GET', `/api/staff/schedule${date ? `?date=${date}` : ''}`, undefined, {
        cookie: site.cookie,
      })
    ).json(),
  );

// ── 1. Flags ────────────────────────────────────────────────────────────────

describe('flags', () => {
  it('flag off: every booking route and staff schedule route returns 404', async () => {
    // Real tokens and ids from a site with booking on, on the same database, so
    // the global switch is the only thing that can answer 404.
    const { site, page } = await setUp();
    // The check-in pre-fill answers only for a booking today in the site's
    // zone, so the control below needs a slot that is today.
    const zone = await moveToMidday(site);
    const [first] = await bookable(page);
    if (!first) throw new Error('no slot');
    expect(siteDate(zone, new Date(first)).date).toBe(siteDate(zone, new Date()).date);
    const made = await booked(page, booking(first));
    const upload = (server: FastifyInstance) =>
      server.inject({
        method: 'POST',
        url: `/api/bookings/details/${made.detailsToken}/bol`,
        headers: { ...fromOurSite, 'content-type': 'application/pdf' },
        payload: PDF,
      });
    expect((await upload(app)).statusCode).toBe(200);
    const row = await rowOf(site, made.code);
    const file = await withTenant(db, row.org_id, (tx) =>
      tx
        .selectFrom('booking_files')
        .select('id')
        .where('booking_id', '=', row.id)
        .executeTakeFirstOrThrow(),
    );
    const m = made.manageToken;
    const d = made.detailsToken;
    const calls: [method: 'GET' | 'POST' | 'PUT', url: string, body?: object][] = [
      ['GET', `/api/book/${page}`],
      ['GET', `/api/book/${page}/logo`],
      ['GET', `/api/book/${page}/slots?kind=delivery`],
      ['POST', `/api/book/${page}/bookings`, booking(first)],
      ['GET', `/api/bookings/manage/${m}`],
      ['GET', `/api/bookings/manage/${m}/slots`],
      ['POST', `/api/bookings/manage/${m}/reschedule`, { startsAt: first }],
      ['POST', `/api/bookings/manage/${m}/cancel`],
      ['GET', `/api/bookings/details/${d}`],
      ['PUT', `/api/bookings/details/${d}`, {}],
      ['GET', `/api/entry/${site.entryToken}/bookings/${d}`],
      ['GET', '/api/staff/schedule'],
      ['GET', '/api/staff/schedule/settings'],
      ['PUT', '/api/staff/schedule/settings', OPEN_ALWAYS],
      ['POST', '/api/staff/schedule/settings/new-link'],
      ['POST', `/api/staff/schedule/${row.id}/arrived`],
      ['PUT', `/api/staff/schedule/${row.id}/door`, { door: 1 }],
      ['GET', `/api/staff/booking-files/${file.id}`],
    ];
    const off = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
    for (const [method, url, body] of calls) {
      const res = await req(off, method, url, body, { cookie: site.cookie });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    expect((await upload(off)).statusCode).toBe(404);
    // And the visitor flow and session say nothing of bookings.
    const config = EntryConfig.parse(
      (await req(off, 'GET', `/api/entry/${site.entryToken}`)).json(),
    );
    expect(config.site.bookings).toBe(false);
    const me = (await req(off, 'GET', '/api/me', undefined, { cookie: site.cookie })).json<{
      scheduling: unknown;
    }>();
    expect(me.scheduling).toEqual({ available: false, enabled: false });
    await off.close();

    // The control: with the switch on, the same reads are answered (the logo
    // only where a site has one, and the arrived action, which ends the links,
    // is left out).
    for (const [method, url, body] of calls) {
      if (method !== 'GET' || url.endsWith('/logo')) continue;
      const res = await req(app, method, url, body, { cookie: site.cookie });
      expect(res.statusCode, `on: ${method} ${url}`).toBe(200);
    }
  });

  it('flag off: /book and /bookings are the public 404 page; on, the app shell', async () => {
    const root = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
    const host = { host: new URL(DEFAULT_PUBLIC_URL).host };
    for (const enabled of [false, true]) {
      const server = await buildServer({
        db,
        logLevel: 'silent',
        webRoot: root,
        schedulingEnabled: enabled,
      });
      for (const url of [`/book/${'A'.repeat(32)}`, `/bookings/manage/${'A'.repeat(32)}`]) {
        const res = await server.inject({ method: 'GET', url, headers: host });
        if (enabled) {
          expect(res.statusCode, url).toBe(200);
          expect(res.body, url).toContain('<title>app</title>');
        } else {
          expect(res.statusCode, url).toBe(404);
          expect(res.body, url).toContain('<h1>Page not found</h1>');
        }
      }
      await server.close();
    }
  });

  it('site off: page and booking tokens return 404 with the global flag on', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const result = await booked(page, booking(start ?? ''));
    expect((await req(app, 'GET', `/api/bookings/manage/${result.manageToken}`)).statusCode).toBe(
      200,
    );
    await req(
      app,
      'PUT',
      '/api/staff/schedule/settings',
      { ...OPEN_ALWAYS, enabled: false },
      {
        cookie: site.cookie,
      },
    );
    expect((await req(app, 'GET', `/api/book/${page}`)).statusCode).toBe(404);
    expect((await req(app, 'GET', `/api/bookings/manage/${result.manageToken}`)).statusCode).toBe(
      404,
    );
    expect((await req(app, 'GET', `/api/bookings/details/${result.detailsToken}`)).statusCode).toBe(
      404,
    );
    expect((await entryConfig(site)).site.bookings).toBe(false);
  });
});

// ── 2. Slots and capacity ───────────────────────────────────────────────────

describe('slots and capacity', () => {
  it('capacity: a full start is not offered and cannot be booked', async () => {
    for (const doors of [1, 2]) {
      const { page } = await setUp({ doors });
      const [start] = await bookable(page);
      for (let i = 0; i < doors; i++) await booked(page, booking(start ?? ''));
      expect(await slotList(page), `doors=${String(doors)}`).not.toContain(start);
      const full = await bookAt(page, booking(start ?? ''));
      expect(full.statusCode, `doors=${String(doors)}`).toBe(409);
      expect(full.json()).toMatchObject({
        error: { code: 'slot_taken', message: 'That time was just taken. Pick another.' },
      });
    }
  });

  it('a start beyond the 14-day horizon is refused (book and reschedule)', async () => {
    const { page } = await setUp();
    const today = siteDate('America/Denver', new Date()).date;
    const at = (days: number) => {
      const d = new Date(`${today}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + days);
      const iso = zonedInstant('America/Denver', d.toISOString().slice(0, 10), '08:00');
      if (!iso) throw new Error('no such time');
      return iso.toISOString();
    };
    for (const days of [14, 15, 200]) {
      const res = await bookAt(page, booking(at(days)));
      expect(res.statusCode, `+${String(days)} days`).toBe(409);
      expect(res.json()).toMatchObject({ error: { code: 'slot_unavailable' } });
    }
    // The last day offered still books.
    const last = await booked(page, booking(at(13)));
    const moved = await req(app, 'POST', `/api/bookings/manage/${last.manageToken}/reschedule`, {
      startsAt: at(200),
    });
    expect(moved.statusCode).toBe(409);
    expect(moved.json()).toMatchObject({ error: { code: 'slot_unavailable' } });
  });

  it('a time that has begun is refused as started, not taken (book and reschedule)', async () => {
    const { page } = await setUp();
    // Today's 00:00 at the site has always begun; the site is open from 00:00.
    const begun = zonedInstant(
      'America/Denver',
      siteDate('America/Denver', new Date()).date,
      '00:00',
    );
    if (!begun) throw new Error('no midnight');
    const res = await bookAt(page, booking(begun.toISOString()));
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: {
        code: 'slot_started',
        message: 'That time has already started. Please pick a later time.',
        id: expect.any(String) as string,
      },
    });
    const [later] = await bookable(page);
    const made = await booked(page, booking(later ?? ''));
    const moved = await req(app, 'POST', `/api/bookings/manage/${made.manageToken}/reschedule`, {
      startsAt: begun.toISOString(),
    });
    expect(moved.statusCode).toBe(409);
    expect(moved.json()).toMatchObject({ error: { code: 'slot_started' } });
  });

  it('a refusal says why: begun, outside the rules, or every door held', () => {
    const tz = 'America/Denver';
    const hours = Array.from({ length: 7 }, () => ({ open: '08:00', close: '12:00' }));
    const rules = { timezone: tz, hours, minutes: 60, minNoticeMinutes: 60, doors: 1 };
    const at = (time: string) => zonedInstant(tz, '2027-01-04', time) ?? new Date(NaN);
    // 09:00:05 at the site: 09:00 began five seconds ago.
    const now = new Date(at('09:00').getTime() + 5_000);
    const held = [{ kind: 'delivery' as const, startsAt: at('11:00'), endsAt: at('12:00') }];
    const why = (time: string) => refusal('delivery', at(time), rules, held, now);
    expect(why('08:30')).toBe('started');
    expect(why('09:00')).toBe('started');
    // Within the hour's notice, off the grid, past closing: outside the rules.
    expect(why('10:00')).toBe('unavailable');
    expect(why('10:45')).toBe('unavailable');
    expect(why('11:30')).toBe('unavailable');
    // The one door is held 11:00-12:00.
    expect(why('11:00')).toBe('taken');
    expect(why('10:30')).toBe('taken');
    expect(refusal('delivery', at('10:30'), rules, [], now)).toBe(null);
  });

  it('capacity counts trucks present at once, so staggered bookings leave room', () => {
    const h = (from: string, to: string) => ({
      kind: 'delivery' as const,
      startsAt: new Date(`2027-01-04T${from}:00Z`),
      endsAt: new Date(`2027-01-04T${to}:00Z`),
    });
    const window = (from: string, to: string) =>
      [new Date(`2027-01-04T${from}:00Z`), new Date(`2027-01-04T${to}:00Z`)] as const;
    // doors=2, 8:00-9:00 and 9:00-10:00 never overlap each other: 8:30-9:30 fits.
    const staggered = [h('08:00', '09:00'), h('09:00', '10:00')];
    expect(hasCapacity('delivery', ...window('08:30', '09:30'), staggered, 2)).toBe(true);
    // A third truck from 8:30 makes two present at 8:30: full.
    const three = [...staggered, h('08:30', '09:00')];
    expect(hasCapacity('delivery', ...window('08:30', '09:30'), three, 2)).toBe(false);
    // ...and from 9:15, two present at 9:15 (9:00-10:00 and the new one) with one more.
    const later = [...staggered, h('09:15', '09:45')];
    expect(hasCapacity('delivery', ...window('08:30', '09:30'), later, 2)).toBe(false);
    // One door: any overlap is full; visits never count.
    expect(hasCapacity('delivery', ...window('08:30', '09:30'), staggered, 1)).toBe(false);
    const visits = staggered.map((v) => ({ ...v, kind: 'visit' as const }));
    expect(hasCapacity('delivery', ...window('08:30', '09:30'), visits, 1)).toBe(true);
  });

  it('visits do not use a door', async () => {
    const { page } = await setUp({ doors: 1 });
    const [start] = await bookable(page);
    await booked(page, booking(start ?? ''));
    expect(await slotList(page, 'visit')).toContain(start);
    await booked(page, booking(start ?? '', { kind: 'visit' }));
    await booked(page, booking(start ?? '', { kind: 'visit' }));
    // A pickup shares the delivery's door.
    expect((await bookAt(page, booking(start ?? '', { kind: 'pickup' }))).statusCode).toBe(409);
  });

  it('hours, close time and minimum notice bound the slots', () => {
    const tz = 'America/Denver';
    const hours = [
      null,
      { open: '08:00', close: '10:00' },
      { open: '08:00', close: '10:00' },
      { open: '08:00', close: '10:00' },
      { open: '08:00', close: '10:00' },
      { open: '08:00', close: '10:00' },
      null,
    ];
    // Monday 2027-01-04, 07:00 Denver.
    const now = zonedInstant(tz, '2027-01-04', '07:00') ?? new Date();
    const days = slotDays(
      'delivery',
      { timezone: tz, hours, minutes: 60, minNoticeMinutes: 90, doors: 1 },
      [],
      now,
    );
    const first = days[0];
    // Notice: 08:30 is the first (07:00 + 90 min); close: the last start is 09:00 (ends 10:00).
    expect(first?.date).toBe('2027-01-04');
    expect(first?.slots.map((s) => s.startsAt)).toEqual([
      zonedInstant(tz, '2027-01-04', '08:30')?.toISOString(),
      zonedInstant(tz, '2027-01-04', '09:00')?.toISOString(),
    ]);
    // Closed on the weekend, and two weeks at most.
    expect(days.some((d) => ['2027-01-09', '2027-01-10'].includes(d.date))).toBe(false);
    expect(days.length).toBeLessThanOrEqual(14);
    expect((days.at(-1)?.date ?? '') < '2027-01-18').toBe(true);
  });

  it('slots are correct across a DST change', () => {
    const tz = 'America/Denver';
    const every = Array.from({ length: 7 }, () => ({ open: '08:00', close: '10:00' }));
    const rules = { timezone: tz, hours: every, minutes: 60, minNoticeMinutes: 0, doors: 1 };
    for (const [before, after] of [
      ['2027-03-13', '2027-03-14'],
      ['2027-11-06', '2027-11-07'],
    ] as const) {
      const days = slotDays('delivery', rules, [], new Date(`${before}T07:00:00Z`));
      const on = (date: string) => days.find((d) => d.date === date)?.slots[0]?.startsAt;
      // 08:00 local is a different UTC hour on each side of the change, and always 08:00 local.
      expect(on(before)).not.toBe(undefined);
      expect(new Date(on(before) ?? '').getUTCHours()).not.toBe(
        new Date(on(after) ?? '').getUTCHours(),
      );
      for (const d of [before, after])
        expect(
          new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
          }).format(new Date(on(d) ?? '')),
        ).toBe('08:00');
    }
    // The skipped hour does not exist, so it is never a start.
    expect(zonedInstant(tz, '2027-03-14', '02:30')).toBeNull();
  });
});

// ── 3. Concurrency ──────────────────────────────────────────────────────────

describe('concurrency', () => {
  it('concurrency: 10 parallel bookings for one start with doors=1 give exactly 1 success and 9 slot_taken, doors=2 exactly 2', async () => {
    for (const doors of [1, 2]) {
      const { page } = await setUp({ doors });
      const [start] = await bookable(page);
      const results = await Promise.all(
        Array.from({ length: 10 }, () => bookAt(page, booking(start ?? ''))),
      );
      const codes = results.map((r) => r.statusCode).sort();
      expect(
        codes.filter((c) => c === 200),
        `doors=${String(doors)}`,
      ).toHaveLength(doors);
      expect(
        codes.filter((c) => c === 409),
        `doors=${String(doors)}`,
      ).toHaveLength(10 - doors);
    }
  });
});

describe('a resend (decision 0126)', () => {
  const codesAt = async (site: SignedUp) =>
    (
      await withTenant(db, await orgOf(site), (tx) =>
        tx.selectFrom('bookings').select('confirmation_code').orderBy('created_at').execute(),
      )
    ).map((r) => r.confirmation_code);
  /** A refusal: 409 resend_conflict, and nothing of the booking in it. */
  const conflict = (res: LightMyRequestResponse, label: string) => {
    expect(res.statusCode, `${label}: ${res.body}`).toBe(409);
    expect(res.json<{ error: { code: string } }>().error.code, label).toBe('resend_conflict');
    expect(Object.keys(res.json<object>()), label).toEqual(['error']);
    expect(res.body, label).not.toMatch(/manageToken|detailsToken|checkInUrl/);
  };
  /** A server like `app`, with its own link secret or clock. */
  const another = (over: { bookingLinkSecret?: string; now?: () => Date }) =>
    buildServer({
      db,
      logLevel: 'silent',
      allowDraftPacks: true,
      schedulingEnabled: true,
      ...over,
    });

  // Two doors, so a second booking of the same time would be taken: only the
  // resend key keeps the same booking sent twice to one booking.
  it('two identical bookings sent at once, with one resend key, make one booking; a later resend gets it back', async () => {
    const { site, page } = await setUp({ doors: 2 });
    const [start] = await bookable(page);
    if (!start) throw new Error('no slot');
    const body = booking(start, { resendKey: crypto.randomUUID() });
    const [a, b] = await Promise.all([bookAt(page, body), bookAt(page, body)]);
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([200, 200]);
    const first = BookResult.parse(a.json());
    expect(BookResult.parse(b.json())).toEqual(first);
    // The same key in capitals is the same key.
    const later = await booked(page, { ...body, resendKey: body.resendKey?.toUpperCase() });
    expect(later).toEqual(first);
    expect(await codesAt(site)).toEqual([first.code]);
    // One confirmation email, and the links shown again are the booking's own.
    expect((await emailsTo(body.email)).map((e) => e.template)).toEqual(['booking_confirmed']);
    for (const path of [`manage/${first.manageToken}`, `details/${first.detailsToken}`])
      expect((await req(app, 'GET', `/api/bookings/${path}`)).statusCode, path).toBe(200);
  });

  it('the same key with another email, time, kind, name, company or reference is refused with 409 and no links', async () => {
    const { site, page } = await setUp({ doors: 2 });
    const [start, other] = await bookable(page);
    if (!start || !other) throw new Error('no slots');
    const body = booking(start, { resendKey: crypto.randomUUID(), reference: 'PO-1' });
    const first = await booked(page, body);
    const changes: Partial<BookRequest>[] = [
      { email: `someone-else-${String(Date.now())}@example.com` },
      { startsAt: other },
      { kind: 'pickup' },
      { name: 'Kim Ortega' },
      { company: 'Other Freight' },
      { reference: 'PO-2' },
    ];
    for (const change of changes)
      conflict(await bookAt(page, { ...body, ...change }), JSON.stringify(change));
    // The email's address is matched as the booker types it: case and spaces aside.
    expect(await booked(page, { ...body, email: ` ${body.email.toUpperCase()} ` })).toEqual(first);
    expect(await codesAt(site)).toEqual([first.code]);
  });

  it('the same key 24 hours after the first request is refused with 409, on a fixed clock', async () => {
    const { site, page } = await setUp({ doors: 2 });
    const [start] = await bookable(page);
    if (!start) throw new Error('no slot');
    const body = booking(start, { resendKey: crypto.randomUUID() });
    const first = await booked(page, body);
    const created = (await rowOf(site, first.code)).created_at;
    const at = (ms: number) => () => new Date(new Date(created).getTime() + ms);
    const justInside = await another({ now: at(24 * 3_600_000 - 1000) });
    const after = await another({ now: at(24 * 3_600_000) });
    try {
      expect(await booked(page, body, justInside)).toEqual(first);
      conflict(await bookAt(page, body, after), '24 hours on');
    } finally {
      await justInside.close();
      await after.close();
    }
  });

  it('a key that is not a random (version 4) UUID is refused with 400', async () => {
    const { page } = await setUp({ doors: 2 });
    const [start] = await bookable(page);
    if (!start) throw new Error('no slot');
    for (const resendKey of [
      '00000000-0000-0000-0000-000000000000',
      'ffffffff-ffff-ffff-ffff-ffffffffffff',
      // Version 1, and version 4 with the wrong variant.
      '2f1c6a3e-1d2b-11ef-9a6b-0242ac120002',
      '9b2e7c1a-4f3d-4a8b-c123-0242ac120002',
      'not-a-key',
    ]) {
      const res = await bookAt(page, booking(start, { resendKey }));
      expect(res.statusCode, resendKey).toBe(400);
    }
  });

  it('the links cannot be worked out without the secret: another secret gives other links, and its resend is refused', async () => {
    const key = crypto.randomUUID();
    const id = crypto.randomUUID();
    const one = bookingTokens('first-secret-at-least-32-characters-long', key, id);
    const two = bookingTokens('other-secret-at-least-32-characters-long', key, id);
    expect(two.manageToken).not.toBe(one.manageToken);
    expect(two.detailsToken).not.toBe(one.detailsToken);
    // The same secret, key and booking: the same links.
    expect(bookingTokens('first-secret-at-least-32-characters-long', key, id)).toEqual(one);
    // Not the key alone, as before the secret.
    const { createHmac } = await import('node:crypto');
    const keyOnly = createHmac('sha256', key)
      .update(`booking:manage:${id}`)
      .digest()
      .subarray(0, 24)
      .toString('base64url');
    expect(one.manageToken).not.toBe(keyOnly);

    // A server with another secret cannot show the links of a booking made
    // under this one: it refuses the resend rather than show links that fail.
    const { page } = await setUp({ doors: 2 });
    const [start] = await bookable(page);
    if (!start) throw new Error('no slot');
    const body = booking(start, { resendKey: crypto.randomUUID() });
    const first = await booked(page, body);
    const rotated = await another({ bookingLinkSecret: 'rotated-secret-at-least-32-characters-x' });
    try {
      conflict(await bookAt(page, body, rotated), 'another secret');
    } finally {
      await rotated.close();
    }
    expect(await booked(page, body)).toEqual(first);
  });

  it('the same key at two sites of one organization is a booking at each, never a 500', async () => {
    const { site, page } = await setUp({ doors: 2 });
    const orgId = await orgOf(site);
    // A second site, with its own booking page, as the first's.
    const second = newToken();
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO locations (org_id, name, timezone)
       SELECT org_id, 'Plant 2', timezone FROM locations WHERE org_id = $1 LIMIT 1 RETURNING id`,
      [orgId],
    );
    await admin.query(
      `INSERT INTO booking_settings (org_id, location_id, enabled, doors, hours, minutes,
         min_notice_minutes, require_approval, page_token, page_token_hash)
       SELECT org_id, $2, enabled, doors, hours, minutes, min_notice_minutes, require_approval, $3, $4
         FROM booking_settings WHERE org_id = $1`,
      [orgId, rows[0]?.id, second, hashToken(second)],
    );
    const resendKey = crypto.randomUUID();
    const [start] = await bookable(page);
    const [secondStart] = await bookable(second);
    if (!start || !secondStart) throw new Error('no slots');
    const email = `two-sites-${String(Date.now())}@example.com`;
    const here = await booked(page, booking(start, { resendKey, email }));
    const there = await bookAt(second, booking(secondStart, { resendKey, email }));
    expect(there.statusCode, there.body).toBe(200);
    expect(BookResult.parse(there.json()).code).not.toBe(here.code);
    expect(await codesAt(site)).toHaveLength(2);
  });

  it('a new booking, with its own key, is a booking of its own', async () => {
    const { page } = await setUp({ doors: 2 });
    const [start] = await bookable(page);
    if (!start) throw new Error('no slot');
    const one = await booked(page, booking(start, { resendKey: crypto.randomUUID() }));
    const two = await booked(page, booking(start, { resendKey: crypto.randomUUID() }));
    expect(two.code).not.toBe(one.code);
    expect(two.manageToken).not.toBe(one.manageToken);
  });
});

// ── 4–6. Check-in scenarios ─────────────────────────────────────────────────

describe('check-in', () => {
  it('scenario: details added later', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const result = await booked(page, booking(start ?? ''));
    await moveToNow(site, result.code);
    const details = `/api/bookings/details/${result.detailsToken}`;

    const saved = await req(app, 'PUT', details, {
      driverName: 'Luis Ortega',
      driverPhone: '435 555 0101',
      trailer: 'TR-4821',
    });
    expect(saved.statusCode).toBe(200);
    expect(DetailsView.parse(saved.json())).toMatchObject({
      driverName: 'Luis Ortega',
      driverPhone: '435 555 0101',
      trailer: 'TR-4821',
    });
    // A partial save keeps the others.
    const partial = DetailsView.parse((await req(app, 'PUT', details, { trailer: 'TR-9' })).json());
    expect(partial).toMatchObject({ driverName: 'Luis Ortega', trailer: 'TR-9' });

    const upload = (body: Buffer, type: string) =>
      app.inject({
        method: 'POST',
        url: `${details}/bol`,
        headers: { ...fromOurSite, 'content-type': type },
        payload: body,
        remoteAddress: nextIp(),
      });
    expect((await upload(PNG, 'image/png')).statusCode).toBe(200);
    expect((await upload(PDF, 'application/pdf')).statusCode).toBe(200);
    expect((await upload(SVG, 'application/octet-stream')).statusCode).toBe(400);
    expect(
      (await upload(Buffer.from('<html><script></script></html>'), 'application/octet-stream'))
        .statusCode,
    ).toBe(400);
    expect((await upload(PDF, 'application/pdf')).statusCode).toBe(200);
    const fourth = await upload(PDF, 'application/pdf');
    expect(fourth.statusCode).toBe(400);
    expect(DetailsView.parse((await req(app, 'GET', details)).json()).files).toHaveLength(3);

    // The prefill the visitor flow asks for, then the check-in by token.
    const prefill = await req(
      app,
      'GET',
      `/api/entry/${site.entryToken}/bookings/${result.detailsToken}`,
    );
    expect(prefill.statusCode).toBe(200);
    expect(prefill.json()).toMatchObject({
      code: result.code,
      driverName: 'Luis Ortega',
      trailer: 'TR-9',
    });
    const signIn = await checkIn(site, { booking: { token: result.detailsToken } });
    const body = SignInResponse.parse(signIn.json());
    if (body.outcome !== 'signed_in') throw new Error('not signed in');
    expect(body.booking).toEqual({
      code: result.code,
      startsAt: expect.any(String) as string,
      timezone: 'America/Denver',
    });
    const row = await rowOf(site, result.code);
    expect(row.status).toBe('arrived');
    expect(row.visit_id).not.toBeNull();
    expect(row.arrived_at).not.toBeNull();
  });

  it('scenario: details never added', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    // Attached by company alone.
    const a = await booked(page, booking(start ?? '', { company: 'Ridge  Logistics' }));
    await moveToNow(site, a.code);
    const byCompany = SignInResponse.parse(
      (await checkIn(site, { company: ' ridge logistics ' })).json(),
    );
    // A name alone attaches it but never gives the code back.
    expect(byCompany.outcome === 'signed_in' && byCompany.booking).toEqual({
      code: null,
      startsAt: expect.any(String) as string,
      timezone: 'America/Denver',
    });
    expect((await rowOf(site, a.code)).status).toBe('arrived');

    // Attached by the typed code, whatever company is typed.
    const b = await booked(page, booking(start ?? '', { kind: 'visit', company: 'North Supply' }));
    await moveToNow(site, b.code);
    const byCode = SignInResponse.parse(
      (
        await checkIn(site, { booking: { code: b.code.toLowerCase() }, company: 'Somebody Else' })
      ).json(),
    );
    expect(byCode.outcome === 'signed_in' && byCode.booking?.code).toBe(b.code);

    // A code that matches nothing: signed in, nothing attached.
    const c = await booked(page, booking(start ?? '', { kind: 'visit', company: 'West Co' }));
    await moveToNow(site, c.code);
    const none = SignInResponse.parse(
      (await checkIn(site, { booking: { code: 'ZZZZZZ' }, company: 'Nobody Inc' })).json(),
    );
    expect(none.outcome).toBe('signed_in');
    expect(none.outcome === 'signed_in' && none.booking).toBeNull();
    expect((await rowOf(site, c.code)).status).toBe('booked');

    // A blocked screening attaches nothing: any type with a question that stops entry.
    const config = await entryConfig(site);
    for (const type of config.visitorTypes) {
      for (const q of type.questions) {
        if (q.type !== 'yes_no' || !q.allowedAnswer) continue;
        const base = validSignIn(type, 'en', {
          firstName: 'Bo',
          lastName: 'Lee',
          company: 'West Co',
        });
        const answers = { ...base.answers, [q.key]: q.allowedAnswer === 'no' ? 'yes' : 'no' };
        const blocked = SignInResponse.parse(
          (
            await req(app, 'POST', `/api/entry/${site.entryToken}/visits`, { ...base, answers })
          ).json(),
        );
        expect(blocked.outcome).toBe('blocked');
        expect((await rowOf(site, c.code)).status).toBe('booked');
      }
    }
  });
});

describe('company match', () => {
  it('company match: no code returned, outside the window or ambiguous attaches nothing', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const named = async (company: string) => {
      const res = SignInResponse.parse((await checkIn(site, { company })).json());
      if (res.outcome !== 'signed_in') throw new Error(res.outcome);
      return res.booking;
    };

    // Outside 2 hours before to 3 hours after now: nothing attached.
    const late = await booked(page, booking(start ?? '', { kind: 'visit', company: 'Late Co' }));
    await moveToNow(site, late.code, 3.5);
    const early = await booked(page, booking(start ?? '', { kind: 'visit', company: 'Early Co' }));
    await moveToNow(site, early.code, -2.5);
    expect(await named('Late Co')).toBeNull();
    expect(await named('Early Co')).toBeNull();
    expect((await rowOf(site, late.code)).status).toBe('booked');
    expect((await rowOf(site, early.code)).status).toBe('booked');

    // Two open bookings for one company in the window: ambiguous, nothing attached.
    const one = await booked(page, booking(start ?? '', { kind: 'visit', company: 'Twin Co' }));
    const two = await booked(page, booking(start ?? '', { kind: 'visit', company: 'Twin Co' }));
    await moveToNow(site, one.code, -1);
    await moveToNow(site, two.code, 2);
    expect(await named('Twin Co')).toBeNull();
    expect((await rowOf(site, one.code)).status).toBe('booked');
    expect((await rowOf(site, two.code)).status).toBe('booked');

    // Exactly one, inside the window (edge of the 3 hours after): attached, no code.
    const solo = await booked(page, booking(start ?? '', { kind: 'visit', company: 'Solo Co' }));
    await moveToNow(site, solo.code, 2.9);
    const got = await named('solo  co');
    expect(got).toEqual({
      code: null,
      startsAt: expect.any(String) as string,
      timezone: 'America/Denver',
    });
    expect(JSON.stringify(got)).not.toContain(solo.code);
    expect((await rowOf(site, solo.code)).status).toBe('arrived');
  });
});

describe('existing rules', () => {
  it('existing rules still apply on an attached check-in', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const result = await booked(page, booking(start ?? '', { kind: 'visit' }));
    await moveToNow(site, result.code);
    const config = await entryConfig(site);
    const withToken = { booking: { token: result.detailsToken } };

    // Screening that stops entry still stops it: blocked, nothing attached.
    const guest = typeByKey(config, 'guest');
    const illness = guest.questions.find((q) => q.key === 'illness');
    const base = validSignIn(guest, 'en', { firstName: 'Bo', lastName: 'Lee' });
    const blocked = SignInResponse.parse(
      (
        await req(app, 'POST', `/api/entry/${site.entryToken}/visits`, {
          ...base,
          ...withToken,
          answers: { ...base.answers, [illness?.key ?? 'illness']: 'yes' },
        })
      ).json(),
    );
    expect(blocked.outcome).toBe('blocked');
    expect((await rowOf(site, result.code)).status).toBe('booked');

    // Agreements still have to be signed.
    const unsigned = await req(app, 'POST', `/api/entry/${site.entryToken}/visits`, {
      ...base,
      ...withToken,
      signatures: [],
    });
    expect(unsigned.statusCode).toBe(400);
    expect((await rowOf(site, result.code)).status).toBe('booked');

    // A required document still blocks where the site says so.
    await req(
      app,
      'PUT',
      '/api/staff/settings',
      { expiredDocuments: 'block', retentionYears: 2 },
      {
        cookie: site.cookie,
      },
    );
    const contractor = typeByKey(config, 'contractor');
    const noDoc = SignInResponse.parse(
      (
        await req(app, 'POST', `/api/entry/${site.entryToken}/visits`, {
          ...validSignIn(contractor, 'en', { firstName: 'Cy', lastName: 'Ray' }),
          ...withToken,
        })
      ).json(),
    );
    expect(noDoc.outcome).toBe('blocked');
    expect((await rowOf(site, result.code)).status).toBe('booked');

    // And with every rule met, the same token attaches.
    const ok = SignInResponse.parse(
      (
        await req(app, 'POST', `/api/entry/${site.entryToken}/visits`, { ...base, ...withToken })
      ).json(),
    );
    expect(ok.outcome === 'signed_in' && ok.booking?.code).toBe(result.code);
  });
});

// ── 7. Tokens ───────────────────────────────────────────────────────────────

describe('tokens', () => {
  it('tokens: the details token can be forwarded but cannot cancel or reschedule; the manage token can', async () => {
    const { page } = await setUp();
    const starts = await bookable(page);
    const result = await booked(page, booking(starts[0] ?? ''));
    const d = result.detailsToken;
    const m = result.manageToken;
    // The details token opens no booker power and shows no booker email.
    expect((await req(app, 'POST', `/api/bookings/manage/${d}/cancel`)).statusCode).toBe(404);
    expect(
      (await req(app, 'POST', `/api/bookings/manage/${d}/reschedule`, { startsAt: starts[2] }))
        .statusCode,
    ).toBe(404);
    expect((await req(app, 'GET', `/api/bookings/manage/${d}`)).statusCode).toBe(404);
    const details = await req(app, 'GET', `/api/bookings/details/${d}`);
    expect(details.body).not.toContain(result.email);
    // A manage token is not a details token either.
    expect(
      (await req(app, 'PUT', `/api/bookings/details/${m}`, { trailer: 'X1' })).statusCode,
    ).toBe(404);
    // The manage token can move it and cancel it.
    const moved = await req(app, 'POST', `/api/bookings/manage/${m}/reschedule`, {
      startsAt: starts[2],
    });
    expect(moved.statusCode).toBe(200);
    expect(ManageView.parse(moved.json()).startsAt).toBe(starts[2]);
    const canceled = await req(app, 'POST', `/api/bookings/manage/${m}/cancel`);
    expect(canceled.statusCode).toBe(200);
    expect(ManageView.parse(canceled.json()).status).toBe('canceled');
  });

  it('tokens stop working after arrival, cancel, no-show and 12h after the slot', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const open = async (r: BookResult) => [
      (await req(app, 'GET', `/api/bookings/manage/${r.manageToken}`)).statusCode,
      (await req(app, 'GET', `/api/bookings/details/${r.detailsToken}`)).statusCode,
    ];
    const make = () => booked(page, booking(start ?? '', { kind: 'visit' }));

    const arrived = await make();
    await moveToNow(site, arrived.code);
    await checkIn(site, { booking: { token: arrived.detailsToken } });
    expect(await open(arrived)).toEqual([404, 404]);

    const canceled = await make();
    await req(app, 'POST', `/api/bookings/manage/${canceled.manageToken}/cancel`);
    expect(await open(canceled)).toEqual([404, 404]);

    const noShow = await make();
    const id = (await rowOf(site, noShow.code)).id;
    await req(app, 'POST', `/api/staff/schedule/${id}/no-show`, undefined, { cookie: site.cookie });
    expect(await open(noShow)).toEqual([404, 404]);

    const late = await make();
    expect(await open(late)).toEqual([200, 200]);
    await moveToNow(site, late.code, -13);
    expect(await open(late)).toEqual([404, 404]);
  });

  it('only token hashes are stored', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const result = await booked(page, booking(start ?? ''));
    const row = await rowOf(site, result.code);
    const dump = JSON.stringify(row);
    expect(dump).not.toContain(result.manageToken);
    expect(dump).not.toContain(result.detailsToken);
    expect(row.manage_token_hash).toBe(hashToken(result.manageToken));
    expect(row.details_token_hash).toBe(hashToken(result.detailsToken));
  });

  it("a booking from another site's token is not reachable", async () => {
    const a = await setUp();
    const b = await setUp();
    const [start] = await bookable(a.page);
    const result = await booked(a.page, booking(start ?? ''));
    await moveToNow(a.site, result.code);
    // Another org's QR code cannot pre-fill or attach this booking.
    expect(
      (await req(app, 'GET', `/api/entry/${b.site.entryToken}/bookings/${result.detailsToken}`))
        .statusCode,
    ).toBe(404);
    const other = SignInResponse.parse(
      (await checkIn(b.site, { booking: { token: result.detailsToken } })).json(),
    );
    expect(other.outcome === 'signed_in' && other.booking).toBeNull();
    expect((await rowOf(a.site, result.code)).status).toBe('booked');
    // Another location of the same org cannot either.
    const orgId = await orgOf(a.site);
    const otherEntry = await withTenant(db, orgId, async (tx) => {
      const loc = await tx
        .insertInto('locations')
        .values({ org_id: orgId, name: 'Second plant', timezone: 'America/Denver' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const token = 'second' + 'B'.repeat(26);
      await tx
        .insertInto('entry_points')
        .values({
          org_id: orgId,
          location_id: loc.id,
          kind: 'qr',
          label: 'Gate',
          token,
          token_hash: hashToken(token),
        })
        .execute();
      return token;
    });
    expect(
      (await req(app, 'GET', `/api/entry/${otherEntry}/bookings/${result.detailsToken}`))
        .statusCode,
    ).toBe(404);
  });
});

// ── 8. Rate limits ──────────────────────────────────────────────────────────

describe('rate limits', () => {
  it('per-email limit holds under 8 parallel bookings', async () => {
    const { page } = await setUp({ doors: 10 });
    const starts = (await bookable(page)).slice(0, 8);
    const email = `parallel-${String(Date.now())}@example.com`;
    const codes = (await Promise.all(starts.map((s) => bookAt(page, booking(s, { email }))))).map(
      (r) => r.statusCode,
    );
    expect(codes.filter((c) => c === 200)).toHaveLength(3);
    expect(codes.filter((c) => c === 429)).toHaveLength(5);
  });

  it('5 parallel bill-of-lading uploads to one booking store exactly 3', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const made = await booked(page, booking(start ?? ''));
    const codes = (
      await Promise.all(
        Array.from({ length: 5 }, () =>
          app.inject({
            method: 'POST',
            url: `/api/bookings/details/${made.detailsToken}/bol`,
            headers: { ...fromOurSite, 'content-type': 'application/pdf' },
            remoteAddress: nextIp(),
            payload: PDF,
          }),
        ),
      )
    ).map((r) => r.statusCode);
    expect(codes.filter((c) => c === 200)).toHaveLength(3);
    const row = await rowOf(site, made.code);
    const stored = await withTenant(db, row.org_id, (tx) =>
      tx
        .selectFrom('booking_files')
        .select((e) => e.fn.countAll<string>().as('n'))
        .where('booking_id', '=', row.id)
        .executeTakeFirstOrThrow(),
    );
    expect(Number(stored.n)).toBe(3);
  });

  it('rate limits: per IP, per email, and the daily upload cap counts bills of lading', async () => {
    const { page } = await setUp({ doors: 50 });
    const [start] = await bookable(page);
    // Per IP: 10 bookings a minute, the 11th is 429.
    const ip = '10.99.1.1';
    const fromOneIp = (n: number) =>
      app.inject({
        method: 'POST',
        url: `/api/book/${page}/bookings`,
        headers: fromOurSite,
        remoteAddress: ip,
        payload: booking(start ?? '', { email: `ip-${String(n)}-${Date.now()}@example.com` }),
      });
    for (let i = 0; i < 10; i++) expect((await fromOneIp(i)).statusCode).toBe(200);
    expect((await fromOneIp(10)).statusCode).toBe(429);
    // Per email: the 4th in an hour is 429 rate_limited, with the usual message.
    const email = `same-${Date.now()}@example.com`;
    for (let i = 0; i < 3; i++) await booked(page, booking(start ?? '', { email }));
    const fourth = await bookAt(page, booking(start ?? '', { email }));
    expect(fourth.statusCode).toBe(429);
    expect(fourth.json()).toEqual({
      error: {
        code: 'rate_limited',
        message: 'Too many requests. Wait a moment and try again.',
        id: expect.any(String) as string,
      },
    });
    // Per IP on the details routes too.
    const r = await booked(page, booking(start ?? ''));
    const detailsIp = '10.99.1.2';
    let last = 0;
    for (let i = 0; i < 61; i++)
      last = (
        await app.inject({
          method: 'GET',
          url: `/api/bookings/details/${r.detailsToken}`,
          remoteAddress: detailsIp,
        })
      ).statusCode;
    expect(last).toBe(429);
    // The daily upload cap counts bills of lading.
    const capped = await buildServer({
      db,
      logLevel: 'silent',
      allowDraftPacks: true,
      schedulingEnabled: true,
      documentsMaxPerDay: 1,
    });
    const s2 = await setUp({}, capped);
    const [t2] = await bookable(s2.page, 'delivery', capped);
    const one = await booked(s2.page, booking(t2 ?? ''), capped);
    const bol = () =>
      capped.inject({
        method: 'POST',
        url: `/api/bookings/details/${one.detailsToken}/bol`,
        headers: { ...fromOurSite, 'content-type': 'application/pdf' },
        payload: PDF,
        remoteAddress: nextIp(),
      });
    expect((await bol()).statusCode).toBe(200);
    const over = await bol();
    expect(over.statusCode).toBe(429);
    expect(over.json()).toMatchObject({ error: { code: 'too_many_uploads' } });
    await capped.close();
  });
});

// ── 9. Names and emails ─────────────────────────────────────────────────────

describe('names and emails', () => {
  it('names, company, reference, driver name and trailer refuse web addresses', async () => {
    const { page } = await setUp();
    const [start] = await bookable(page);
    for (const over of [
      { name: 'www.evil.example' },
      { company: 'Visit https://evil.example' },
      { reference: 'evil.example/po' },
    ]) {
      const res = await bookAt(page, booking(start ?? '', over));
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(res.body).toContain("Names can't contain web addresses.");
    }
    const r = await booked(page, booking(start ?? ''));
    for (const over of [{ driverName: 'https://evil.example' }, { trailer: 'www.evil.example' }]) {
      const res = await req(app, 'PUT', `/api/bookings/details/${r.detailsToken}`, over);
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(res.body).toContain("Names can't contain web addresses.");
    }
    expect(
      (await req(app, 'PUT', `/api/bookings/details/${r.detailsToken}`, { driverPhone: '12345' }))
        .statusCode,
    ).toBe(400);
  });

  it('booking emails link only to our origin', () => {
    const rendered = renderEmail(
      'booking_confirmed',
      {
        change: 'confirmed',
        kind: 'delivery',
        when: 'Dec 14, 2026, 10:30 AM MST',
        organizationName: 'Acme',
        locationName: 'Plant 1',
        address: null,
        instructions: null,
        code: 'K7M2QX',
        reference: 'see https://evil.example',
        detailsLink: `${DEFAULT_PUBLIC_URL}/bookings/details/${'D'.repeat(32)}`,
        manageLink: `${DEFAULT_PUBLIC_URL}/bookings/manage/${'M'.repeat(32)}`,
        canceledBy: null,
      },
      'en',
    );
    const html = textToHtml(rendered.text, DEFAULT_PUBLIC_URL);
    expect(html).not.toMatch(/<a [^>]*evil\.example/);
    expect(html).toContain('https://evil.example');
    expect(html).toContain(`<a href="${DEFAULT_PUBLIC_URL}/bookings/details/`);
    expect(html).toContain(`<a href="${DEFAULT_PUBLIC_URL}/bookings/manage/`);
  });
});

// ── 10. Isolation ───────────────────────────────────────────────────────────

describe('isolation', () => {
  it("RLS isolation: org A's staff never see or act on org B's bookings", async () => {
    const a = await setUp();
    const b = await setUp();
    const [start] = await bookable(b.page);
    const result = await booked(b.page, booking(start ?? ''));
    const bId = (await rowOf(b.site, result.code)).id;
    expect((await schedule(a.site)).bookings.map((x) => x.id)).not.toContain(bId);
    for (const action of ['arrived', 'no-show', 'cancel', 'approve', 'decline'])
      expect(
        (
          await req(app, 'POST', `/api/staff/schedule/${bId}/${action}`, undefined, {
            cookie: a.site.cookie,
          })
        ).statusCode,
        action,
      ).toBe(404);
    expect(
      (
        await req(
          app,
          'PUT',
          `/api/staff/schedule/${bId}/door`,
          { door: 1 },
          { cookie: a.site.cookie },
        )
      ).statusCode,
    ).toBe(404);
    expect((await rowOf(b.site, result.code)).status).toBe('booked');
  });
});

// ── 11. Staff actions ───────────────────────────────────────────────────────

describe('staff', () => {
  it('staff actions', async () => {
    const { site, page } = await setUp({ doors: 2 });
    const starts = await bookable(page);
    const act = async (id: string, action: string) =>
      req(app, 'POST', `/api/staff/schedule/${id}/${action}`, undefined, { cookie: site.cookie });
    const make = async (i: number) => {
      const r = await booked(page, booking(starts[i] ?? ''));
      return { r, id: (await rowOf(site, r.code)).id };
    };
    // A plain staff member runs the dock too.
    const staffCookie = await staffMemberOf(db, site);
    const one = await make(0);
    expect(
      (
        await req(app, 'POST', `/api/staff/schedule/${one.id}/arrived`, undefined, {
          cookie: staffCookie,
        })
      ).statusCode,
    ).toBe(200);
    expect((await rowOf(site, one.r.code)).status).toBe('arrived');
    const two = await make(1);
    expect((await act(two.id, 'no-show')).statusCode).toBe(200);
    expect((await rowOf(site, two.r.code)).status).toBe('no_show');
    const three = await make(2);
    expect((await act(three.id, 'cancel')).statusCode).toBe(200);
    const row3 = await rowOf(site, three.r.code);
    expect([row3.status, row3.canceled_by]).toEqual(['canceled', 'staff']);
    expect((await emailsTo(three.r.email)).map((e) => e.template)).toContain('booking_canceled');
    // Approve and decline only a request; a request holds capacity.
    expect((await act(three.id, 'approve')).statusCode).toBe(400);
    const approval = await setUp({ doors: 1, requireApproval: true });
    const [t] = await bookable(approval.page);
    const asked = await booked(approval.page, booking(t ?? ''));
    expect(asked.status).toBe('requested');
    expect(await slotList(approval.page)).not.toContain(t);
    const askedId = (await rowOf(approval.site, asked.code)).id;
    const actOn = (id: string, action: string) =>
      req(app, 'POST', `/api/staff/schedule/${id}/${action}`, undefined, {
        cookie: approval.site.cookie,
      });
    expect((await actOn(askedId, 'approve')).statusCode).toBe(200);
    expect((await rowOf(approval.site, asked.code)).status).toBe('booked');
    const asked2 = await booked(approval.page, booking(t ?? '', { kind: 'visit' }));
    const asked2Id = (await rowOf(approval.site, asked2.code)).id;
    expect((await actOn(asked2Id, 'decline')).statusCode).toBe(200);
    expect((await rowOf(approval.site, asked2.code)).status).toBe('canceled');
    // Doors, bounded by the site's count.
    const four = await make(3);
    const door = (n: number | null) =>
      req(app, 'PUT', `/api/staff/schedule/${four.id}/door`, { door: n }, { cookie: site.cookie });
    expect((await door(2)).statusCode).toBe(200);
    expect((await rowOf(site, four.r.code)).door).toBe(2);
    expect((await door(3)).statusCode).toBe(400);
    expect((await door(null)).statusCode).toBe(200);
    // Settings: owners and admins only.
    expect(
      (await req(app, 'GET', '/api/staff/schedule/settings', undefined, { cookie: staffCookie }))
        .statusCode,
    ).toBe(403);
    expect(
      (await req(app, 'PUT', '/api/staff/schedule/settings', OPEN_ALWAYS, { cookie: staffCookie }))
        .statusCode,
    ).toBe(403);
    // A new link: the old page stops working, the new one works.
    const renewed = ScheduleSettings.parse(
      (
        await req(app, 'POST', '/api/staff/schedule/settings/new-link', undefined, {
          cookie: site.cookie,
        })
      ).json(),
    );
    const newPage = renewed.bookingUrl.split('/').at(-1) ?? '';
    expect(newPage).not.toBe(page);
    expect((await req(app, 'GET', `/api/book/${page}`)).statusCode).toBe(404);
    expect((await req(app, 'GET', `/api/book/${newPage}`)).statusCode).toBe(200);
    // The schedule lists the day's bookings with what staff need: the day this
    // one is on, in the site's zone (late in the evening the next open times
    // are already tomorrow's).
    const day = await schedule(site, siteDate('America/Denver', new Date(starts[3] ?? '')).date);
    expect(day.doors).toBe(2);
    const listed = day.bookings.find((x) => x.id === four.id);
    expect(listed).toMatchObject({
      company: 'Acme Freight',
      detailsPending: true,
      status: 'booked',
    });
  });
});

// ── 12. Retention ───────────────────────────────────────────────────────────

describe('retention', () => {
  it('retention: purge removes never-arrived bookings after 90 days, keeps attached ones until the site period; delete_organization removes a site with bookings and files', async () => {
    const { site, page } = await setUp();
    const [start] = await bookable(page);
    const orgId = await orgOf(site);
    const old = await booked(page, booking(start ?? ''));
    const kept = await booked(page, booking(start ?? '', { kind: 'visit' }));
    await moveToNow(site, kept.code);
    await checkIn(site, { booking: { token: kept.detailsToken } });
    await app.inject({
      method: 'POST',
      url: `/api/bookings/details/${old.detailsToken}/bol`,
      headers: { ...fromOurSite, 'content-type': 'application/pdf' },
      payload: PDF,
      remoteAddress: nextIp(),
    });
    // Both slots 100 days ago: the never-arrived one goes, the attached one stays.
    await admin.query(
      `UPDATE bookings SET starts_at = now() - interval '100 days', ends_at = now() - interval '100 days' + interval '1 hour' WHERE org_id = $1`,
      [orgId],
    );
    await admin.query('SELECT app.purge_expired_records()');
    const left = await admin.query<{ confirmation_code: string }>(
      'SELECT confirmation_code FROM bookings WHERE org_id = $1',
      [orgId],
    );
    expect(left.rows.map((r) => r.confirmation_code)).toEqual([kept.code]);
    const files = await admin.query('SELECT 1 FROM booking_files WHERE org_id = $1', [orgId]);
    expect(files.rowCount).toBe(0);
    // Past the site's period, the attached one goes too.
    await admin.query(
      `UPDATE bookings SET starts_at = now() - interval '3 years', ends_at = now() - interval '3 years' + interval '1 hour' WHERE org_id = $1`,
      [orgId],
    );
    await admin.query('SELECT app.purge_expired_records()');
    expect((await admin.query('SELECT 1 FROM bookings WHERE org_id = $1', [orgId])).rowCount).toBe(
      0,
    );

    // A whole site with bookings and files deletes cleanly.
    const other = await setUp();
    const [t2] = await bookable(other.page);
    const r2 = await booked(other.page, booking(t2 ?? ''));
    await app.inject({
      method: 'POST',
      url: `/api/bookings/details/${r2.detailsToken}/bol`,
      headers: { ...fromOurSite, 'content-type': 'application/pdf' },
      payload: PDF,
      remoteAddress: nextIp(),
    });
    const otherOrg = await orgOf(other.site);
    await admin.query('SELECT app.delete_organization($1)', [otherOrg]);
    for (const table of ['bookings', 'booking_files', 'booking_settings'])
      expect(
        (await admin.query(`SELECT 1 FROM ${table} WHERE org_id = $1`, [otherOrg])).rowCount,
        table,
      ).toBe(0);
  });
});

// ── 13. Emails ──────────────────────────────────────────────────────────────

describe('emails', () => {
  it('emails: confirmation in EN and ES contains the code, the site-time, and the three links on our origin; no email contains a token in anything but our own links', async () => {
    const { page } = await setUp();
    const [start] = await bookable(page);
    for (const language of ['en', 'es'] as const) {
      const r = await booked(page, booking(start ?? '', { kind: 'visit', language }));
      const [sent] = await emailsTo(r.email);
      expect(sent?.template).toBe('booking_confirmed');
      expect(sent?.language).toBe(language);
      const text = renderEmail(sent?.template ?? '', sent?.data, language).text;
      expect(text).toContain(r.code);
      // The zone's short name: MST/MDT in English; Spanish has none for it, so its offset (GMT-7).
      expect(text).toMatch(language === 'en' ? /M[SD]T/ : /GMT-[67]/);
      const details = `${DEFAULT_PUBLIC_URL}/bookings/details/${r.detailsToken}`;
      const manage = `${DEFAULT_PUBLIC_URL}/bookings/manage/${r.manageToken}`;
      expect(text.split(details).length - 1).toBe(2);
      expect(text).toContain(manage);
      // Tokens appear only inside our own links.
      const stripped = text.split(details).join('').split(manage).join('');
      expect(stripped).not.toContain(r.detailsToken);
      expect(stripped).not.toContain(r.manageToken);
    }
  });
});
