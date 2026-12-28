// Appointment scheduling (decision 0047): a site's booking page, the booking's
// two links, the dock's schedule, and the visit a booking becomes at check-in.
//
// Two tokens per booking, both shown once and stored only as hashes: the
// manage token is the booker's (change the time, cancel); the details token
// can be forwarded to a carrier (driver, phone, trailer, bill of lading) and
// carries no booker power. Both stop working at arrival, cancel, no-show, or
// 12 hours after the slot (app.resolve_booking_token).
import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';
import {
  BOOKING_KINDS,
  CONFIRMATION_ALPHABET,
  KindMinutes,
  WeekHours,
  type BookingKind,
  type BookingPage,
  type BookingPrefill,
  type BookingStatus,
  type DetailsView,
  type LocalizedText,
  type ManageView,
  type ScheduleAction,
  type ScheduleDay,
  type ScheduleSettings,
  type SlotDays,
  type StaffBooking,
  type SubscriptionStatus,
} from '@app/shared';
import { sql } from 'kysely';
import type { z } from 'zod';
import type { SignInBooking, DetailsUpdate, ScheduleSettingsUpdate } from '@app/shared';
import { isLive } from '../billing/billing.ts';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import type { EntryContext } from '../http/entry-auth.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { siteTime } from '../exports/labels.ts';
import { detectDocumentType, enforceUploadCap, siteToday } from './documents.ts';
import { logoPath, logoVersion } from './logo.ts';
import { getBranding } from './branding.ts';
import { siteDate, slotDays, refusal, type Held, type Refusal, type SlotRules } from './slots.ts';
import { hashToken, newToken } from './tokens.ts';
import { DOCUMENT_MAX_BYTES } from '@app/shared';

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
/** Bills of lading one booking may carry: a replacement or two, not a file store. */
export const BOL_MAX_FILES = 3;
/** Bookings one email may make at one site: an hour, and a day. */
export const BOOKINGS_PER_HOUR = 3;
export const BOOKINGS_PER_DAY = 10;
/** A company name alone attaches a booking starting this long before or after now. */
export const COMPANY_WINDOW_BEFORE_MS = 2 * 3_600_000;
export const COMPANY_WINDOW_AFTER_MS = 3 * 3_600_000;
const OPEN = ['requested', 'booked'] as const;
const HOLDING = ['requested', 'booked', 'arrived'] as const;

/** A start that cannot be booked, with the reason the booker is told (decision 0047). */
const REFUSED: Record<Refusal, () => HttpError> = {
  started: () =>
    new HttpError(409, 'slot_started', 'That time has already started. Please pick a later time.'),
  unavailable: () =>
    new HttpError(409, 'slot_unavailable', 'That time is no longer available. Pick another.'),
  taken: () => new HttpError(409, 'slot_taken', 'That time was just taken. Pick another.'),
};
/** Throws when a start cannot be booked: begun, outside the rules, or every door held. */
function requireOffered(...args: Parameters<typeof refusal>) {
  const why = refusal(...args);
  if (why) throw REFUSED[why]();
}
const tooMany = () =>
  new HttpError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.');

// ── Who a link belongs to ───────────────────────────────────────────────────

export async function requireLive(db: Database, orgId: string, billingEnabled: boolean) {
  if (!billingEnabled) return;
  const sub = await withTenant(db, orgId, (tx) =>
    tx.selectFrom('subscriptions').select('status').executeTakeFirst(),
  );
  if (!isLive((sub?.status ?? null) as SubscriptionStatus | null))
    throw new HttpError(403, 'site_inactive', 'Booking is not active for this site right now.');
}

/** The site of a live booking page, or 404 like an unknown QR code. */
export async function resolvePage(
  db: Database,
  token: string,
  billingEnabled: boolean,
): Promise<{ orgId: string; locationId: string }> {
  if (!TOKEN.test(token)) throw notFound();
  const { rows } = await sql<{ org_id: string; location_id: string }>`
    SELECT * FROM app.resolve_booking_page(${hashToken(token)})`.execute(db);
  const row = rows[0];
  if (!row) throw notFound();
  await requireLive(db, row.org_id, billingEnabled);
  return { orgId: row.org_id, locationId: row.location_id };
}

export type Scope = 'manage' | 'details';

/** The booking a link opens and its power, or 404 once the link has ended. */
export async function resolveBooking(
  db: Database,
  token: string,
  billingEnabled: boolean,
): Promise<{ orgId: string; bookingId: string; scope: Scope }> {
  if (!TOKEN.test(token)) throw notFound();
  const { rows } = await sql<{ org_id: string; booking_id: string; scope: Scope }>`
    SELECT * FROM app.resolve_booking_token(${hashToken(token)})`.execute(db);
  const row = rows[0];
  if (!row) throw notFound();
  await requireLive(db, row.org_id, billingEnabled);
  return { orgId: row.org_id, bookingId: row.booking_id, scope: row.scope };
}

// ── Settings ────────────────────────────────────────────────────────────────

const DEFAULT_HOURS: z.infer<typeof WeekHours> = [
  null,
  ...Array.from({ length: 5 }, () => ({ open: '08:00', close: '16:00' })),
  null,
];

