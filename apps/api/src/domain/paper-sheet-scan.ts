// Reading the names on a paper sheet (decision 0110). A sheet already added
// (decision 0087) is read with AI (decision 0108) on request; the site checks
// what was read beside the sheet itself and confirms the rows. Confirmed rows
// are "Scanned paper record (not digitally signed in Entrisa)": kept apart
// like the sheet (decisions 0060, 0087), never a visit, a roll-call entry, a
// count, a webhook or a row in the visit exports, and found only by the
// search inside Paper sheets. The audit packet lists them in an appendix of
// their own.
//
// The rules for a reading:
//   - Six fields a row: date, visitor name, company, host, time in, time out.
//     Never a health, illness or screening column (decision 0021): the prompt
//     says not to return one, and anything else in the reply is dropped
//     before a row is written.
//   - Nothing is guessed: a field the model could not read with confidence is
//     "unclear" and has no value, whatever the reply put there.
//   - A reply that does not match the schema is not used: the reading is
//     "manual" and ai_usage says "failed".
//
// Readings, confirmations and rows are added, never changed (CLAUDE.md rule
// 2): a correction is a new confirmation. All three go when their sheet goes.
import type {
  PaperSheet,
  ReadField,
  ReadRow,
  ScannedRow,
  ScannedRowMatch,
  ScannedRowsConfirm,
  ScannedSheetForPacket,
  SheetReading,
  SheetScan,
} from '@app/shared';
import { ScannedRowsConfirm as Confirm } from '@app/shared';
import { sql } from 'kysely';
import { z } from 'zod';
import { AI_FILE_IS_DATA } from '../ai/reader.ts';
import type { AiResult, AiService } from '../ai/service.ts';
import type { Database } from '../db/database.ts';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, notFound } from '../http/http-error.ts';

type Actor = { orgId: string; userId: string };

// ── The reading ─────────────────────────────────────────────────────────────

/** The rules, fixed. The sheet's own text never reaches them. */
export const SHEET_READING_SYSTEM = `You read photos and scans of paper visitor sign-in sheets so a site can keep a typed copy of them.

${AI_FILE_IS_DATA}

For each person who signed in, read only these six fields: the date, the visitor’s name, their company, the host (the person they came to see), the time in and the time out.

Never read, return or describe any other column. In particular, never return any health, illness, symptom, temperature, screening or yes/no question, or any answer to one, even if the sheet has such a column: leave it out entirely.

Never guess handwriting. Give each field a legibility: "clear" when you can read all of it with confidence; "unclear" when something is written that you cannot read with confidence, and then the value is null (never complete, correct or guess it); "blank" when nothing is written, and then the value is null.

Copy what is written. Do not correct spelling, expand abbreviations or fill a field in from another row. The one exception: a date written once for the whole sheet applies to every row on it.

Dates: "YYYY-MM-DD" when the year is written, "MM-DD" when it is not. Times: exactly as written, such as "8:15" or "2:30 pm".

Leave out rows with nothing written in them. List rows top to bottom.

Reply with one JSON object and nothing else, in this shape: {"rows":[{"date":{"value":"12-03","legibility":"clear"},"visitor_name":{"value":"…","legibility":"clear"},"company":{"value":null,"legibility":"blank"},"host":{"value":null,"legibility":"unclear"},"time_in":{"value":"8:15","legibility":"clear"},"time_out":{"value":null,"legibility":"blank"}}]}`;

export const SHEET_READING_INSTRUCTION =
  'Read the sign-in rows on this sheet by the rules. Reply with the JSON object only.';

/** Room for a full sheet of 100 rows. */
export const SHEET_READING_MAX_TOKENS = 16_000;

const ReplyField = z.object({
  value: z.string().max(500).nullable(),
  legibility: z.enum(['clear', 'unclear', 'blank']),
});
// Not strict on purpose: any key besides these six (a screening column, a
// note) is dropped here, before anything is stored (decision 0021).
const ReplyRow = z.object({
  date: ReplyField,
  visitor_name: ReplyField,
  company: ReplyField,
  host: ReplyField,
  time_in: ReplyField,
  time_out: ReplyField,
});
const Reply = z.object({ rows: z.array(ReplyRow).max(100) });

const BLANK: ReadField = { value: null, state: 'blank' };
const UNCLEAR: ReadField = { value: null, state: 'unclear' };

