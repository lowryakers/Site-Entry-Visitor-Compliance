// Contracts for the public sign-in flow: what a visitor's phone loads after
// scanning a QR code, what it sends to sign in, and the pass it gets back.
import { z } from 'zod';
import { Key, Language, LocalizedText, Questions } from './content.ts';

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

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
});
export type EntryAgreement = z.infer<typeof EntryAgreement>;

export const EntryVisitorType = z.object({
  id: z.uuid(),
  key: Key,
  name: LocalizedText,
  questions: Questions,
  agreements: z.array(EntryAgreement),
});
export type EntryVisitorType = z.infer<typeof EntryVisitorType>;

export const EntryConfig = z.object({
  site: z.object({
    organizationName: z.string(),
    locationName: z.string(),
    /** The site's logo, if it has one. */
    logoUrl: z.string().nullable(),
    /** A shared tablet at the site, not a visitor's own phone: nothing is remembered between visitors. */
    kiosk: z.boolean(),
  }),
  visitorTypes: z.array(EntryVisitorType),
});
export type EntryConfig = z.infer<typeof EntryConfig>;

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
  person: z.strictObject({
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
    phone: optionalText(40),
    company: optionalText(160),
  }),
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
});
export type VisitPass = z.infer<typeof VisitPass>;

export const SignInResponse = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('signed_in'),
    /** Shown once. The phone keeps it to show the pass and to sign out. */
    passToken: z.string(),
    pass: VisitPass,
  }),
  // A screening answer stopped the sign-in. Not an error: the visitor did
  // nothing wrong, and the site has a message for them.
  z.object({ outcome: z.literal('blocked'), message: LocalizedText }),
]);
export type SignInResponse = z.infer<typeof SignInResponse>;
