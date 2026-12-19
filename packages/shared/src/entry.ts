// Contracts for the public sign-in flow: what a visitor's phone loads after
// scanning a QR code, what it sends to sign in, and the pass it gets back.
import { z } from 'zod';
import {
  DocumentKind,
  ExpiredDocuments,
  FieldLabels,
  Key,
  Language,
  LocalizedText,
  Questions,
} from './content.ts';
import { looksLikePhone } from './rules.ts';
import { SignInBooking } from './scheduling.ts';
import { SiteSafetyVideo } from './safety-video.ts';
import { UploadMode } from './uploads.ts';
import { ErrorCode } from './errors.ts';

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
/** A pass token: 24 random bytes, base64url (the server's newToken, or a phone's own). */
export const PassToken = z.string().regex(/^[A-Za-z0-9_-]{32}$/);

export { SIGNATURE_VIEWBOX } from './locale.ts';

/** A drawn signature as SVG path data in a 600×200 box. Commands M and L only. */
export const SignatureDrawing = z
  .string()
  .max(100_000)
  .regex(
    /^(?:[ML]-?\d+(?:\.\d+)? -?\d+(?:\.\d+)?\s?)+$/,
    'signature path may contain only M and L commands',
  );

export const EntryAgreement = z.object({
  revisionId: z.uuid(),
  key: Key,
  requireSignature: z.boolean(),
  title: LocalizedText,
  body: LocalizedText,
  /** The hash of the exact words in each language offered. Echoed back on signing. */
  contentHash: z.partialRecord(Language, Sha256),
  /** A returning visitor may be covered by an earlier signature (decision 0035). */
  reusable: z.boolean(),
});
export type EntryAgreement = z.infer<typeof EntryAgreement>;

/** The token a visitor's own phone is given, and shows on its next visit. */
const ReturningToken = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

/** An agreement a returning visitor already signed, and the day they signed it (site time). */
export const CoveredAgreement = z.object({ revisionId: z.uuid(), signedOn: z.iso.date() });
export type CoveredAgreement = z.infer<typeof CoveredAgreement>;

/** What a returning phone asks before showing the agreements (decision 0035). */
export const ReturningRequest = z.strictObject({
  token: ReturningToken,
  email: z.string().trim().toLowerCase().max(254),
  visitorTypeId: z.uuid(),
});
export type ReturningRequest = z.input<typeof ReturningRequest>;

/** Empty whenever nothing can be reused, for whatever reason: nothing says why. */
export const ReturningResponse = z.object({ covered: z.array(CoveredAgreement) });
export type ReturningResponse = z.infer<typeof ReturningResponse>;

export const EntryVisitorType = z.object({
  id: z.uuid(),
  key: Key,
  name: LocalizedText,
  questions: Questions,
  agreements: z.array(EntryAgreement),
  /** Documents this type is asked for. */
  documents: z.array(DocumentKind),
});
export type EntryVisitorType = z.infer<typeof EntryVisitorType>;

