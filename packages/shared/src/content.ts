// Customer-facing content: localized text, sign-in questions, and industry packs.
import { z } from 'zod';

export const LANGUAGES = ['en', 'es'] as const;
export const Language = z.enum(LANGUAGES);
export type Language = z.infer<typeof Language>;

const text = z.string().trim().min(1);

/** Text a customer writes. English is required; Spanish is optional. */
export const LocalizedText = z.strictObject({ en: text, es: text.optional() });
export type LocalizedText = z.infer<typeof LocalizedText>;

/** Text we ship in a pack. Every pack is fully bilingual. */
export const BilingualText = z.strictObject({ en: text, es: text });

/** The text to show in a language, falling back to English. */
export function localize(value: LocalizedText, language: Language): string {
  return (language === 'es' ? value.es : undefined) ?? value.en;
}

export const Key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase letters, digits and _');

// ── Questions asked at sign-in ──────────────────────────────────────────────
// Built from one definition for both customer content (LocalizedText) and pack
// content (BilingualText), so the two can never drift apart.

function questionSchemas<T extends z.ZodType>(textSchema: T) {
  const base = { key: Key, label: textSchema, required: z.boolean().default(true) };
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
    .refine(
      (qs) => new Set(qs.map((q) => q.key)).size === qs.length,
      'question keys must be unique',
    )
    .refine(
      (qs) =>
        qs.every((q) => {
          const screening = q as { allowedAnswer?: unknown; blockedMessage?: unknown };
          return (
            (screening.allowedAnswer === undefined) === (screening.blockedMessage === undefined)
          );
        }),
      'a screening question needs both allowedAnswer and blockedMessage',
    );
  return { question, questions };
}

const customer = questionSchemas(LocalizedText);
export const Question = customer.question;
export type Question = z.infer<typeof Question>;
export const Questions = customer.questions;

const packQuestions = questionSchemas(BilingualText).questions;

// ── Industry packs ──────────────────────────────────────────────────────────
// A pack is data. It sets up a new customer's visitor types, questions and
// agreements for their industry. Adding a pack is adding a file to packs/;
// it needs no code. Pack content is always fully bilingual.

export const Pack = z
  .strictObject({
    id: Key,
    version: z.int().min(1),
    // Draft packs work in development and tests; sign-up offers only reviewed ones.
    status: z.enum(['draft', 'reviewed']),
    name: BilingualText,
    description: BilingualText,
    agreements: z
      .array(
        z.strictObject({
          key: Key,
          requireSignature: z.boolean().default(true),
          title: BilingualText,
          body: BilingualText,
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
    }
  });
export type Pack = z.infer<typeof Pack>;
