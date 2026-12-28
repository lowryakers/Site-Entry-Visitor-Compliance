// Appointment scheduling (decision 0047): a site's public booking page for
// deliveries, pickups and visits, and the booking it turns into at check-in.
import { z } from 'zod';
import { Language, LocalizedText } from './content.ts';
import { hasWebAddress, looksLikeEmail, looksLikePhone, NO_LINKS_MESSAGE } from './rules.ts';
import { PendingFile, UploadMode } from './uploads.ts';

export const BookingKind = z.enum(['delivery', 'pickup', 'visit']);
export type BookingKind = z.infer<typeof BookingKind>;
/** In the order a booking page offers them. */
export const BOOKING_KINDS = BookingKind.options;

export const BookingStatus = z.enum(['requested', 'booked', 'arrived', 'no_show', 'canceled']);
export type BookingStatus = z.infer<typeof BookingStatus>;
/** A booking that still holds its time and can be changed. */
export const OPEN_BOOKING_STATUSES = ['requested', 'booked'] as const;

/** A link token: a booking page, a manage link or a details link. */
export const BookingToken = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

/** The 6-character code: no 0/O or 1/I, so it reads back over a dock radio. */
export const CONFIRMATION_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const ConfirmationCode = z
  .string()
  .transform((v) => v.toUpperCase().replace(/\s+/g, ''))
  .pipe(z.string().regex(/^[2-9A-HJ-NP-Z]{6}$/));

const instant = z.iso.datetime({ offset: true });

/** A name, company or reference: never a web address (as at sign-up, #53). */
const named = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !hasWebAddress(v), { error: NO_LINKS_MESSAGE });

/** Optional text: absent keeps what is there, empty clears it, else it is checked. */
const optionalField = (max: number, check: (v: string) => boolean, error: string) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => v === '' || check(v), { error })
    .transform((v) => (v === '' ? null : v))
    .optional();

// ── Settings ────────────────────────────────────────────────────────────────

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** One weekday's opening hours, or null when the site takes no bookings that day. */
export const DayHours = z
  .object({ open: clock, close: clock })
  .refine((d) => d.open < d.close, { error: 'close must be after open' })
  .nullable();
/** Sunday first, as JavaScript's getDay(). */
export const WeekHours = z.array(DayHours).length(7);
export type WeekHours = z.infer<typeof WeekHours>;

/** Minutes a booking of a kind lasts: 0 (not offered) or 15 to 480 in steps of 15. */
const KindLength = z
  .int()
  .min(0)
  .max(480)
  .refine((v) => v === 0 || (v >= 15 && v % 15 === 0), {
    error: 'length is 0 or 15 to 480 minutes in steps of 15',
  });
export const KindMinutes = z.object({
  delivery: KindLength,
  pickup: KindLength,
  visit: KindLength,
});
export type KindMinutes = z.infer<typeof KindMinutes>;

const Instructions = LocalizedText.refine(
  (t) => t.en.length <= 500 && (t.es === undefined || t.es.length <= 500),
  { error: 'instructions are 500 characters at most' },
);

export const ScheduleSettingsUpdate = z.strictObject({
  enabled: z.boolean(),
  /** Trucks at once: deliveries and pickups share them; visits use none. */
  doors: z.int().min(1).max(50),
  hours: WeekHours,
  minutes: KindMinutes,
  minNoticeMinutes: z.int().min(0).max(10080),
  requireApproval: z.boolean(),
  address: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === '' ? null : v))
    .nullable(),
  instructions: Instructions.nullable(),
});
export type ScheduleSettingsUpdate = z.input<typeof ScheduleSettingsUpdate>;

export const ScheduleSettings = z.object({
  enabled: z.boolean(),
  doors: z.int(),
  hours: WeekHours,
  minutes: KindMinutes,
  minNoticeMinutes: z.int(),
  requireApproval: z.boolean(),
  address: z.string().nullable(),
  instructions: LocalizedText.nullable(),
  /** The public booking page: share it, print it as a QR code. */
  bookingUrl: z.string(),
});
export type ScheduleSettings = z.infer<typeof ScheduleSettings>;

// ── The public booking page ─────────────────────────────────────────────────

