// Pre-registration invites (decision 0088): staff invite a visitor by name,
// email, visitor type and date; the visitor opens the emailed link, gives
// their details, signs the agreements and adds a certificate before arriving.
// The screening questions are never part of an invite: they are asked fresh
// at the gate (decision 0021), so no contract here carries an answer.
import { z } from 'zod';
import { DocumentKind, Language, LocalizedText } from './content.ts';
import {
  CoveredAgreement,
  DOCUMENT_MAX_BYTES,
  EntryAgreement,
  EntryDocument,
  SignatureDrawing,
} from './entry.ts';
import { hasWebAddress, looksLikeEmail, looksLikePhone, NO_LINKS_MESSAGE } from './rules.ts';
import { SiteSafetyVideo } from './safety-video.ts';
import { UploadMode } from './uploads.ts';

/** An invite link's token: 192 random bits, shown once, in the email. */
export const InviteToken = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export { INVITE_DAYS_AFTER } from './locale.ts';
/** How far ahead a visitor can be invited. */
export const INVITE_MAX_DAYS_AHEAD = 90;

const named = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !hasWebAddress(v), { error: NO_LINKS_MESSAGE });

const optionalText = (max: number, check: (v: string) => boolean, error: string) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .refine((v) => v === undefined || check(v), { error })
    .optional();

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine(looksLikeEmail, { error: 'email is not valid' });

// ── Staff ───────────────────────────────────────────────────────────────────

/** What a host or staff member types: a name, an email, the visitor type and the day. */
export const InviteCreateRequest = z.strictObject({
  /** First and last name in one field; the visitor can correct it on the invite page. */
  name: named(161),
  email,
  visitorTypeId: z.uuid(),
  visitOn: z.iso.date(),
  /** The email's language. Optional, last: the staff screen's own language by default. */
  language: Language.optional(),
});
export type InviteCreateRequest = z.input<typeof InviteCreateRequest>;

export const InviteStatus = z.enum(['sent', 'ready', 'arrived', 'canceled', 'ended']);
export type InviteStatus = z.infer<typeof InviteStatus>;

export const InviteSummary = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  visitorTypeName: LocalizedText,
  visitOn: z.iso.date(),
  hostName: z.string().nullable(),
  status: InviteStatus,
  /** The visit it became, for a link to its record. */
  visitId: z.uuid().nullable(),
});
export type InviteSummary = z.infer<typeof InviteSummary>;

export const InviteList = z.object({
  /** Today at the site: the earliest day an invite can be for. */
  today: z.iso.date(),
  /** Yesterday's and later, by day then name. */
  invites: z.array(InviteSummary),
  /** The site's active visitor types, for the form. */
  visitorTypes: z.array(z.object({ id: z.uuid(), name: LocalizedText })),
});
export type InviteList = z.infer<typeof InviteList>;

// ── The visitor's invite page ───────────────────────────────────────────────

export const InviteState = z.enum(['open', 'ended', 'arrived', 'canceled']);
export type InviteState = z.infer<typeof InviteState>;

const InviteSite = z.object({
  organizationName: z.string(),
  locationName: z.string(),
  logoUrl: z.string().nullable(),
  brandColor: z.string().nullable(),
});

export const InvitePage = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('open'),
    site: InviteSite.extend({ uploads: UploadMode }),
    visitOn: z.iso.date(),
    person: z.object({
      firstName: z.string(),
      lastName: z.string(),
      email: z.string(),
      phone: z.string(),
      company: z.string(),
    }),
    hostName: z.string().nullable(),
    /** The type's agreements and documents. Never its questions: those are asked at the gate. */
    visitorType: z.object({
      id: z.uuid(),
      name: LocalizedText,
      agreements: z.array(EntryAgreement),
      documents: z.array(DocumentKind),
    }),
    /** Revisions already signed through this invite (the page was opened before). */
    signed: z.array(z.uuid()),
    /** Details given before: the page opens on its last step. */
    ready: z.boolean(),
    /** The site's safety video (decision 0089), offered before arriving; null when none. */
    safetyVideo: SiteSafetyVideo.nullable(),
    /** This invite already has a watch of that video's current version. */
    videoWatched: z.boolean(),
  }),
  z.object({
    state: z.enum(['ended', 'arrived', 'canceled']),
    site: InviteSite,
    visitOn: z.iso.date(),
  }),
]);
export type InvitePage = z.infer<typeof InvitePage>;

const personName = z.string().trim().min(1).max(80);
const day = z.iso.date();

/** A certificate given on the invite page: the file inline, or sent to the bucket first. */
export const InviteDocument = z.union([
  z.strictObject({
    kind: DocumentKind,
    expiresOn: day,
    data: z
      .string()
      .max(Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  z.strictObject({ kind: DocumentKind, uploadId: z.uuid() }),
]);

/** Details, signatures and certificates. No answers: the questions are asked at the gate. */
export const InviteSubmitRequest = z.strictObject({
  language: Language,
  person: z.strictObject({
    firstName: personName,
    lastName: personName,
    phone: optionalText(40, looksLikePhone, 'phone number is not valid'),
    company: optionalText(160, (v) => !hasWebAddress(v), NO_LINKS_MESSAGE),
  }),
  signatures: z
    .array(
      z.strictObject({
        revisionId: z.uuid(),
        contentHash: z.string().regex(/^[0-9a-f]{64}$/),
        signedName: z.string().trim().min(1).max(160),
        drawing: SignatureDrawing.optional(),
      }),
    )
    .max(10),
  documents: z.array(InviteDocument).max(5).default([]),
});
export type InviteSubmitRequest = z.input<typeof InviteSubmitRequest>;
export type InviteSubmitData = z.output<typeof InviteSubmitRequest>;

export const InviteSubmitResponse = z.object({
  visitorTypeId: z.uuid(),
  hostId: z.uuid().nullable(),
  hostName: z.string().nullable(),
  email: z.string(),
  /** Each certificate added, with the token that offers it at the gate. Shown once. */
  documents: z.array(EntryDocument.extend({ token: z.string() })),
});
export type InviteSubmitResponse = z.infer<typeof InviteSubmitResponse>;

// ── At the gate ─────────────────────────────────────────────────────────────

/** The phone holds an invite: is it for this site and still open, and what does it cover? */
export const InviteCheckRequest = z.strictObject({ token: InviteToken, visitorTypeId: z.uuid() });
export type InviteCheckRequest = z.input<typeof InviteCheckRequest>;

export const InviteCheckResponse = z.object({
  /** 'other_site': kept, for that site's poster; 'ended': the phone forgets it. */
  state: z.enum(['open', 'ended', 'other_site']),
  /** The agreements signed through it that are still current. */
  covered: z.array(CoveredAgreement),
  /** The site's current safety video was watched through it (decision 0089). */
  videoWatched: z.boolean(),
});
export type InviteCheckResponse = z.infer<typeof InviteCheckResponse>;