/** One field: unclear and blank have no value; a value too long or not plain is unclear. */
function field(f: z.infer<typeof ReplyField>, max: number): ReadField {
  if (f.legibility === 'unclear') return UNCLEAR;
  // eslint-disable-next-line no-control-regex
  const value = (f.value ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  if (f.legibility === 'blank' || value === '') return BLANK;
  if (value.length > max) return UNCLEAR;
  return { value, state: 'clear' };
}

const isDay = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * The date as read, made a day the sheet covers: "YYYY-MM-DD" as it is, or
 * "MM-DD" in the year that puts it inside the sheet's days. Anything else, or
 * a day the sheet does not cover, is for the site to check: unclear.
 */
function dateField(f: z.infer<typeof ReplyField>, covered: { from: string; to: string }) {
  const read = field(f, 10);
  if (read.state !== 'clear' || read.value === null) return read;
  const v = read.value;
  const candidates = /^\d{4}-\d{2}-\d{2}$/.test(v)
    ? [v]
    : /^\d{2}-\d{2}$/.test(v)
      ? [...new Set([covered.from.slice(0, 4), covered.to.slice(0, 4)])].map((y) => `${y}-${v}`)
      : [];
  const day = candidates.find((d) => isDay(d) && d >= covered.from && d <= covered.to);
  return day ? { value: day, state: 'clear' as const } : UNCLEAR;
}

/**
 * The model's reply to rows for the site to check, or undefined when it is not
 * one JSON object of the expected shape (the reading is then "failed").
 */
export function parseSheetReply(
  text: string,
  covered: { from: string; to: string },
): ReadRow[] | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
  const parsed = Reply.safeParse(json);
  if (!parsed.success) return undefined;
  return parsed.data.rows
    .map((r): ReadRow => ({
      date: dateField(r.date, covered),
      visitorName: field(r.visitor_name, 200),
      company: field(r.company, 200),
      host: field(r.host, 200),
      timeIn: field(r.time_in, 20),
      timeOut: field(r.time_out, 20),
    }))
    .filter((r) => Object.values(r).some((f) => f.state !== 'blank'));
}

/**
 * Reads a sheet's rows with AI, through the shared service (decision 0108):
 * off at the demo site, metadata stripped, capped, logged to ai_usage. Run
 * outside any transaction. "manual" when there is nothing to check.
 */
export function readSheetRows(
  ai: AiService,
  db: Database,
  sheet: {
    orgId: string;
    locationId: string;
    file: Buffer;
    covered: { from: string; to: string };
    signal?: AbortSignal;
  },
): Promise<AiResult<ReadRow[]>> {
  return ai.read(db, {
    orgId: sheet.orgId,
    locationId: sheet.locationId,
    feature: 'paper_sheet_reading',
    file: sheet.file,
    system: SHEET_READING_SYSTEM,
    instruction: SHEET_READING_INSTRUCTION,
    maxTokens: SHEET_READING_MAX_TOKENS,
    parse: (text) => parseSheetReply(text, sheet.covered),
    ...(sheet.signal ? { signal: sheet.signal } : {}),
  });
}

// ── The sheet ───────────────────────────────────────────────────────────────

const day = (column: string) => sql<string>`to_char(${sql.ref(column)}, 'YYYY-MM-DD')`;

/** The sheet's file and days, for reading it or showing it beside what was read. */
export async function sheetFile(tx: TenantTx, sheetId: string) {
  const row = await tx
    .selectFrom('paper_sheets')
    .select([
      'id',
      'location_id',
      'content_type',
      'size_bytes',
      'sha256',
      'data',
      'storage_key',
      day('covered_from').as('covered_from'),
      day('covered_to').as('covered_to'),
    ])
    .where('id', '=', sheetId)
    .executeTakeFirst();
  if (!row) throw notFound('No such paper sheet');
  return row;
}

async function audit(tx: TenantTx, actor: Actor, action: string, id: string, data: object) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'paper_sheet',
      subject_id: id,
      data: JSON.stringify(data),
    })
    .execute();
}

/**
 * The nightly sheet purge removes a sheet's readings and rows before the sheet
 * (migration 0063) holding this lock; taken shared here, so nothing is added
 * to a sheet in between.
 */
const besidePurge = (tx: TenantTx) =>
  sql`SELECT pg_advisory_xact_lock_shared(hashtext('app.retention'))`.execute(tx);

/** Keeps a usable reading for the site to check. Never a name in the audit log. */
export async function saveReading(
  tx: TenantTx,
  actor: Actor,
  sheet: { id: string; location_id: string },
  rows: ReadRow[],
): Promise<SheetReading> {
  await besidePurge(tx);
  const saved = await tx
    .insertInto('paper_sheet_readings')
    .values({
      org_id: actor.orgId,
      location_id: sheet.location_id,
      paper_sheet_id: sheet.id,
      rows: JSON.stringify(rows),
      read_by: actor.userId,
    })
    .returning(['id', 'read_at'])
    .executeTakeFirstOrThrow();
  await audit(tx, actor, 'paper_sheet.read', sheet.id, {
    rows: rows.length,
    unclear: rows.reduce(
      (n, r) => n + Object.values(r).filter((f) => f.state === 'unclear').length,
      0,
    ),
  });
  return { id: saved.id, readAt: new Date(saved.read_at).toISOString(), rows };
}