async function settingsRow(tx: TenantTx, locationId: string) {
  return tx
    .selectFrom('booking_settings')
    .selectAll()
    .where('location_id', '=', locationId)
    .executeTakeFirst();
}
type SettingsRow = NonNullable<Awaited<ReturnType<typeof settingsRow>>>;

const minutesOf = (row: SettingsRow) => KindMinutes.parse(row.minutes);
const hoursOf = (row: SettingsRow) => WeekHours.parse(row.hours);

async function timezoneOf(tx: TenantTx, locationId: string): Promise<string> {
  const row = await tx
    .selectFrom('locations')
    .select('timezone')
    .where('id', '=', locationId)
    .executeTakeFirstOrThrow();
  return row.timezone;
}

/** The org's location the staff screens manage: its first (sign-up makes one). */
export async function primaryLocation(tx: TenantTx): Promise<string> {
  const row = await tx
    .selectFrom('locations')
    .select('id')
    .orderBy('created_at')
    .orderBy('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** Whether a site takes bookings right now (the server's flag is checked by the caller). */
export async function siteTakesBookings(tx: TenantTx, locationId: string): Promise<boolean> {
  return (await settingsRow(tx, locationId))?.enabled ?? false;
}

/** Whether any site of the org takes bookings, for the staff app's menu. */
export async function orgTakesBookings(tx: TenantTx): Promise<boolean> {
  const row = await tx
    .selectFrom('booking_settings')
    .select('id')
    .where('enabled', '=', true)
    .executeTakeFirst();
  return row !== undefined;
}

const pageToken = () => {
  const token = newToken();
  return { page_token: token, page_token_hash: hashToken(token) };
};

async function ensureSettings(tx: TenantTx, orgId: string, locationId: string) {
  const found = await settingsRow(tx, locationId);
  if (found) return found;
  await tx
    .insertInto('booking_settings')
    .values({ org_id: orgId, location_id: locationId, ...pageToken() })
    .onConflict((oc) => oc.columns(['org_id', 'location_id']).doNothing())
    .execute();
  const row = await settingsRow(tx, locationId);
  if (!row) throw new Error('booking settings missing after insert');
  return row;
}

const bookingUrl = (publicUrl: string, token: string) => `${publicUrl}/book/${token}`;

function settingsView(row: SettingsRow, publicUrl: string): ScheduleSettings {
  return {
    enabled: row.enabled,
    doors: row.doors,
    hours: hoursOf(row),
    minutes: minutesOf(row),
    minNoticeMinutes: row.min_notice_minutes,
    requireApproval: row.require_approval,
    address: row.address,
    instructions: (row.instructions as LocalizedText | null) ?? null,
    bookingUrl: bookingUrl(publicUrl, row.page_token),
  };
}

export async function getSettings(
  tx: TenantTx,
  orgId: string,
  publicUrl: string,
): Promise<ScheduleSettings> {
  return settingsView(await ensureSettings(tx, orgId, await primaryLocation(tx)), publicUrl);
}

export async function putSettings(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  input: z.output<typeof ScheduleSettingsUpdate>,
  publicUrl: string,
): Promise<ScheduleSettings> {
  const locationId = await primaryLocation(tx);
  const before = await ensureSettings(tx, actor.orgId, locationId);
  await tx
    .updateTable('booking_settings')
    .set({
      enabled: input.enabled,
      doors: input.doors,
      hours: JSON.stringify(input.hours),
      minutes: JSON.stringify(input.minutes),
      min_notice_minutes: input.minNoticeMinutes,
      require_approval: input.requireApproval,
      address: input.address,
      instructions: input.instructions ? JSON.stringify(input.instructions) : null,
      updated_at: new Date(),
    })
    .where('id', '=', before.id)
    .execute();
  await audit(
    tx,
    actor.orgId,
    'user',
    actor.userId,
    'schedule.settings_updated',
    'location',
    locationId,
    {
      enabled: input.enabled,
      doors: input.doors,
      requireApproval: input.requireApproval,
    },
  );
  return getSettings(tx, actor.orgId, publicUrl);
}

/** A new booking page link: the old one stops working at once. */
export async function newPageLink(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  publicUrl: string,
): Promise<ScheduleSettings> {
  const locationId = await primaryLocation(tx);
  const row = await ensureSettings(tx, actor.orgId, locationId);
  await tx
    .updateTable('booking_settings')
    .set({ ...pageToken(), updated_at: new Date() })
    .where('id', '=', row.id)
    .execute();
  await audit(
    tx,
    actor.orgId,
    'user',
    actor.userId,
    'schedule.link_replaced',
    'location',
    locationId,
    {},
  );
  return getSettings(tx, actor.orgId, publicUrl);
}

// ── The booking page ────────────────────────────────────────────────────────

const offeredKinds = (row: SettingsRow): BookingKind[] => {
  const minutes = minutesOf(row);
  return BOOKING_KINDS.filter((k) => minutes[k] > 0);
};

export async function bookingPage(
  tx: TenantTx,
  locationId: string,
  token: string,
): Promise<BookingPage> {
  const row = await settingsRow(tx, locationId);
  if (!row) throw notFound();
  const site = await tx
    .selectFrom('locations as l')
    .innerJoin('organizations as o', 'o.id', 'l.org_id')
    .select(['o.name as organizationName', 'l.name as locationName', 'l.timezone'])
    .where('l.id', '=', locationId)
    .executeTakeFirstOrThrow();
  const version = await logoVersion(tx);
  const { brandColor } = await getBranding(tx);
  return {
    organizationName: site.organizationName,
    locationName: site.locationName,
    logoUrl: version ? logoPath(`/api/book/${token}/logo`, version) : null,
    brandColor,
    timezone: site.timezone,
    address: row.address,
    instructions: (row.instructions as LocalizedText | null) ?? null,
    kinds: offeredKinds(row),
    requireApproval: row.require_approval,
  };
}

/** Bookings that hold time near a window, for capacity. */
async function held(
  tx: TenantTx,
  locationId: string,
  from: Date,
  to: Date,
  exceptId?: string,
): Promise<Held[]> {
  let q = tx
    .selectFrom('bookings')
    .select(['kind', 'starts_at', 'ends_at'])
    .where('location_id', '=', locationId)
    .where('status', 'in', HOLDING)
    .where('starts_at', '<', to)
    .where('ends_at', '>', from);
  if (exceptId) q = q.where('id', '<>', exceptId);
  return (await q.execute()).map((r) => ({
    kind: r.kind as BookingKind,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
  }));
}

async function rulesFor(tx: TenantTx, row: SettingsRow, kind: BookingKind): Promise<SlotRules> {
  const minutes = minutesOf(row)[kind];
  if (minutes === 0) throw badRequest('That kind of booking is not offered here');
  return {
    timezone: await timezoneOf(tx, row.location_id),
    hours: hoursOf(row),
    minutes,
    minNoticeMinutes: row.min_notice_minutes,
    doors: row.doors,
  };
}

export async function slots(
  tx: TenantTx,
  locationId: string,
  kind: BookingKind,
  now = new Date(),
): Promise<SlotDays> {
  const row = await settingsRow(tx, locationId);
  if (!row) throw notFound();
  const rules = await rulesFor(tx, row, kind);
  const horizon = new Date(now.getTime() + 16 * 86_400_000);
  return {
    timezone: rules.timezone,
    days: slotDays(kind, rules, await held(tx, locationId, now, horizon), now),
  };
}

/** Open times for moving a booking: its own kind, and its own slot not counted as taken. */
export async function slotsForBooking(
  tx: TenantTx,
  bookingId: string,
  now = new Date(),
): Promise<SlotDays> {
  const booking = await tx
    .selectFrom('bookings')
    .select(['location_id', 'kind'])
    .where('id', '=', bookingId)
    .executeTakeFirst();
  if (!booking) throw notFound();
  const row = await settingsRow(tx, booking.location_id);
  if (!row) throw notFound();
  const kind = booking.kind as BookingKind;
  const rules = await rulesFor(tx, row, kind);
  const horizon = new Date(now.getTime() + 16 * 86_400_000);
  return {
    timezone: rules.timezone,
    days: slotDays(kind, rules, await held(tx, booking.location_id, now, horizon, bookingId), now),
  };
}

function confirmationCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++)
    code += CONFIRMATION_ALPHABET.charAt(randomInt(CONFIRMATION_ALPHABET.length));
  return code;
}

