// Contracts for a site changing its own content: visitor types, their
// questions, and agreement wording. Agreement wording is never edited in
// place: a change publishes a new revision, and every earlier signature keeps
// pointing at the words that were actually signed.
import { z } from 'zod';
import { AGREEMENT_REUSE, REUSE_MAX_MONTHS } from './reuse.ts';
import {
  DOCUMENT_KINDS,
  DocumentKind,
  ExpiredDocuments,
  FieldLabels,
  Language,
  Questions,
} from './content.ts';

const bounded = (max: number) => z.string().trim().min(1).max(max);
const text = (max: number) => z.strictObject({ en: bounded(max), es: bounded(max).optional() });

export const NameText = text(80);
export const TitleText = text(200);
export const WordingText = text(20_000);

/** Title and wording go together: Spanish for both, or for neither. */
const sameLanguages = (v: {
  title: { es?: string | undefined };
  body: { es?: string | undefined };
}) => (v.title.es === undefined) === (v.body.es === undefined);
const sameLanguagesMessage = { error: 'Give the title and wording in the same languages' };

/** How long one signature covers a returning visitor (decision 0035). */
export const AgreementReuse = z.enum(AGREEMENT_REUSE);
export type AgreementReuse = z.infer<typeof AgreementReuse>;
const ReuseMonths = z.int().min(1).max(REUSE_MAX_MONTHS).nullable();
/** 'months' and only 'months' carries a number. */
const reuseShape = (v: { reuse?: string | undefined; reuseMonths?: number | null | undefined }) =>
  (v.reuse === 'months') === (v.reuseMonths !== null && v.reuseMonths !== undefined);
const reuseShapeMessage = { error: 'Give a number of months for "every N months", and only then' };

export const EditableAgreement = z.object({
  id: z.uuid(),
  key: z.string(),
  requireSignature: z.boolean(),
  retired: z.boolean(),
  reuse: AgreementReuse,
  reuseMonths: ReuseMonths,
  revision: z.int(),
  title: TitleText,
  body: WordingText,
  /** How many signatures exist against any revision of this agreement. */
  signatureCount: z.int(),
});
export type EditableAgreement = z.infer<typeof EditableAgreement>;

export const EditableVisitorType = z.object({
  id: z.uuid(),
  key: z.string(),
  name: NameText,
  active: z.boolean(),
  questions: Questions,
  /** The agreements this type signs, in the order they are shown. */
  agreementIds: z.array(z.uuid()),
  documents: z.array(DocumentKind),
});
export type EditableVisitorType = z.infer<typeof EditableVisitorType>;

export const SiteSettings = z.strictObject({
  expiredDocuments: ExpiredDocuments,
  /** How long visit records and signed agreements are kept (decision 0021). */
  retentionYears: z.int().min(1).max(7),
});
export type SiteSettings = z.infer<typeof SiteSettings>;

export const Host = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  language: Language,
  /**
   * The newest alert to this host's address did not go through (decision
   * 0081). Staff screens only: the visitor's list carries names alone.
   */
  alertFailed: z.boolean(),
});
export type Host = z.infer<typeof Host>;

export const HostInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  language: Language,
});
export type HostInput = z.input<typeof HostInput>;

export const SiteContent = z.object({
  visitorTypes: z.array(EditableVisitorType),
  agreements: z.array(EditableAgreement),
  settings: SiteSettings,
  /** The people visitors can ask for, in the order shown. */
  hosts: z.array(Host),
  /** The site's own words for some visitor details fields (decision 0078). */
  fieldLabels: FieldLabels,
});
export type SiteContent = z.infer<typeof SiteContent>;

export const VisitorTypeCreate = z.strictObject({ name: NameText });
export type VisitorTypeCreate = z.input<typeof VisitorTypeCreate>;

/** A copy of a visitor type (decision 0078): the new type's id, with the content it is now in. */
export const VisitorTypeDuplicated = z.object({ id: z.uuid(), content: SiteContent });
export type VisitorTypeDuplicated = z.infer<typeof VisitorTypeDuplicated>;

export const VisitorTypeUpdate = z.strictObject({
  name: NameText,
  active: z.boolean(),
  questions: Questions,
  agreementIds: z.array(z.uuid()).max(10),
  documents: z.array(DocumentKind).max(DOCUMENT_KINDS.length).default([]),
});
export type VisitorTypeUpdate = z.input<typeof VisitorTypeUpdate>;
/** After validation, with defaults applied, as the API uses it. */
export type VisitorTypeUpdateData = z.output<typeof VisitorTypeUpdate>;

export const AgreementCreate = z
  .strictObject({
    title: TitleText,
    body: WordingText,
    requireSignature: z.boolean(),
    reuse: AgreementReuse.default('every_visit'),
    reuseMonths: ReuseMonths.default(null),
  })
  .refine(sameLanguages, sameLanguagesMessage)
  .refine(reuseShape, reuseShapeMessage);
export type AgreementCreate = z.input<typeof AgreementCreate>;

export const AgreementRevisionCreate = z
  .strictObject({ title: TitleText, body: WordingText })
  .refine(sameLanguages, sameLanguagesMessage);
export type AgreementRevisionCreate = z.input<typeof AgreementRevisionCreate>;

export const AgreementSettings = z
  .strictObject({
    requireSignature: z.boolean(),
    retired: z.boolean(),
    // Required, so a caller changing something else never resets the rule.
    reuse: AgreementReuse,
    reuseMonths: ReuseMonths,
  })
  .refine(reuseShape, reuseShapeMessage);
export type AgreementSettings = z.input<typeof AgreementSettings>;
