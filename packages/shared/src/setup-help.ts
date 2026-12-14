// Setup help (decision 0072): adding hosts or team members from a list, the
// Entrisa helper, and the form a site sends with "Want us to set this up?".
import { z } from 'zod';
import { Language } from './content.ts';
import { UploadContentType, UPLOAD_MAX_BYTES } from './uploads.ts';

// The numbers (PEOPLE_LIST_MAX, HELPER_DAYS, SETUP_FORM_DAYS) are in rules.ts,
// which the web app may import values from.

const instant = z.iso.datetime({ offset: true });

// ── Add a list ──────────────────────────────────────────────────────────────

/**
 * A list of people (name, email, language), pasted or read from a CSV file in
 * the browser. Always data: nothing in it is ever run. With `add` false the
 * API only checks it (the preview); with `add` true it adds every good row.
 */
export const PeopleListRequest = z.strictObject({
  csv: z.string().max(100_000),
  /** For a row that gives no language. */
  language: Language,
  add: z.boolean(),
});
export type PeopleListRequest = z.input<typeof PeopleListRequest>;

/** Why a row cannot be added. */
export const PeopleListProblem = z.enum([
  'name_missing',
  'name_too_long',
  'name_has_link',
  'email_invalid',
  'language_invalid',
  'duplicate_in_list',
  'already_added',
]);
export type PeopleListProblem = z.infer<typeof PeopleListProblem>;

export const PeopleListRow = z.object({
  /** The line it came from in the pasted text or file, from 1. */
  line: z.int(),
  name: z.string(),
  email: z.string(),
  language: Language.nullable(),
  problem: PeopleListProblem.nullable(),
});
export type PeopleListRow = z.infer<typeof PeopleListRow>;

export const PeopleList = z.object({
  rows: z.array(PeopleListRow),
  /** More than PEOPLE_LIST_MAX rows: nothing is added. */
  tooMany: z.boolean(),
  /** How many were added (0 for a preview). */
  added: z.int(),
});
export type PeopleList = z.infer<typeof PeopleList>;

// ── The helper ──────────────────────────────────────────────────────────────

// ── "Want us to set this up?" ───────────────────────────────────────────────

export const SETUP_FORM_MAX_BYTES = UPLOAD_MAX_BYTES;

/** A form sent straight to the bucket: what the browser says before it sends it. */
export const SetupFormUploadRequest = z.strictObject({
  filename: z.string().trim().min(1).max(255),
  contentType: UploadContentType,
  size: z.number().int().min(1).max(SETUP_FORM_MAX_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type SetupFormUploadRequest = z.input<typeof SetupFormUploadRequest>;

/** A form sent inside the request (no bucket): its name; the bytes are the body. */
export const SetupFormQuery = z.strictObject({ filename: z.string().trim().min(1).max(255) });
export type SetupFormQuery = z.input<typeof SetupFormQuery>;

export const SetupForm = z.object({
  id: z.uuid(),
  filename: z.string(),
  contentType: UploadContentType,
  sizeBytes: z.int(),
  uploadedBy: z.string(),
  uploadedAt: instant,
  /** When it is deleted, by itself. */
  deletesAt: instant,
});
export type SetupForm = z.infer<typeof SetupForm>;
export const SetupForms = z.array(SetupForm);
export type SetupForms = z.infer<typeof SetupForms>;
