// Customer-facing content: localized text, sign-in questions, and industry packs.
import { z } from 'zod';
import { AGREEMENT_REUSE, REUSE_MAX_MONTHS } from './reuse.ts';

import { LANGUAGES } from './locale.ts';

export { LANGUAGES, localize } from './locale.ts';
export const Language = z.enum(LANGUAGES);
export type Language = z.infer<typeof Language>;

const text = z.string().trim().min(1);

/** Text a customer writes. English is required; Spanish is optional. */
export const LocalizedText = z.strictObject({ en: text, es: text.optional() });
export type LocalizedText = z.infer<typeof LocalizedText>;

/** Text we ship in a pack. Every pack is fully bilingual. */
export const BilingualText = z.strictObject({ en: text, es: text });

/**
 * A site's own words for a visitor details field (decision 0069). A field
 * left out keeps the app's wording, in both languages. The fields that can be
 * renamed are the ones whose meaning changes from site to site: the company line ("Carrier",
 * "Farm") and who the visitor is here to see ("Department", "Dock office").
 */
export const FIELD_LABEL_KEYS = ['company', 'host'] as const;
export type FieldLabelKey = (typeof FIELD_LABEL_KEYS)[number];
const fieldLabel = z.strictObject({
  en: z.string().trim().min(1).max(80),
  es: z.string().trim().min(1).max(80).optional(),
});
export const FieldLabels = z.strictObject({
  company: fieldLabel.optional(),
  host: fieldLabel.optional(),
});
export type FieldLabels = z.infer<typeof FieldLabels>;

export const Key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase letters, digits and _');

// ── Questions asked at sign-in ──────────────────────────────────────────────
// Built from one definition for both customer content (LocalizedText) and pack
// content (BilingualText), so the two can never drift apart.

const ShowIf = z.strictObject({ question: Key, equals: Key });

/** The parts of a question the list-level rules look at, whatever its text type. */
interface QuestionView {
  key: string;
  type: 'text' | 'yes_no' | 'choice';
  showIf?: { question: string; equals: string };
  allowedAnswer?: unknown;
  blockedMessage?: unknown;
  options?: { value: string }[];
}

function checkQuestionList(qs: QuestionView[], issue: (message: string) => void): void {
  if (new Set(qs.map((q) => q.key)).size !== qs.length) issue('question keys must be unique');
  qs.forEach((q, index) => {
    if ((q.allowedAnswer === undefined) !== (q.blockedMessage === undefined)) {
      issue(`${q.key}: a screening question needs both allowedAnswer and blockedMessage`);
    }
    const condition = q.showIf;
    if (!condition) return;
    const earlier = qs.slice(0, index).find((e) => e.key === condition.question);
    if (!earlier) {
      issue(`${q.key}: showIf must refer to an earlier question`);
      return;
    }
    const possible =
      earlier.type === 'yes_no' ? ['yes', 'no'] : (earlier.options ?? []).map((o) => o.value);
    if (!possible.includes(condition.equals)) {
      issue(`${q.key}: showIf.equals is not a possible answer to ${earlier.key}`);
    }
  });
}

function questionSchemas<T extends z.ZodType, E extends z.ZodRawShape>(textSchema: T, extra: E) {
  const base = {
    key: Key,
    label: textSchema,
    required: z.boolean().default(true),
    // Ask only when an earlier question was answered this way (see rules.ts).
    showIf: ShowIf.optional(),
    ...extra,
  };
  const question = z.discriminatedUnion('type', [
    z.strictObject({
      ...base,
      type: z.literal('text'),
      maxLength: z.int().min(1).max(500).default(200),
    }),
    z.strictObject({
      ...base,
      type: z.literal('yes_no'),
      // A screening question: any other answer stops the sign-in, and the
      // visitor is shown `blockedMessage` (e.g. "please see reception").
      allowedAnswer: z.enum(['yes', 'no']).optional(),
      blockedMessage: textSchema.optional(),
    }),
    z.strictObject({
      ...base,
      type: z.literal('choice'),
      options: z
        .array(z.strictObject({ value: Key, label: textSchema }))
        .min(2)
        .max(20),
    }),
  ]);
  const questions = z
    .array(question)
    .max(30)
    .superRefine((qs, ctx) => {
      checkQuestionList(qs as unknown as QuestionView[], (message) => {
        ctx.addIssue({ code: 'custom', message });
      });
    });
  return { question, questions };
}

const customer = questionSchemas(LocalizedText, {});
export const Question = customer.question;
export type Question = z.infer<typeof Question>;
export const Questions = customer.questions;

// Pack questions can be marked essential: the lean setup keeps only those.
const packQuestions = questionSchemas(BilingualText, {
  essential: z.boolean().default(false),
}).questions;