export const EntryConfig = z.object({
  site: z.object({
    organizationName: z.string(),
    locationName: z.string(),
    /** The site's logo, if it has one. */
    logoUrl: z.string().nullable(),
    /** The site's own color for the header bar and main button; null: Entrisa's. */
    brandColor: z
      .string()
      .regex(/^#[0-9A-F]{6}$/)
      .nullable(),
    /** A greeting on the first screen, in the visitor's language. Plain text. */
    welcome: LocalizedText.nullable(),
    /** A shared tablet at the site, not a visitor's own phone: nothing is remembered between visitors. */
    kiosk: z.boolean(),
    /** Whether an expired or missing document stops sign-in ('block') or is flagged for staff ('warn'). */
    expiredDocuments: ExpiredDocuments,
    /** The people a visitor can say they are here to see. Names only; never their email. */
    hosts: z.array(z.object({ id: z.uuid(), name: z.string() })),
    /** The site takes bookings (decision 0047): a visitor may give a booking code. */
    bookings: z.boolean(),
    /** The made-up demo site (decision 0049): a banner, made-up details, no uploads. */
    demo: z.boolean(),
    /**
     * How a document's file is sent (decision 0058): 'direct' to the private
     * bucket with a signed URL, or 'inline' inside the sign-in (no bucket).
     */
    uploads: UploadMode,
    /**
     * Show "Visitor sign-in by Entrisa" at the bottom of the screens (decision
     * 0055): the site has not turned it off, and this is not a shared kiosk.
     */
    entrisaLink: z.boolean(),
    /** The site's own words for some details fields (decision 0078); a field left out keeps the app's. */
    fieldLabels: FieldLabels.default({}),
    /**
     * What to say when this page cannot load or send within 8 seconds
     * (decision 0072). The phone keeps it from its last load, so it is there
     * when the network is not. sentence null: the default.
     */
    fallback: z.object({ sentence: LocalizedText.nullable(), phone: z.string().nullable() }),
    /** The site's safety video (decision 0089); null when it has none. */
    safetyVideo: SiteSafetyVideo.nullable(),
    /**
     * The site's time zone (IANA), so the page counts a document's expiry by
     * the site's own date, as the server does (decision 0096).
     */
    timezone: z.string().min(1),
    /**
     * A certificate of insurance is read as it is chosen, for the visitor to
     * check (decision 0109). False: today's form, the date typed.
     */
    aiReading: z.boolean().default(false),
  }),
  visitorTypes: z.array(EntryVisitorType),
});
export type EntryConfig = z.infer<typeof EntryConfig>;

/** The largest document a visitor can upload. Phones shrink photos well below this first. */
const DOCUMENT_KINDS_MAX = 5;

export const DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;

const day = z.iso.date();

/** A document given at sign-in: a new upload, or one this phone uploaded before. */
export const SignInDocument = z.union([
  z.strictObject({
    kind: DocumentKind,
    /** The last day it covers, as the visitor reads it off the document. */
    expiresOn: day,
    /** The file, base64-encoded. Its type is read from its own bytes, not declared. */
    data: z
      .string()
      .max(Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
  z.strictObject({
    kind: DocumentKind,
    /**
     * A file already sent to the bucket (decision 0058): the id the upload
     * was issued with. Its expiry date was given then.
     */
    uploadId: z.uuid(),
  }),
  z.strictObject({
    kind: DocumentKind,
    /** The token the phone was given when it uploaded this document. */
    token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  }),
]);

/** A document already on file, as the visitor's phone is shown it. */
export const EntryDocument = z.object({ kind: DocumentKind, expiresOn: day });
export type EntryDocument = z.infer<typeof EntryDocument>;

const name = z.string().trim().min(1).max(80);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .optional();

export const SignInRequest = z.strictObject({
  visitorTypeId: z.uuid(),
  language: Language,
  person: z
    .strictObject({
      firstName: name,
      lastName: name,
      email: z
        .string()
        .trim()
        .toLowerCase()
        .max(254)
        .transform((v) => (v === '' ? undefined : v))
        .pipe(z.email().optional())
        .optional(),
      // Kept as typed (trimmed); it has to be a phone number (decision 0044).
      phone: optionalText(40).refine((v) => v === undefined || looksLikePhone(v), {
        error: 'phone number is not valid',
      }),
      company: optionalText(160),
    })
    // A way to reach them: an email or a phone, on every entry point, kiosk
    // included (decision 0044). Each one given is checked above.
    .refine((p) => p.email !== undefined || p.phone !== undefined, {
      error: 'email or phone is required',
      path: ['email'],
    }),
  /** Who they are here to see, from the site's list. They are told by email. */
  hostId: z.uuid().optional(),
  /** Typed instead, at a site with no list. Not alerted. */
  hostName: optionalText(120),
  /** Answers by question key: free text, 'yes' / 'no', or a choice value. */
  answers: z.record(Key, z.string().trim().max(500)),
  signatures: z
    .array(
      z.strictObject({
        revisionId: z.uuid(),
        /** The hash the phone was given with the wording it showed. */
        contentHash: Sha256,
        signedName: z.string().trim().min(1).max(160),
        drawing: SignatureDrawing.optional(),
      }),
    )
    .max(10),
  documents: z.array(SignInDocument).max(DOCUMENT_KINDS_MAX).default([]),
  /**
   * Documents the visitor had but the site would not take today (its daily
   * upload limit), sent again without them (decision 0048). Honoured only when
   * the site really is at its limit.
   */
  uploadsRefused: z.array(DocumentKind).max(DOCUMENT_KINDS_MAX).optional(),
  /** The token this phone was given at an earlier sign-in, if it has one. */
  returningToken: ReturningToken.optional(),
  /** A booking to attach this visit to: the details link's token, or the typed code (decision 0047). */
  booking: SignInBooking.optional(),
  /**
   * The invite this phone opened before arriving (decision 0088): the visit
   * takes the agreements signed through it. Checked again here; never trusted.
   */
  inviteToken: z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,64}$/)
    .optional(),
  /**
   * A kiosk tablet's own id for this sign-in (decision 0090): sent with
   * signal, and kept with it if the answer does not come, so the two can only
   * ever be one visit.
   */
  clientId: z.uuid().optional(),
  /**
   * A visitor's own phone's pass for this sign-in, made on the phone with its
   * id (decision 0094): the same pass whether the sign-in arrives now or is
   * kept and sent later, so the phone can show it and sign out with it before
   * the server has answered. 192 random bits, as a pass the server makes.
   * Only with clientId; never from a kiosk.
   */
  passToken: PassToken.optional(),
  /**
   * The site's safety video, played to the end at the gate just now without
   * skipping ahead (decision 0089): its id. Left out when it was watched
   * before (the invite or an earlier visit, which the site checks itself).
   */
  safetyVideoWatched: z.uuid().optional(),
  /**
   * Watched on the visitor's own phone from the gate's code (decision 0089):
   * the ticket's token. The site checks it was watched to the end, for the
   * current version, at this site, and takes it once.
   */
  safetyVideoTicket: z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,64}$/)
    .optional(),
});
/** What the phone sends. */
export type SignInRequest = z.input<typeof SignInRequest>;
/** The same request after validation and normalization, as the API uses it. */
export type SignInData = z.output<typeof SignInRequest>;

