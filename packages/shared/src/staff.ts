// Contracts for the site's own screens: who is on site, the visit log, one
// visit in full, and the QR codes the site has.
import { z } from 'zod';
import { Language, LocalizedText } from './content.ts';

const instant = z.iso.datetime({ offset: true });

export const SignedOutMethod = z.enum(['self', 'host', 'replaced', 'auto']);
export type SignedOutMethod = z.infer<typeof SignedOutMethod>;

export const VisitSummary = z.object({
  id: z.uuid(),
  visitorName: z.string(),
  company: z.string().nullable(),
  visitorTypeName: LocalizedText,
  locationName: z.string(),
  hostName: z.string().nullable(),
  signedInAt: instant,
  signedOutAt: instant.nullable(),
  signedOutMethod: SignedOutMethod.nullable(),
  /** The staff member who signed the visitor out, when one did. */
  signedOutBy: z.string().nullable(),
});
export type VisitSummary = z.infer<typeof VisitSummary>;
export const VisitSummaries = z.array(VisitSummary);

export const VisitLogQuery = z.strictObject({
  /** Visits signed in on or after this instant. */
  from: instant.optional(),
  /** Visits signed in before this instant. */
  to: instant.optional(),
  /** Matches name, email or company. */
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type VisitLogQuery = z.input<typeof VisitLogQuery>;

export const VisitDetail = VisitSummary.extend({
  email: z.string().nullable(),
  phone: z.string().nullable(),
  language: Language,
  answers: z.array(
    z.object({
      key: z.string(),
      label: LocalizedText,
      answer: z.string().nullable(),
      /** For a choice: the option's wording as shown. Absent for visits recorded before this was kept. */
      answerLabel: LocalizedText.optional(),
    }),
  ),
  signatures: z.array(
    z.object({
      agreementTitle: LocalizedText,
      revision: z.int(),
      language: Language,
      signedName: z.string(),
      method: z.enum(['drawn', 'typed']),
      drawing: z.string().nullable(),
      contentSha256: z.string(),
      signedAt: instant,
    }),
  ),
});
export type VisitDetail = z.infer<typeof VisitDetail>;

export const EntryPointInfo = z.object({
  id: z.uuid(),
  label: z.string(),
  locationName: z.string(),
  /** The QR code's link, or null for an entry point created before links were kept. */
  url: z.string().nullable(),
});
export const EntryPointInfos = z.array(EntryPointInfo);

export const Branding = z.object({ logoUrl: z.string().nullable() });
export type Branding = z.infer<typeof Branding>;
export type EntryPointInfo = z.infer<typeof EntryPointInfo>;