/** First non-revoked QR code of the location, for the booking's check-in link. */
async function qrToken(tx: TenantTx, locationId: string): Promise<string | null> {
  const row = await tx
    .selectFrom('entry_points')
    .select('token')
    .where('location_id', '=', locationId)
    .where('kind', '=', 'qr')
    .where('revoked_at', 'is', null)
    .where('token', 'is not', null)
    .orderBy('created_at')
    .executeTakeFirst();
  return row?.token ?? null;
}

const checkInUrl = (publicUrl: string, entry: string | null, details: string) =>
  entry ? `${publicUrl}/e/${entry}?booking=${details}` : null;

/**
 * Locks the site's settings row: every booking, reschedule and capacity check
 * at a site runs one at a time. This, not a constraint, is the double-booking
 * guard (decision 0047).
 */
async function lockSettings(tx: TenantTx, locationId: string): Promise<SettingsRow> {
  const row = await tx
    .selectFrom('booking_settings')
    .selectAll()
    .where('location_id', '=', locationId)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw notFound();
  return row;
}

export interface BookInput {
  kind: BookingKind;
  startsAt: string;
  name: string;
  company: string;
  email: string;
  reference?: string | null | undefined;
  language: 'en' | 'es';
  /** The page's key for this booking (decision 0126), when it sent one. */
  resendKey?: string | undefined;
}

/** How long a resend is answered with the booking it repeats (decision 0126). */
export const RESEND_WINDOW_MS = 24 * 60 * 60_000;

/**
 * A booking's two links, shown once. With the page's resend key (decision
 * 0126) they are HMAC-SHA256, under BOOKING_LINK_SECRET, of the key and the
 * booking's own id, so a resend can show the same links again while only
 * hashes are stored: neither the key, the links nor the secret is in the
 * database, and without the secret the links cannot be worked out. Without a
 * key, random as before.
 */