// ── Documents ───────────────────────────────────────────────────────────────
// What a visitor can be asked to bring. A fixed list: each kind's wording is in
// the app's own catalogs, in both languages, not typed by each site.
export const DOCUMENT_KINDS = ['insurance'] as const;
export const DocumentKind = z.enum(DOCUMENT_KINDS);
export type DocumentKind = z.infer<typeof DocumentKind>;

/** What a site does when a visitor's document has expired or is missing. */
export const ExpiredDocuments = z.enum(['warn', 'block']);
export type ExpiredDocuments = z.infer<typeof ExpiredDocuments>;

// ── Industry packs ──────────────────────────────────────────────────────────
// A pack is data. It sets up a new customer's visitor types, questions and
// agreements for their industry. Adding a pack is adding a file to packs/;
// it needs no code. Pack content is always fully bilingual.

export const Pack = z
  .strictObject({
    id: Key,
    version: z.int().min(1),
    // Sign-up offers reviewed packs, and any pack marked signUp "offer"
    // (decision 0033). ALLOW_DRAFT_PACKS offers every pack, in development and staging.
    status: z.enum(['draft', 'reviewed']),
    signUp: z.enum(['offer', 'hide']).default('hide'),
    name: BilingualText,
    description: BilingualText,
    agreements: z
      .array(
        z
          .strictObject({
            key: Key,
            requireSignature: z.boolean().default(true),
            // Kept in the lean setup.
            essential: z.boolean().default(false),
            // How long one signature covers a returning visitor (decision 0035).
            reuse: z.enum(AGREEMENT_REUSE).default('every_visit'),
            reuseMonths: z.int().min(1).max(REUSE_MAX_MONTHS).nullable().default(null),
            title: BilingualText,
            body: BilingualText,
          })
          .refine((a) => (a.reuse === 'months') === (a.reuseMonths !== null), {
            error: 'Give reuseMonths for "months", and only then',
          })
          .refine((a) => a.reuse === 'every_visit' || a.requireSignature, {
            error: 'Only an agreement visitors sign can be reused',
          }),
      )
      .max(10),
    visitorTypes: z
      .array(
        z.strictObject({
          key: Key,
          name: BilingualText,
          questions: packQuestions,
          agreements: z.array(Key),
          /** Documents this type is asked for at sign-in, in both setups. */
          documents: z.array(DocumentKind).max(DOCUMENT_KINDS.length).default([]),
        }),
      )
      .min(1)
      .max(10),
  })
  .superRefine((pack, ctx) => {
    const unique = (keys: string[], what: string) => {
      if (new Set(keys).size !== keys.length) {
        ctx.addIssue({ code: 'custom', message: `${what} keys must be unique` });
      }
    };
    unique(
      pack.agreements.map((a) => a.key),
      'agreement',
    );
    unique(
      pack.visitorTypes.map((t) => t.key),
      'visitor type',
    );
    const known = new Set(pack.agreements.map((a) => a.key));
    for (const t of pack.visitorTypes) {
      unique(t.agreements, `${t.key} agreement`);
      for (const a of t.agreements) {
        if (!known.has(a))
          ctx.addIssue({ code: 'custom', message: `${t.key} uses unknown agreement ${a}` });
      }
      // In the lean setup a question may only depend on a question that is also kept.
      for (const q of t.questions) {
        const dependsOn = q.showIf && t.questions.find((e) => e.key === q.showIf?.question);
        if (q.essential && dependsOn && !dependsOn.essential) {
          ctx.addIssue({
            code: 'custom',
            message: `${t.key}.${q.key} is essential but depends on ${dependsOn.key}, which is not`,
          });
        }
      }
    }
  });
export type Pack = z.infer<typeof Pack>;

export const SETUPS = ['lean', 'full'] as const;
export const Setup = z.enum(SETUPS);
export type Setup = z.infer<typeof Setup>;

/** Whether a pack offers a lean setup: it marks at least one item essential. */
export const hasLeanSetup = (pack: Pack): boolean =>
  pack.agreements.some((a) => a.essential) ||
  pack.visitorTypes.some((t) => t.questions.some((q) => q.essential));

/**
 * The content a new customer gets. Full: everything. Lean: only the essential
 * questions and agreements, for sites that want the minimum their policy needs.
 * Either way it becomes the customer's own content, which they can then change.
 */
export function packContent(pack: Pack, setup: Setup): Pack {
  if (setup === 'full') return pack;
  const agreements = pack.agreements.filter((a) => a.essential);
  const kept = new Set(agreements.map((a) => a.key));
  return {
    ...pack,
    agreements,
    visitorTypes: pack.visitorTypes.map((t) => ({
      ...t,
      questions: t.questions.filter((q) => q.essential),
      agreements: t.agreements.filter((a) => kept.has(a)),
    })),
  };
}