export const VisitPass = z.object({
  visitorName: z.string(),
  company: z.string().nullable(),
  visitorTypeName: LocalizedText,
  organizationName: z.string(),
  locationName: z.string(),
  hostName: z.string().nullable(),
  signedInAt: z.iso.datetime({ offset: true }),
  signedOutAt: z.iso.datetime({ offset: true }).nullable(),
  /** Show "Visitor sign-in by Entrisa" under the pass (decision 0055); as on EntryConfig. */
  entrisaLink: z.boolean(),
});
export type VisitPass = z.infer<typeof VisitPass>;

export const SignInResponse = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('signed_in'),
    /** Shown once. The phone keeps it to show the pass and to sign out. */
    passToken: z.string(),
    pass: VisitPass,
    /**
     * Each document uploaded in this sign-in, with the token that offers it
     * again on this phone's next visit. Shown once.
     */
    documents: z.array(EntryDocument.extend({ token: z.string() })),
    /**
     * Each file sent to the bucket for this sign-in and where it stands
     * (decision 0058): 'received' (checked and on file) or 'waiting' (the
     * bucket had not confirmed it yet; it is checked again in the background).
     */
    uploads: z
      .array(
        z.object({
          kind: DocumentKind,
          uploadId: z.uuid(),
          status: z.enum(['received', 'waiting']),
        }),
      )
      .default([]),
    /** Agreements this visit was covered for by an earlier signature (decision 0035). */
    covered: z.array(CoveredAgreement),
    /** For the phone to keep and show next time. Never given to a kiosk. */
    returningToken: z.string().optional(),
    /** The booking this visit was attached to, if any (decision 0047). */
    // The code only when the visitor gave the link or the code: a company name
    // alone never reveals it. The time is shown in the site's zone.
    booking: z
      .object({
        code: z.string().nullable(),
        startsAt: z.iso.datetime({ offset: true }),
        timezone: z.string(),
      })
      .nullable(),
  }),
  // A screening answer stopped the sign-in. Not an error: the visitor did
  // nothing wrong, and the site has a message for them.
  z.object({ outcome: z.literal('blocked'), message: LocalizedText }),
]);
export type SignInResponse = z.infer<typeof SignInResponse>;

/**
 * The screening answers, checked when the visitor continues from the
 * questions (decision 0091): the same check as at sign-in, before any
 * document, agreement or signature. The person and host are only for the
 * refusal's record and the host's notice, as at sign-in.
 */
export const ScreeningRequest = SignInRequest.pick({
  visitorTypeId: true,
  language: true,
  person: true,
  hostId: true,
  hostName: true,
  answers: true,
});
export type ScreeningRequest = z.input<typeof ScreeningRequest>;
export type ScreeningData = z.output<typeof ScreeningRequest>;

/** Go on, or the site's stop message. Never which question or answer stopped it. */
export const ScreeningResponse = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('passed') }),
  z.object({ outcome: z.literal('blocked'), message: LocalizedText }),
]);
export type ScreeningResponse = z.infer<typeof ScreeningResponse>;