// ── What the site confirmed ─────────────────────────────────────────────────

/** Each sheet's current confirmation: its latest. */
const currentConfirmations = (tx: TenantTx) =>
  tx
    .selectFrom('paper_sheet_confirmations as c')
    .distinctOn('c.paper_sheet_id')
    .select(['c.id', 'c.paper_sheet_id', 'c.confirmed_at', 'c.confirmed_by', 'c.row_count'])
    .orderBy('c.paper_sheet_id')
    .orderBy('c.confirmed_at', 'desc')
    .orderBy('c.id', 'desc');

const rowColumns = [
  'r.id',
  day('r.visit_date').as('date'),
  'r.visitor_name as visitorName',
  'r.company',
  'r.host',
  'r.time_in as timeIn',
  'r.time_out as timeOut',
] as const;

const rowsOf = (tx: TenantTx, confirmationId: string) =>
  tx
    .selectFrom('paper_sheet_rows as r')
    .select(rowColumns)
    .where('r.confirmation_id', '=', confirmationId)
    .orderBy('r.position')
    .execute();

/** A sheet's scan: what is waiting to be checked, and what was confirmed. */
export async function sheetScan(tx: TenantTx, sheetId: string): Promise<SheetScan> {
  const sheet = await sheetFile(tx, sheetId);
  const current = await currentConfirmations(tx)
    .where('c.paper_sheet_id', '=', sheetId)
    .executeTakeFirst();
  const waiting = await tx
    .selectFrom('paper_sheet_readings')
    .select(['id', 'read_at', 'rows'])
    .where('paper_sheet_id', '=', sheetId)
    .$if(Boolean(current), (q) => q.where('read_at', '>', current?.confirmed_at ?? new Date(0)))
    .orderBy('read_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  let confirmed: SheetScan['confirmed'] = null;
  if (current) {
    const by = await tx
      .selectFrom('users')
      .select('name')
      .where('id', '=', current.confirmed_by)
      .executeTakeFirstOrThrow();
    confirmed = {
      confirmedAt: new Date(current.confirmed_at).toISOString(),
      confirmedBy: by.name,
      rows: await rowsOf(tx, current.id),
    };
  }
  return {
    sheetId,
    contentType: sheet.content_type as SheetScan['contentType'],
    coveredFrom: sheet.covered_from,
    coveredTo: sheet.covered_to,
    reading: waiting
      ? {
          id: waiting.id,
          readAt: new Date(waiting.read_at).toISOString(),
          rows: waiting.rows as ReadRow[],
        }
      : null,
    confirmed,
  };
}

/**
 * Confirms a sheet's rows as the site checked them: a new confirmation and its
 * rows, never an edit. Each row's day must be one the sheet covers.
 */
export async function confirmRows(
  tx: TenantTx,
  actor: Actor,
  sheetId: string,
  body: ScannedRowsConfirm,
): Promise<SheetScan> {
  const input = Confirm.parse(body);
  await besidePurge(tx);
  const sheet = await sheetFile(tx, sheetId);
  input.rows.forEach((r, i) => {
    if (r.date < sheet.covered_from || r.date > sheet.covered_to)
      throw badRequest(`Row ${String(i + 1)}: give a day this sheet covers`);
  });
  if (input.readingId) {
    const reading = await tx
      .selectFrom('paper_sheet_readings')
      .select('id')
      .where('id', '=', input.readingId)
      .where('paper_sheet_id', '=', sheetId)
      .executeTakeFirst();
    if (!reading) throw notFound('No such reading');
  }
  const { id } = await tx
    .insertInto('paper_sheet_confirmations')
    .values({
      org_id: actor.orgId,
      location_id: sheet.location_id,
      paper_sheet_id: sheetId,
      reading_id: input.readingId ?? null,
      row_count: input.rows.length,
      confirmed_by: actor.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (input.rows.length)
    await tx
      .insertInto('paper_sheet_rows')
      .values(
        input.rows.map((r, i) => ({
          org_id: actor.orgId,
          location_id: sheet.location_id,
          paper_sheet_id: sheetId,
          confirmation_id: id,
          position: i + 1,
          visit_date: r.date,
          visitor_name: r.visitorName,
          company: r.company,
          host: r.host,
          time_in: r.timeIn,
          time_out: r.timeOut,
        })),
      )
      .execute();
  // How many, never who: the entry is sealed evidence and lasts the period.
  await audit(tx, actor, 'paper_sheet.rows_confirmed', sheetId, {
    rows: input.rows.length,
    readingId: input.readingId ?? null,
  });
  return sheetScan(tx, sheetId);
}

/** Per sheet, the rows confirmed and whether a reading waits: for the Paper sheets list. */
export async function scanSummaries(
  tx: TenantTx,
): Promise<Map<string, Pick<PaperSheet, 'scannedRows' | 'readingWaiting'>>> {
  const current = await currentConfirmations(tx).execute();
  const waiting = await tx
    .selectFrom('paper_sheet_readings as r')
    .leftJoin(currentConfirmations(tx).as('c'), 'c.paper_sheet_id', 'r.paper_sheet_id')
    .select('r.paper_sheet_id')
    .distinct()
    .where((eb) => eb.or([eb('c.id', 'is', null), eb('r.read_at', '>', eb.ref('c.confirmed_at'))]))
    .execute();
  const out = new Map<string, Pick<PaperSheet, 'scannedRows' | 'readingWaiting'>>();
  for (const c of current)
    out.set(c.paper_sheet_id, { scannedRows: c.row_count, readingWaiting: false });
  for (const w of waiting)
    out.set(w.paper_sheet_id, {
      scannedRows: out.get(w.paper_sheet_id)?.scannedRows ?? null,
      readingWaiting: true,
    });
  return out;
}

/** The search inside Paper sheets: confirmed rows (current sets only) by name, company or host. */
export async function searchScannedRows(tx: TenantTx, q: string): Promise<ScannedRowMatch[]> {
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await tx
    .selectFrom('paper_sheet_rows as r')
    .innerJoin(currentConfirmations(tx).as('c'), 'c.id', 'r.confirmation_id')
    .innerJoin('paper_sheets as s', 's.id', 'r.paper_sheet_id')
    .select([
      ...rowColumns,
      'r.paper_sheet_id as sheetId',
      day('s.covered_from').as('coveredFrom'),
      day('s.covered_to').as('coveredTo'),
    ])
    .where((eb) =>
      eb.or([
        eb('r.visitor_name', 'ilike', like),
        eb('r.company', 'ilike', like),
        eb('r.host', 'ilike', like),
      ]),
    )
    .orderBy('r.visit_date', 'desc')
    .orderBy('r.paper_sheet_id')
    .orderBy('r.position')
    .limit(50)
    .execute();
  return rows.map(({ sheetId, coveredFrom, coveredTo, ...row }) => ({
    sheetId,
    coveredFrom,
    coveredTo,
    row: row satisfies ScannedRow,
  }));
}

/**
 * The audit packet's appendix: each sheet's current confirmed rows whose day
 * is inside the packet's, grouped by sheet, with the sheet's days and SHA-256.
 */
export async function scannedForPacket(
  tx: TenantTx,
  range: { from: string; to: string },
): Promise<ScannedSheetForPacket[]> {
  const rows = await tx
    .selectFrom('paper_sheet_rows as r')
    .innerJoin(currentConfirmations(tx).as('c'), 'c.id', 'r.confirmation_id')
    .innerJoin('paper_sheets as s', 's.id', 'r.paper_sheet_id')
    .innerJoin('users as u', 'u.id', 'c.confirmed_by')
    .select([
      ...rowColumns,
      'r.paper_sheet_id as sheetId',
      day('s.covered_from').as('coveredFrom'),
      day('s.covered_to').as('coveredTo'),
      's.sha256',
      'c.confirmed_at as confirmedAt',
      'u.name as confirmedBy',
    ])
    .where('r.visit_date', '>=', sql<Date>`${range.from}::date`)
    .where('r.visit_date', '<=', sql<Date>`${range.to}::date`)
    .orderBy('s.covered_from')
    .orderBy('s.uploaded_at')
    .orderBy('s.id')
    .orderBy('r.position')
    .execute();
  const sheets = new Map<string, ScannedSheetForPacket>();
  for (const r of rows) {
    const { sheetId, coveredFrom, coveredTo, sha256, confirmedAt, confirmedBy, ...row } = r;
    const sheet = sheets.get(sheetId) ?? {
      sheetId,
      coveredFrom,
      coveredTo,
      sha256,
      confirmedAt: new Date(confirmedAt).toISOString(),
      confirmedBy,
      rows: [],
    };
    sheet.rows.push(row);
    sheets.set(sheetId, sheet);
  }
  return [...sheets.values()];
}