export function bookingTokens(secret: string, resendKey: string | undefined, bookingId: string) {
  if (!resendKey) return { manageToken: newToken(), detailsToken: newToken() };
  const derive = (purpose: string) =>
    createHmac('sha256', secret)
      .update(`booking-link:${purpose}:${resendKey}:${bookingId}`)
      .digest()
      .subarray(0, 24)
      .toString('base64url');
  return { manageToken: derive('manage'), detailsToken: derive('details') };
}

/**
 * What makes a request this booking (decision 0126), as a SHA-256: the
 * booker's email (lowercased, trimmed), the kind (the booking's visitor type),
 * the time, the booker's name and company, and the reference. Not the
 * language, which only chooses the email's language. No value is stored.
 */
function resendFingerprint(input: BookInput): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.email.trim().toLowerCase(),
        input.kind,
        new Date(input.startsAt).toISOString(),
        input.name.trim(),
        input.company.trim(),
        input.reference?.trim() || null,
      ]),
    )
    .digest('hex');
}

const resendConflict = () =>
  new HttpError(
    409,
    'resend_conflict',
    'This booking was already sent with other details, or too long ago. Book again.',
  );

/** What the booking page is told: the booking, its check-in and both links. */
async function bookResult(
  tx: TenantTx,
  ids: { locationId: string },
  booking: { id: string; email: string },
  tokens: { manageToken: string; detailsToken: string },
  publicUrl: string,
) {
  const summary = await summaryOf(tx, booking.id, null);
  return {
    ...summary,
    checkInUrl: checkInUrl(publicUrl, await qrToken(tx, ids.locationId), tokens.detailsToken),
    email: booking.email,
    ...tokens,
  };
}