/**
 * A staff preview of signing in (decision 0057): the visitor's request without
 * files, a returning phone or a booking. Strict, so a file sent anyway is refused.
 */
export const PreviewSignInRequest = SignInRequest.omit({
  clientId: true,
  passToken: true,
  documents: true,
  uploadsRefused: true,
  returningToken: true,
  booking: true,
  inviteToken: true,
  safetyVideoWatched: true,
  safetyVideoTicket: true,
});
export type PreviewSignInRequest = z.input<typeof PreviewSignInRequest>;
export type PreviewSignInData = z.output<typeof PreviewSignInRequest>;

/** The pass the visitor would get, or the site's stop message. Nothing was saved. */
export const PreviewSignInResponse = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('preview'), pass: VisitPass }),
  z.object({ outcome: z.literal('blocked'), message: LocalizedText }),
]);
export type PreviewSignInResponse = z.infer<typeof PreviewSignInResponse>;

/**
 * A sign-in a kiosk tablet finished with no signal and sends when the signal is
 * back (decision 0090). It carries its own id, so a resend is the same sign-in,
 * and the tablet's clock twice: when it was finished and when it was sent, so
 * the API can show the tablet's time beside its own.
 *
 * Never a screening answer: only whether screening was passed or stopped
 * (decision 0021). A refusal carries the visitor's name and contact, as a
 * refusal online is recorded, and nothing else.
 */
export const OfflineSignInRequest = SignInRequest.omit({
  clientId: true,
  // A phone's ticket cannot be checked by a tablet with no signal (decision
  // 0089). A video played to the end at the gate before the signal dropped is
  // sent as online (safetyVideoWatched).
  safetyVideoTicket: true,
  documents: true,
  uploadsRefused: true,
  returningToken: true,
  booking: true,
  inviteToken: true,
}).extend({
  clientId: z.uuid(),
  /** The tablet's clock when the visitor finished. */
  recordedAt: z.iso.datetime({ offset: true }),
  /** The tablet's clock when this was sent. */
  sentAt: z.iso.datetime({ offset: true }),
  screening: z.enum(['passed', 'stopped']),
  /**
   * Files kept on the tablet until now, sent inside the request, or files that
   * reached the bucket before the signal dropped, named by their upload id.
   */
  documents: z
    .array(
      z.union([
        z.strictObject({
          kind: DocumentKind,
          expiresOn: day,
          data: z
            .string()
            .max(Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/),
        }),
        z.strictObject({ kind: DocumentKind, uploadId: z.uuid() }),
      ]),
    )
    .max(DOCUMENT_KINDS_MAX)
    .default([]),
});
export type OfflineSignInRequest = z.input<typeof OfflineSignInRequest>;
export type OfflineSignInData = z.output<typeof OfflineSignInRequest>;

/** The same answer however many times one sign-in is sent. */
export const OfflineSignInResponse = z.object({
  clientId: z.uuid(),
  outcome: z.enum(['signed_in', 'stopped']),
  receivedAt: z.iso.datetime({ offset: true }),
});
export type OfflineSignInResponse = z.infer<typeof OfflineSignInResponse>;

/** At most this many kept sign-ins in one request; one with a file goes alone. */
export const OFFLINE_BATCH_MAX = 25;

/** Kept sign-ins, oldest first. Each is stored, or refused, on its own. */
export const OfflineBatchRequest = z.strictObject({
  signIns: z.array(OfflineSignInRequest).min(1).max(OFFLINE_BATCH_MAX),
});
export type OfflineBatchRequest = z.input<typeof OfflineBatchRequest>;

/** One answer per sign-in, in the order sent. */
export const OfflineBatchResponse = z.object({
  results: z.array(
    z.union([
      OfflineSignInResponse,
      z.object({
        clientId: z.uuid(),
        error: z.object({ code: ErrorCode, message: z.string() }),
      }),
    ]),
  ),
});
export type OfflineBatchResponse = z.infer<typeof OfflineBatchResponse>;

/**
 * A sign-out a visitor's own phone made with no signal (decision 0094), sent
 * later to its pass: the phone's clock when they tapped Sign out, and when it
 * sent it. The visit is closed when the server receives it; the phone's time
 * is kept beside it.
 */
export const OfflineSignOutRequest = z.strictObject({
  recordedAt: z.iso.datetime({ offset: true }),
  sentAt: z.iso.datetime({ offset: true }),
});
export type OfflineSignOutRequest = z.infer<typeof OfflineSignOutRequest>;