export const BookingPage = z.object({
  organizationName: z.string(),
  locationName: z.string(),
  logoUrl: z.string().nullable(),
  brandColor: z
    .string()
    .regex(/^#[0-9A-F]{6}$/)
    .nullable(),
  /** IANA zone: every time on the page is the site's. */
  timezone: z.string(),
  address: z.string().nullable(),
  instructions: LocalizedText.nullable(),
  /** The kinds this site takes, in BOOKING_KINDS order. */
  kinds: z.array(BookingKind),
  /** A booking is a request until the site approves it. */
  requireApproval: z.boolean(),
});
export type BookingPage = z.infer<typeof BookingPage>;

export const SlotDays = z.object({
  timezone: z.string(),
  /** Days with at least one open time, nearest first, two weeks at most. */
  days: z.array(z.object({ date: z.iso.date(), slots: z.array(z.object({ startsAt: instant })) })),
});
export type SlotDays = z.infer<typeof SlotDays>;

export const SlotsQuery = z.strictObject({ kind: BookingKind });

export const BookRequest = z.strictObject({
  kind: BookingKind,
  startsAt: instant,
  name: named(120),
  company: named(160),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .refine(looksLikeEmail, { error: 'email is not valid' }),
  reference: optionalField(80, (v) => !hasWebAddress(v), NO_LINKS_MESSAGE),
  language: Language,
  /**
   * The page's key for this booking, a random (version 4) UUID made for these
   * details and sent again unchanged with a resend (decision 0126). A resend
   * with the same details within 24 hours, or two at once, gets the first
   * booking back, never a second; with other details, or later, it is refused
   * (409 resend_conflict). Optional only for a page loaded before it.
   */
  resendKey: z.uuidv4().optional(),
});
export type BookRequest = z.input<typeof BookRequest>;

/** What every view of a booking shows. Never the booker's email: see ManageView. */
const BookingSummary = z.object({
  kind: BookingKind,
  status: BookingStatus,
  code: z.string(),
  startsAt: instant,
  endsAt: instant,
  timezone: z.string(),
  organizationName: z.string(),
  locationName: z.string(),
  address: z.string().nullable(),
  instructions: LocalizedText.nullable(),
  company: z.string(),
  reference: z.string().nullable(),
  /** The site's visitor check-in for this booking, or null when it has no QR code. */
  checkInUrl: z.string().nullable(),
});

export const BookResult = BookingSummary.extend({
  email: z.string(),
  /** Both shown once: the details link can go to a carrier; the manage link is the booker's. */
  detailsToken: z.string(),
  manageToken: z.string(),
});
export type BookResult = z.infer<typeof BookResult>;

/** The booker's link: change the time or cancel. */
export const ManageView = BookingSummary.extend({ email: z.string() });
export type ManageView = z.infer<typeof ManageView>;

export const BookingFileInfo = z.object({
  id: z.uuid(),
  contentType: z.string(),
  uploadedAt: instant,
});

/** The forwardable link: driver and bill of lading. No cancel, no reschedule, no email. */
export const DetailsView = BookingSummary.extend({
  driverName: z.string().nullable(),
  driverPhone: z.string().nullable(),
  trailer: z.string().nullable(),
  files: z.array(BookingFileInfo),
  /** Files sent to the bucket and not confirmed yet (decision 0058). */
  pendingFiles: z.array(PendingFile),
  /** How a file is sent here: to the bucket, or inside the request (decision 0058). */
  uploads: UploadMode,
});
export type DetailsView = z.infer<typeof DetailsView>;

/** Each field optional: absent keeps it, empty clears it. */
export const DetailsUpdate = z.strictObject({
  driverName: optionalField(120, (v) => !hasWebAddress(v), NO_LINKS_MESSAGE),
  driverPhone: optionalField(40, looksLikePhone, 'phone number is not valid'),
  trailer: optionalField(40, (v) => !hasWebAddress(v), NO_LINKS_MESSAGE),
});
export type DetailsUpdate = z.input<typeof DetailsUpdate>;

export const RescheduleRequest = z.strictObject({ startsAt: instant });
export type RescheduleRequest = z.input<typeof RescheduleRequest>;

/** What the visitor flow pre-fills from a details link at check-in. */
export const BookingPrefill = z.object({
  code: z.string(),
  kind: BookingKind,
  startsAt: instant,
  /** The site's time zone, for showing the time at the gate. */
  timezone: z.string(),
  company: z.string(),
  driverName: z.string().nullable(),
  driverPhone: z.string().nullable(),
  trailer: z.string().nullable(),
});
export type BookingPrefill = z.infer<typeof BookingPrefill>;

/** What sign-in sends to attach the visit to a booking: the link's token, or the typed code. */
export const SignInBooking = z.strictObject({
  token: BookingToken.optional(),
  code: z
    .string()
    .max(20)
    .transform((v) => v.toUpperCase().replace(/\s+/g, ''))
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
});

// ── The site's schedule ─────────────────────────────────────────────────────

export const StaffBooking = z.object({
  id: z.uuid(),
  kind: BookingKind,
  status: BookingStatus,
  code: z.string(),
  startsAt: instant,
  endsAt: instant,
  company: z.string(),
  bookerName: z.string(),
  bookerEmail: z.string(),
  reference: z.string().nullable(),
  door: z.int().nullable(),
  driverName: z.string().nullable(),
  driverPhone: z.string().nullable(),
  trailer: z.string().nullable(),
  /** No driver and no bill of lading yet. A note only: it never blocks anything. */
  detailsPending: z.boolean(),
  /** The visit it became at check-in, if it did. */
  visitId: z.uuid().nullable(),
  files: z.array(BookingFileInfo),
  /** Files sent to the bucket and not confirmed yet (decision 0058). */
  pendingFiles: z.array(PendingFile),
});
export type StaffBooking = z.infer<typeof StaffBooking>;

export const ScheduleDay = z.object({
  date: z.iso.date(),
  timezone: z.string(),
  doors: z.int(),
  bookings: z.array(StaffBooking),
});
export type ScheduleDay = z.infer<typeof ScheduleDay>;

export const ScheduleQuery = z.strictObject({ date: z.iso.date().optional() });

export const ScheduleAction = z.enum(['arrived', 'no-show', 'cancel', 'approve', 'decline']);
export type ScheduleAction = z.infer<typeof ScheduleAction>;

export const DoorUpdate = z.strictObject({ door: z.int().min(1).max(50).nullable() });
export type DoorUpdate = z.input<typeof DoorUpdate>;