export async function book(
  tx: TenantTx,
  ids: { orgId: string; locationId: string },
  input: BookInput,
  server: { publicUrl: string; linkSecret: string },
  now = new Date(),
) {
  const { publicUrl, linkSecret } = server;
  // Under the site's lock, so parallel requests are counted one after another.
  const row = await lockSettings(tx, ids.locationId);
  // A resend (decision 0126), or the same booking sent twice at once: under the
  // same lock, so the second finds the first. It gets the booking back only
  // with the same details, within 24 hours, and while the links can still be
  // worked out (the secret unchanged); otherwise a 409, with no booking and no
  // links, so a key alone never opens a booking. The unique index
  // bookings_resend_key (per site, as this lookup) stands behind it.
  const resendKey = input.resendKey?.toLowerCase();
  const resend = resendKey
    ? { keyHash: hashToken(resendKey), fingerprint: resendFingerprint(input) }
    : null;
  if (resend) {
    const earlier = await tx
      .selectFrom('bookings')
      .select([
        'id',
        'booker_email',
        'created_at',
        'resend_fingerprint',
        'manage_token_hash',
        'details_token_hash',
      ])
      .where('location_id', '=', ids.locationId)
      .where('resend_key_hash', '=', resend.keyHash)
      .executeTakeFirst();
    if (earlier) {
      const tokens = bookingTokens(linkSecret, resendKey, earlier.id);
      const same =
        earlier.resend_fingerprint === resend.fingerprint &&
        now.getTime() - new Date(earlier.created_at).getTime() < RESEND_WINDOW_MS &&
        hashToken(tokens.manageToken) === earlier.manage_token_hash &&
        hashToken(tokens.detailsToken) === earlier.details_token_hash;
      if (!same) throw resendConflict();
      return bookResult(
        tx,
        ids,
        { id: earlier.id, email: earlier.booker_email },
        tokens,
        publicUrl,
      );
    }
  }
  // Per email at this site: an hour, and a day (as sign-in links, #53).
  const counts = await tx
    .selectFrom('bookings')
    .select([
      sql<number>`count(*) FILTER (WHERE created_at > now() - interval '1 hour')::int`.as('hour'),
      sql<number>`count(*) FILTER (WHERE created_at > now() - interval '1 day')::int`.as('day'),
    ])
    .where('location_id', '=', ids.locationId)
    .where('booker_email', '=', input.email)
    .executeTakeFirstOrThrow();
  if (counts.hour >= BOOKINGS_PER_HOUR || counts.day >= BOOKINGS_PER_DAY) throw tooMany();

  const rules = await rulesFor(tx, row, input.kind);
  const start = new Date(input.startsAt);
  const end = new Date(start.getTime() + rules.minutes * 60_000);
  requireOffered(input.kind, start, rules, await held(tx, ids.locationId, start, end), now);

  // Codes are unique per site; checked here under the lock, so no insert can fail on it.
  let code = confirmationCode();
  for (let tries = 0; ; tries++) {
    const taken = await tx
      .selectFrom('bookings')
      .select('id')
      .where('location_id', '=', ids.locationId)
      .where('confirmation_code', '=', code)
      .executeTakeFirst();
    if (!taken) break;
    if (tries > 20) throw new Error('no free confirmation code');
    code = confirmationCode();
  }
  const bookingId = randomUUID();
  const { manageToken, detailsToken } = bookingTokens(linkSecret, resendKey, bookingId);
  const status: BookingStatus = row.require_approval ? 'requested' : 'booked';
  const booking = await tx
    .insertInto('bookings')
    .values({
      id: bookingId,
      org_id: ids.orgId,
      location_id: ids.locationId,
      kind: input.kind,
      starts_at: start,
      ends_at: end,
      status,
      booker_name: input.name,
      booker_company: input.company,
      booker_email: input.email,
      reference: input.reference ?? null,
      language: input.language,
      confirmation_code: code,
      manage_token_hash: hashToken(manageToken),
      details_token_hash: hashToken(detailsToken),
      resend_key_hash: resend?.keyHash ?? null,
      resend_fingerprint: resend?.fingerprint ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await audit(tx, ids.orgId, 'visitor', null, 'booking.created', 'booking', booking.id, {
    kind: input.kind,
    startsAt: start.toISOString(),
    status,
  });
  const links = {
    details: `${publicUrl}/bookings/details/${detailsToken}`,
    manage: `${publicUrl}/bookings/manage/${manageToken}`,
  };
  await queueBookerEmail(tx, booking.id, status === 'requested' ? 'requested' : 'confirmed', links);
  if (status === 'requested') await queueStaffRequest(tx, booking.id, publicUrl);
  return bookResult(
    tx,
    ids,
    { id: booking.id, email: input.email },
    { manageToken, detailsToken },
    publicUrl,
  );
}

// ── A booking's views ───────────────────────────────────────────────────────

async function bookingRow(tx: TenantTx, bookingId: string) {
  const row = await tx
    .selectFrom('bookings as b')
    .innerJoin('locations as l', 'l.id', 'b.location_id')
    .innerJoin('organizations as o', 'o.id', 'b.org_id')
    .leftJoin('booking_settings as s', 's.location_id', 'b.location_id')
    .selectAll('b')
    .select([
      'l.timezone',
      'l.name as location_name',
      'o.name as organization_name',
      's.address',
      's.instructions',
      's.doors',
    ])
    .where('b.id', '=', bookingId)
    .executeTakeFirst();
  if (!row) throw notFound();
  return row;
}
type BookingRow = Awaited<ReturnType<typeof bookingRow>>;

const summaryFrom = (row: BookingRow, checkIn: string | null) => ({
  kind: row.kind as BookingKind,
  status: row.status as BookingStatus,
  code: row.confirmation_code,
  startsAt: new Date(row.starts_at).toISOString(),
  endsAt: new Date(row.ends_at).toISOString(),
  timezone: row.timezone,
  organizationName: row.organization_name,
  locationName: row.location_name,
  address: row.address,
  instructions: (row.instructions as LocalizedText | null) ?? null,
  company: row.booker_company,
  reference: row.reference,
  checkInUrl: checkIn,
});

async function summaryOf(tx: TenantTx, bookingId: string, checkIn: string | null) {
  return summaryFrom(await bookingRow(tx, bookingId), checkIn);
}

export async function manageView(tx: TenantTx, bookingId: string): Promise<ManageView> {
  const row = await bookingRow(tx, bookingId);
  return { ...summaryFrom(row, null), email: row.booker_email };
}

async function filesOf(tx: TenantTx, bookingId: string) {
  return (
    await tx
      .selectFrom('booking_files')
      .select(['id', 'content_type', 'uploaded_at'])
      .where('booking_id', '=', bookingId)
      .orderBy('uploaded_at', 'desc')
      .execute()
  ).map((f) => ({
    id: f.id,
    contentType: f.content_type,
    uploadedAt: new Date(f.uploaded_at).toISOString(),
  }));
}

/** Bills of lading sent to the bucket and not recorded yet (decision 0058). */
async function pendingFilesOf(tx: TenantTx, bookingId: string) {
  return (
    await tx
      .selectFrom('pending_uploads')
      .select(['id', 'state', 'created_at'])
      .where('booking_id', '=', bookingId)
      .where('state', 'in', ['issued', 'uploaded', 'failed'])
      .orderBy('created_at', 'desc')
      .execute()
  ).map((p) => ({
    uploadId: p.id,
    status: p.state === 'failed' ? ('not_received' as const) : ('waiting' as const),
    createdAt: new Date(p.created_at).toISOString(),
  }));
}

export async function detailsView(
  tx: TenantTx,
  bookingId: string,
  detailsToken: string,
  publicUrl: string,
  uploads: 'inline' | 'direct' = 'inline',
): Promise<DetailsView> {
  const row = await bookingRow(tx, bookingId);
  return {
    ...summaryFrom(row, checkInUrl(publicUrl, await qrToken(tx, row.location_id), detailsToken)),
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    trailer: row.trailer,
    files: await filesOf(tx, bookingId),
    pendingFiles: await pendingFilesOf(tx, bookingId),
    uploads,
  };
}

// ── The booker's changes ────────────────────────────────────────────────────

export async function reschedule(
  tx: TenantTx,
  bookingId: string,
  startsAt: string,
  manageToken: string,
  publicUrl: string,
  now = new Date(),
): Promise<ManageView> {
  const current = await bookingRow(tx, bookingId);
  const row = await lockSettings(tx, current.location_id);
  const rules = await rulesFor(tx, row, current.kind as BookingKind);
  const start = new Date(startsAt);
  const end = new Date(start.getTime() + rules.minutes * 60_000);
  const others = await held(tx, current.location_id, start, end, bookingId);
  requireOffered(current.kind as BookingKind, start, rules, others, now);
  const status: BookingStatus = row.require_approval
    ? 'requested'
    : (current.status as BookingStatus);
  await tx
    .updateTable('bookings')
    .set({ starts_at: start, ends_at: end, status })
    .where('id', '=', bookingId)
    .where('status', 'in', OPEN)
    .execute();
  await audit(tx, current.org_id, 'visitor', null, 'booking.rescheduled', 'booking', bookingId, {
    startsAt: start.toISOString(),
    status,
  });
  await queueBookerEmail(tx, bookingId, status === 'requested' ? 'requested' : 'updated', {
    manage: `${publicUrl}/bookings/manage/${manageToken}`,
  });
  if (status === 'requested') await queueStaffRequest(tx, bookingId, publicUrl);
  return manageView(tx, bookingId);
}

export async function cancelBooking(
  tx: TenantTx,
  bookingId: string,
  by: { type: 'booker' } | { type: 'staff'; userId: string },
): Promise<void> {
  const row = await bookingRow(tx, bookingId);
  const done = await tx
    .updateTable('bookings')
    .set({ status: 'canceled', canceled_at: new Date(), canceled_by: by.type })
    .where('id', '=', bookingId)
    .where('status', 'in', OPEN)
    .executeTakeFirst();
  if (Number(done.numUpdatedRows) === 0) throw badRequest('This booking can’t be canceled now');
  await audit(
    tx,
    row.org_id,
    by.type === 'staff' ? 'user' : 'visitor',
    by.type === 'staff' ? by.userId : null,
    'booking.canceled',
    'booking',
    bookingId,
    { by: by.type },
  );
  await queueBookerEmail(tx, bookingId, 'canceled', {});
}

// ── The carrier's details ───────────────────────────────────────────────────

export async function updateDetails(
  tx: TenantTx,
  bookingId: string,
  input: z.output<typeof DetailsUpdate>,
): Promise<void> {
  const changes: Record<string, string | null> = {};
  if (input.driverName !== undefined) changes.driver_name = input.driverName;
  if (input.driverPhone !== undefined) changes.driver_phone = input.driverPhone;
  if (input.trailer !== undefined) changes.trailer = input.trailer;
  if (Object.keys(changes).length === 0) return;
  const row = await bookingRow(tx, bookingId);
  await tx
    .updateTable('bookings')
    .set({ ...changes, details_updated_at: new Date() })
    .where('id', '=', bookingId)
    .execute();
  // Which fields changed, never their values.
  await audit(tx, row.org_id, 'visitor', null, 'booking.details_updated', 'booking', bookingId, {
    fields: Object.keys(changes),
  });
}

export async function addBillOfLading(
  tx: TenantTx,
  bookingId: string,
  file: Buffer,
  documentsMaxPerDay: number | null,
): Promise<void> {
  if (file.length === 0 || file.length > DOCUMENT_MAX_BYTES)
    throw badRequest('The bill of lading must be a file of 8 MB or less');
  const contentType = detectDocumentType(file);
  if (!contentType) throw badRequest('The bill of lading must be a photo or a PDF');
  const row = await lockForFile(tx, bookingId);
  if (documentsMaxPerDay !== null)
    await enforceUploadCap(tx, row.location_id, 1, documentsMaxPerDay);
  await insertBillOfLading(tx, row, {
    data: file,
    contentType,
    sha256: createHash('sha256').update(file).digest('hex'),
  });
}

/**
 * The booking, locked for one upload at a time (so parallel uploads cannot pass
 * the caps together), with room for one more file. Files on their way to the
 * bucket count (decision 0058).
 */
export async function lockForFile(tx: TenantTx, bookingId: string) {
  const row = await bookingRow(tx, bookingId);
  await tx.selectFrom('bookings').select('id').where('id', '=', bookingId).forUpdate().execute();
  const count = await tx
    .selectFrom('booking_files')
    .select((e) => e.fn.countAll<string>().as('n'))
    .where('booking_id', '=', bookingId)
    .executeTakeFirstOrThrow();
  const open = await tx
    .selectFrom('pending_uploads')
    .select((e) => e.fn.countAll<string>().as('n'))
    .where('booking_id', '=', bookingId)
    .where('state', 'in', ['issued', 'uploaded'])
    .executeTakeFirstOrThrow();
  if (Number(count.n) + Number(open.n) >= BOL_MAX_FILES)
    throw badRequest(`A booking takes ${String(BOL_MAX_FILES)} files at most`);
  return row;
}

/** The rows a bill of lading is: the file (bytes or a bucket key), the booking's stamp, the audit entry. */
export async function insertBillOfLading(
  tx: TenantTx,
  row: { id: string; org_id: string },
  file:
    | { data: Buffer; contentType: string; sha256: string }
    | { stored: { key: string; size: number; sha256: string; contentType: string } },
): Promise<string> {
  const sha256 = 'stored' in file ? file.stored.sha256 : file.sha256;
  const inserted = await tx
    .insertInto('booking_files')
    .values({
      org_id: row.org_id,
      booking_id: row.id,
      ...('stored' in file
        ? {
            content_type: file.stored.contentType,
            storage_key: file.stored.key,
            size_bytes: file.stored.size,
          }
        : { content_type: file.contentType, data: file.data, size_bytes: file.data.length }),
      sha256,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .updateTable('bookings')
    .set({ details_updated_at: new Date() })
    .where('id', '=', row.id)
    .execute();
  await audit(tx, row.org_id, 'visitor', null, 'booking.details_updated', 'booking', row.id, {
    fields: ['billOfLading'],
    sha256,
  });
  return inserted.id;
}

// ── Check-in ────────────────────────────────────────────────────────────────

/** What the visitor flow pre-fills from a details link: this site, today, still open. */
export async function prefill(
  db: Database,
  entry: EntryContext,
  token: string,
): Promise<BookingPrefill> {
  const found = await resolveBooking(db, token, false);
  if (found.scope !== 'details' || found.orgId !== entry.orgId) throw notFound();
  return withTenant(db, entry.orgId, async (tx) => {
    const row = await bookingRow(tx, found.bookingId);
    const today = await siteToday(tx, entry.locationId);
    if (row.location_id !== entry.locationId) throw notFound();
    if (siteDate(row.timezone, new Date(row.starts_at)).date !== today) throw notFound();
    return {
      code: row.confirmation_code,
      timezone: row.timezone,
      kind: row.kind as BookingKind,
      startsAt: new Date(row.starts_at).toISOString(),
      company: row.booker_company,
      driverName: row.driver_name,
      driverPhone: row.driver_phone,
      trailer: row.trailer,
    };
  });
}

const normalizeCompany = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The booking a new visit came from, if any: today's open booking at this site,
 * by the details link's token, else the typed code. Failing those, a company
 * name attaches only the company's one open booking from 2 hours before now to
 * 3 hours after; none or several attach nothing, and the code is never given
 * back on a name alone, so the gate cannot be used to look up who is booked.
 * Never fails the sign-in: no match is simply no booking.
 */
export async function attachBooking(
  tx: TenantTx,
  entry: EntryContext,
  visitId: string,
  booking: z.output<typeof SignInBooking> | undefined,
  company: string | undefined,
  now = new Date(),
): Promise<{ code: string | null; startsAt: string; timezone: string } | null> {
  if (!(await siteTakesBookings(tx, entry.locationId))) return null;
  const tz = await timezoneOf(tx, entry.locationId);
  const today = siteDate(tz, now).date;
  const open = await tx
    .selectFrom('bookings')
    .select(['id', 'starts_at', 'confirmation_code', 'details_token_hash', 'booker_company'])
    .where('location_id', '=', entry.locationId)
    .where('status', 'in', OPEN)
    .where('visit_id', 'is', null)
    .where('starts_at', '>', new Date(now.getTime() - 36 * 3_600_000))
    .where('starts_at', '<', new Date(now.getTime() + 36 * 3_600_000))
    .execute();
  const candidates = open.filter((b) => siteDate(tz, new Date(b.starts_at)).date === today);
  const token = booking?.token;
  const code = booking?.code;
  const named =
    (token ? candidates.find((b) => b.details_token_hash === hashToken(token)) : undefined) ??
    (code ? candidates.find((b) => b.confirmation_code === code) : undefined);
  const byCompany = (): (typeof open)[number] | undefined => {
    if (!company) return undefined;
    const from = now.getTime() - COMPANY_WINDOW_BEFORE_MS;
    const to = now.getTime() + COMPANY_WINDOW_AFTER_MS;
    const same = open.filter((b) => {
      const at = new Date(b.starts_at).getTime();
      return (
        at >= from && at <= to && normalizeCompany(b.booker_company) === normalizeCompany(company)
      );
    });
    return same.length === 1 ? same[0] : undefined;
  };
  const match = named ?? byCompany();
  if (!match) return null;
  await tx
    .updateTable('bookings')
    .set({ status: 'arrived', arrived_at: now, visit_id: visitId })
    .where('id', '=', match.id)
    .execute();
  await audit(tx, entry.orgId, 'visitor', null, 'booking.arrived', 'booking', match.id, {
    visitId,
  });
  return {
    code: named ? match.confirmation_code : null,
    startsAt: new Date(match.starts_at).toISOString(),
    timezone: tz,
  };
}

// ── The site's schedule ─────────────────────────────────────────────────────

export async function scheduleDay(tx: TenantTx, date?: string): Promise<ScheduleDay> {
  const locationId = await primaryLocation(tx);
  const tz = await timezoneOf(tx, locationId);
  const day = date ?? siteDate(tz, new Date()).date;
  const settings = await settingsRow(tx, locationId);
  const from = new Date(new Date(`${day}T00:00:00Z`).getTime() - 36 * 3_600_000);
  const to = new Date(new Date(`${day}T00:00:00Z`).getTime() + 60 * 3_600_000);
  const rows = (
    await tx
      .selectFrom('bookings')
      .selectAll()
      .where('location_id', '=', locationId)
      .where('starts_at', '>=', from)
      .where('starts_at', '<', to)
      .orderBy('starts_at')
      .execute()
  ).filter((b) => siteDate(tz, new Date(b.starts_at)).date === day);
  const bookings: StaffBooking[] = [];
  for (const b of rows) {
    const files = await filesOf(tx, b.id);
    const pendingFiles = await pendingFilesOf(tx, b.id);
    bookings.push({
      id: b.id,
      kind: b.kind as BookingKind,
      status: b.status as BookingStatus,
      code: b.confirmation_code,
      startsAt: new Date(b.starts_at).toISOString(),
      endsAt: new Date(b.ends_at).toISOString(),
      company: b.booker_company,
      bookerName: b.booker_name,
      bookerEmail: b.booker_email,
      reference: b.reference,
      door: b.door,
      driverName: b.driver_name,
      driverPhone: b.driver_phone,
      trailer: b.trailer,
      detailsPending: b.driver_name === null && files.length === 0,
      visitId: b.visit_id,
      files,
      pendingFiles,
    });
  }
  return { date: day, timezone: tz, doors: settings?.doors ?? 1, bookings };
}

/** Which actions each status allows. */
const ALLOWED: Record<ScheduleAction, readonly BookingStatus[]> = {
  arrived: ['requested', 'booked'],
  'no-show': ['requested', 'booked'],
  cancel: ['requested', 'booked'],
  approve: ['requested'],
  decline: ['requested'],
};

export async function act(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  bookingId: string,
  action: ScheduleAction,
): Promise<void> {
  const row = await bookingRow(tx, bookingId);
  if (!ALLOWED[action].includes(row.status as BookingStatus))
    throw badRequest('This booking can’t be changed that way now');
  if (action === 'cancel' || action === 'decline') {
    await cancelBooking(tx, bookingId, { type: 'staff', userId: actor.userId });
    return;
  }
  const set =
    action === 'arrived'
      ? { status: 'arrived', arrived_at: new Date() }
      : action === 'no-show'
        ? { status: 'no_show' }
        : { status: 'booked' };
  await tx.updateTable('bookings').set(set).where('id', '=', bookingId).execute();
  await audit(tx, actor.orgId, 'user', actor.userId, `booking.${action}`, 'booking', bookingId, {});
  if (action === 'approve') await queueBookerEmail(tx, bookingId, 'approved', {});
}

export async function setDoor(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  bookingId: string,
  door: number | null,
): Promise<void> {
  const row = await bookingRow(tx, bookingId);
  if (door !== null && door > (row.doors ?? 1)) throw badRequest('There is no such door');
  await tx.updateTable('bookings').set({ door }).where('id', '=', bookingId).execute();
  await audit(tx, actor.orgId, 'user', actor.userId, 'booking.door', 'booking', bookingId, {
    door,
  });
}

export async function bookingFile(tx: TenantTx, fileId: string) {
  const file = await tx
    .selectFrom('booking_files')
    .select(['content_type', 'data', 'storage_key'])
    .where('id', '=', fileId)
    .executeTakeFirst();
  if (!file) throw notFound();
  return file;
}

// ── Emails and audit ────────────────────────────────────────────────────────

type BookerEmail = 'confirmed' | 'updated' | 'approved' | 'requested' | 'canceled';

async function queueBookerEmail(
  tx: TenantTx,
  bookingId: string,
  kind: BookerEmail,
  links: { details?: string; manage?: string },
): Promise<void> {
  const row = await bookingRow(tx, bookingId);
  const language = row.language as 'en' | 'es';
  const template =
    kind === 'canceled'
      ? 'booking_canceled'
      : kind === 'requested'
        ? 'booking_requested'
        : 'booking_confirmed';
  await tx
    .insertInto('outbound_emails')
    .values({
      org_id: row.org_id,
      to_address: row.booker_email,
      template,
      language,
      data: JSON.stringify({
        change: kind,
        kind: row.kind,
        when: siteTime(language, row.timezone, new Date(row.starts_at)),
        organizationName: row.organization_name,
        locationName: row.location_name,
        address: row.address,
        instructions: row.instructions
          ? ((row.instructions as LocalizedText)[language] ??
            (row.instructions as LocalizedText).en)
          : null,
        code: row.confirmation_code,
        reference: row.reference,
        detailsLink: links.details ?? null,
        manageLink: links.manage ?? null,
        canceledBy: row.canceled_by,
      }),
    })
    .execute();
}

/** A request waiting for approval: the org's owners and admins are told. */
async function queueStaffRequest(tx: TenantTx, bookingId: string, publicUrl: string) {
  const row = await bookingRow(tx, bookingId);
  const editors = await tx
    .selectFrom('users')
    .select(['email', 'name'])
    .where('role', 'in', ['owner', 'admin'])
    .where('deactivated_at', 'is', null)
    .execute();
  for (const u of editors)
    await tx
      .insertInto('outbound_emails')
      .values({
        org_id: row.org_id,
        to_address: u.email,
        template: 'booking_request_staff',
        language: 'en',
        data: JSON.stringify({
          name: u.name,
          kind: row.kind,
          when: siteTime('en', row.timezone, new Date(row.starts_at)),
          company: row.booker_company,
          locationName: row.location_name,
          link: `${publicUrl}/app/schedule`,
        }),
      })
      .execute();
}

async function audit(
  tx: TenantTx,
  orgId: string,
  actorType: 'visitor' | 'user',
  actorId: string | null,
  action: string,
  subjectType: string,
  subjectId: string,
  data: Record<string, unknown>,
): Promise<void> {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: orgId,
      actor_type: actorType,
      actor_id: actorId,
      action,
      subject_type: subjectType,
      subject_id: subjectId,
      data: JSON.stringify(data),
    })
    .execute();
}

export { DEFAULT_HOURS };
