// Draft a setup from the paper form (decision 0080). On wherever the server
// has the model's key (ANTHROPIC_API_KEY). An owner or admin sends a photo, a
// PDF or the pasted text of the BLANK sign-in form the site uses today, never
// a filled-in copy; a reader (a model behind a provider interface) drafts
// visitor types, yes or no questions and agreements from it, and the form is
// deleted the moment the draft is made or fails. The draft must pass the same
// Pack validation as packs/. Nothing reaches the site until the owner previews
// and approves each visitor type, one at a time.
import { z } from 'zod';
import { BilingualText, Key, Pack } from './content.ts';
import { PAPER_FORM_TEXT_MAX } from './rules.ts';
import { UploadContentType, UPLOAD_MAX_BYTES } from './uploads.ts';

const instant = z.iso.datetime({ offset: true });

/**
 * A part of the draft the reader was not sure of: a word it could not read, a
 * question it guessed was yes or no. `visitorType` and `item` say where (null:
 * the whole form); `note` says what, to the owner, in both languages.
 */
export const PaperFormUnsure = z.strictObject({
  visitorType: Key.nullable(),
  /** A question's or an agreement's key, or null. */
  item: Key.nullable(),
  note: BilingualText,
});
export type PaperFormUnsure = z.infer<typeof PaperFormUnsure>;

/**
 * What a reader must return. `agreements` and `visitorTypes` are checked by
 * wrapping them in a Pack (PAPER_FORM_PACK_ID) and parsing it with `Pack`,
 * exactly as a file in packs/ is; anything else, or anything more, is refused.
 */
export const PaperFormReading = z.strictObject({
  agreements: z.unknown(),
  visitorTypes: z.unknown(),
  unsure: z.array(PaperFormUnsure).max(30),
});

/** The Pack a reading is wrapped in to be checked. Never offered at sign-up. */
export const PAPER_FORM_PACK = {
  id: 'paper_form',
  version: 1,
  status: 'draft',
  signUp: 'hide',
  name: { en: 'From your current form', es: 'De su formulario actual' },
  description: {
    en: 'Drafted from the form the site uses today.',
    es: 'Hecho a partir del formulario que el sitio usa hoy.',
  },
} as const;

/** The draft as checked: a Pack's agreements and visitor types, and what was unsure. */
export const PaperFormContent = z.object({
  agreements: Pack.shape.agreements,
  visitorTypes: Pack.shape.visitorTypes,
  unsure: z.array(PaperFormUnsure),
});
export type PaperFormContent = z.infer<typeof PaperFormContent>;

/**
 * Checks a reader's output: the shape above, the Pack, and that every unsure
 * note points at something in the draft. Returns the content or the reasons.
 */
export function checkPaperFormReading(
  output: unknown,
): { ok: true; content: PaperFormContent } | { ok: false; issues: string[] } {
  const reading = PaperFormReading.safeParse(output);
  if (!reading.success) return { ok: false, issues: reading.error.issues.map((i) => i.message) };
  const pack = Pack.safeParse({
    ...PAPER_FORM_PACK,
    agreements: reading.data.agreements,
    visitorTypes: reading.data.visitorTypes,
  });
  if (!pack.success)
    return {
      ok: false,
      issues: pack.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  const issues: string[] = [];
  for (const u of reading.data.unsure) {
    const type = u.visitorType && pack.data.visitorTypes.find((t) => t.key === u.visitorType);
    if (u.visitorType && !type) issues.push(`unsure: no visitor type ${u.visitorType}`);
    if (u.item) {
      const inType = type ? type.questions.some((q) => q.key === u.item) : false;
      const agreement = pack.data.agreements.some((a) => a.key === u.item);
      if (!inType && !agreement) issues.push(`unsure: no question or agreement ${u.item}`);
    }
  }
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    content: {
      agreements: pack.data.agreements,
      visitorTypes: pack.data.visitorTypes,
      unsure: reading.data.unsure,
    },
  };
}

// ── Requests ────────────────────────────────────────────────────────────────

/** The form as pasted text. */
export const PaperFormTextRequest = z.strictObject({
  text: z.string().trim().min(1).max(PAPER_FORM_TEXT_MAX),
});
export type PaperFormTextRequest = z.input<typeof PaperFormTextRequest>;

/** A photo or PDF sent straight to the bucket: what the browser says before it sends it. */
export const PaperFormUploadRequest = z.strictObject({
  contentType: UploadContentType,
  size: z.number().int().min(1).max(UPLOAD_MAX_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PaperFormUploadRequest = z.input<typeof PaperFormUploadRequest>;

// ── The draft ───────────────────────────────────────────────────────────────

export const PaperFormSource = z.enum(['photo', 'pdf', 'text']);
export type PaperFormSource = z.infer<typeof PaperFormSource>;

/** Why a form could not be drafted. */
export const PaperFormFailure = z.enum([
  /** The reader found no sign-in form in it. */
  'unreadable',
  /** The form had a visitor's details or answers on it: deleted, nothing drafted. */
  'filled_in',
  /** The reader's draft did not pass the Pack check: never shown, never kept. */
  'invalid',
  /** The reader did not answer (down, slow, or the server restarted). */
  'unavailable',
]);
export type PaperFormFailure = z.infer<typeof PaperFormFailure>;

export const PaperFormDraft = z.object({
  id: z.uuid(),
  source: PaperFormSource,
  createdAt: instant,
  /**
   * When the draft is deleted, by itself. The form itself is deleted as soon
   * as the draft is made or fails; only the page that sent it still shows it.
   */
  deletesAt: instant,
  state: z.enum(['reading', 'ready', 'failed']),
  failure: PaperFormFailure.nullable(),
  content: PaperFormContent.nullable(),
  /** Visitor types the owner has previewed (by draft key). */
  previewed: z.array(Key),
  /** Visitor types added to the site: draft key → the new visitor type's id. */
  approved: z.record(Key, z.uuid()),
});
export type PaperFormDraft = z.infer<typeof PaperFormDraft>;
export const PaperFormDrafts = z.array(PaperFormDraft);
