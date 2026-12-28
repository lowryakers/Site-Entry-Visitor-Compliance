// A paper day turned into a record (decision 0087): a photo or PDF of the
// site's paper sign-in sheet, the dates it covers and, if typed, the names on
// it. Kept apart from signed evidence: never a visit, a count or a row in the
// visit exports. The audit packet lists it as "Paper backup, not signed evidence".
import { z } from 'zod';
import {
  PAPER_SHEET_MAX_DAYS,
  PAPER_SHEET_MAX_NAMES,
  PAPER_SHEET_NAME_MAX,
} from './paper-sheet-rules.ts';
import { hasWebAddress } from './rules.ts';
import { UploadContentType, UPLOAD_MAX_BYTES } from './uploads.ts';

const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();

/** Days from `from` to `to`, both included. */
const daysCovered = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** One name typed from the sheet: plain text, one line, no web address. */
const PaperSheetName = z
  .string()
  .trim()
  .min(1)
  .max(PAPER_SHEET_NAME_MAX)
  // eslint-disable-next-line no-control-regex
  .refine((n) => !/[\u0000-\u001f\u007f]/.test(n), { error: 'One name a line, as plain text' })
  .refine((n) => !hasWebAddress(n), { error: "Names can't contain web addresses." });

/** A sheet sent straight to the bucket: what the browser says before it sends it. */
export const PaperSheetUploadRequest = z.strictObject({
  filename: z.string().trim().min(1).max(255),
  contentType: UploadContentType,
  size: z.number().int().min(1).max(UPLOAD_MAX_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PaperSheetUploadRequest = z.input<typeof PaperSheetUploadRequest>;

const details = {
  filename: z.string().trim().min(1).max(255),
  coveredFrom: day,
  coveredTo: day,
  names: z.array(PaperSheetName).max(PAPER_SHEET_MAX_NAMES).default([]),
  /**
   * The page's own id for this sheet, made when the file is picked and sent
   * again unchanged with a resend (decision 0126): however many times it
   * arrives, it is one sheet. Optional only for a page loaded before it.
   */
  clientId: z.uuid().optional(),
};

/**
 * Adding a sheet: its details, and the file, either already sent to the
 * bucket (`uploadId`) or, where there is no bucket, inside the request
 * (`data`, base64). Its type is read from its own bytes, never declared.
 */
export const PaperSheetAdd = z
  .union([
    z.strictObject({ ...details, uploadId: z.uuid() }),
    z.strictObject({
      ...details,
      data: z
        .string()
        .max(Math.ceil(UPLOAD_MAX_BYTES / 3) * 4)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    }),
  ])
  .refine((s) => s.coveredFrom <= s.coveredTo, {
    error: 'The first day must not be after the last',
    path: ['coveredTo'],
  })
  .refine((s) => daysCovered(s.coveredFrom, s.coveredTo) <= PAPER_SHEET_MAX_DAYS, {
    error: `A sheet covers ${String(PAPER_SHEET_MAX_DAYS)} days at most`,
    path: ['coveredTo'],
  });
export type PaperSheetAdd = z.input<typeof PaperSheetAdd>;

export const PaperSheet = z.object({
  id: z.uuid(),
  filename: z.string(),
  contentType: UploadContentType,
  sizeBytes: z.int(),
  /** SHA-256 of the file as kept, worked out by the server. */
  sha256: z.string(),
  coveredFrom: day,
  coveredTo: day,
  names: z.array(z.string()),
  uploadedBy: z.string(),
  uploadedAt: instant,
  /** Rows the site confirmed from it (decision 0110), or null when none were. */
  scannedRows: z.int().nullable(),
  /** A reading is waiting for the site to check it (decision 0110). */
  readingWaiting: z.boolean(),
});
export type PaperSheet = z.infer<typeof PaperSheet>;
export const PaperSheets = z.array(PaperSheet);
export type PaperSheets = z.infer<typeof PaperSheets>;

/**
 * The answer to adding a sheet: the sheet on record and the list with it. A
 * resend with the same `clientId` gets the same answer, with the sheet the
 * first one recorded (decision 0126).
 */
export const PaperSheetAdded = z.object({
  status: z.literal('recorded'),
  sheetId: z.uuid(),
  sheets: PaperSheets,
});
export type PaperSheetAdded = z.infer<typeof PaperSheetAdded>;
