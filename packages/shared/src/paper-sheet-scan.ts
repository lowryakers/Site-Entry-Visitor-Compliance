// Reading the names on a paper sheet (decision 0110): what AI read from a
// sheet already added (decision 0087), for the site to check beside the sheet,
// and the rows the site confirmed. Confirmed rows are "Scanned paper record
// (not digitally signed in Entrisa)": never a visit, a count or a row in the
// visit exports, and found only by the search inside Paper sheets.
import { z } from 'zod';

const instant = z.iso.datetime({ offset: true });
const day = z.iso.date();

/** The most rows one sheet holds, read or confirmed. */
export const SCANNED_ROWS_MAX = 100;
export const SCANNED_TEXT_MAX = 200;
export const SCANNED_TIME_MAX = 20;

/** The fields read from each row, in the order a sheet usually has them. */
export const SCANNED_FIELDS = [
  'date',
  'visitorName',
  'company',
  'host',
  'timeIn',
  'timeOut',
] as const;
export type ScannedField = (typeof SCANNED_FIELDS)[number];

/**
 * How a field looked on the sheet. "unclear": there is writing that could not
 * be read with confidence; its value is always null, never a guess.
 */
export const ReadFieldState = z.enum(['clear', 'unclear', 'blank']);
export type ReadFieldState = z.infer<typeof ReadFieldState>;

export const ReadField = z.object({ value: z.string().nullable(), state: ReadFieldState });
export type ReadField = z.infer<typeof ReadField>;

export const ReadRow = z.object({
  date: ReadField,
  visitorName: ReadField,
  company: ReadField,
  host: ReadField,
  timeIn: ReadField,
  timeOut: ReadField,
});
export type ReadRow = z.infer<typeof ReadRow>;

/** A reading waiting for the site to check it. */
export const SheetReading = z.object({
  id: z.uuid(),
  readAt: instant,
  rows: z.array(ReadRow).max(SCANNED_ROWS_MAX),
});
export type SheetReading = z.infer<typeof SheetReading>;

/**
 * "manual": nothing to check, and the sheet stays as it is. Said the same way
 * whatever the reason, as if the feature did not exist.
 */
export const SheetReadingResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('read'), reading: SheetReading }),
  z.object({ status: z.literal('manual') }),
]);
export type SheetReadingResult = z.infer<typeof SheetReadingResult>;

/** Plain text on one line; empty is "not on the sheet". */
const plain = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { error: 'Plain text on one line' })
    .transform((v) => (v === '' ? null : v));

/** One row as the site confirms it. */
export const ScannedRowInput = z.strictObject({
  date: day,
  visitorName: z
    .string()
    .trim()
    .min(1, { error: 'Add the name, or remove the row' })
    .max(SCANNED_TEXT_MAX)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { error: 'Plain text on one line' }),
  company: plain(SCANNED_TEXT_MAX).nullable().default(null),
  host: plain(SCANNED_TEXT_MAX).nullable().default(null),
  timeIn: plain(SCANNED_TIME_MAX).nullable().default(null),
  timeOut: plain(SCANNED_TIME_MAX).nullable().default(null),
});
export type ScannedRowInput = z.input<typeof ScannedRowInput>;

/** Confirming a sheet's rows: all of them, as they should stand. */
export const ScannedRowsConfirm = z.strictObject({
  readingId: z.uuid().optional(),
  rows: z.array(ScannedRowInput).max(SCANNED_ROWS_MAX),
});
export type ScannedRowsConfirm = z.input<typeof ScannedRowsConfirm>;

export const ScannedRow = z.object({
  id: z.uuid(),
  date: day,
  visitorName: z.string(),
  company: z.string().nullable(),
  host: z.string().nullable(),
  timeIn: z.string().nullable(),
  timeOut: z.string().nullable(),
});
export type ScannedRow = z.infer<typeof ScannedRow>;

export const ScannedRows = z.object({
  confirmedAt: instant,
  confirmedBy: z.string(),
  rows: z.array(ScannedRow),
});
export type ScannedRows = z.infer<typeof ScannedRows>;

/** One sheet's scan: the reading waiting to be checked, and the rows confirmed. */
export const SheetScan = z.object({
  sheetId: z.uuid(),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  coveredFrom: day,
  coveredTo: day,
  reading: SheetReading.nullable(),
  confirmed: ScannedRows.nullable(),
});
export type SheetScan = z.infer<typeof SheetScan>;

/** A confirmed row found by the search inside Paper sheets, with its sheet. */
export const ScannedRowMatch = z.object({
  sheetId: z.uuid(),
  coveredFrom: day,
  coveredTo: day,
  row: ScannedRow,
});
export type ScannedRowMatch = z.infer<typeof ScannedRowMatch>;
export const ScannedRowMatches = z.array(ScannedRowMatch);
export type ScannedRowMatches = z.infer<typeof ScannedRowMatches>;

export const ScannedRowSearch = z.strictObject({ q: z.string().trim().min(2).max(100) });

/** A sheet's confirmed rows, as the audit packet's appendix lists them. */
export const ScannedSheetForPacket = z.object({
  sheetId: z.uuid(),
  coveredFrom: day,
  coveredTo: day,
  sha256: z.string(),
  confirmedAt: instant,
  confirmedBy: z.string(),
  rows: z.array(ScannedRow),
});
export type ScannedSheetForPacket = z.infer<typeof ScannedSheetForPacket>;
