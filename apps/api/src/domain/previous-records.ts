// Records from a site's previous system (decision 0060): files an owner or
// admin uploads so an auditor can see what came before Entrisa. They are kept
// apart from Entrisa's own records on purpose: never a visit, a roll-call
// entry, a count or a row in the visit exports. The audit packet lists them,
// with the warning that Entrisa did not capture them.
import { PREVIOUS_RECORD_MAX_BYTES, type PreviousRecord } from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, notFound } from '../http/http-error.ts';

export type PreviousRecordType = 'text/csv' | 'application/pdf';

type Actor = { orgId: string; userId: string };

/** First bytes of files that are never CSV, whatever they are called. */
const BINARY_SIGNATURES: readonly number[][] = [
  [0x4d, 0x5a], // MZ: Windows executables
  [0x7f, 0x45, 0x4c, 0x46], // ELF
  [0x50, 0x4b, 0x03, 0x04], // ZIP, including .xlsx and .docx
  [0xd0, 0xcf, 0x11, 0xe0], // old Office files (.xls, .doc)
  [0x25, 0x50, 0x44, 0x46], // %PDF
  [0x89, 0x50, 0x4e, 0x47], // PNG
  [0xff, 0xd8, 0xff], // JPEG
  [0x47, 0x49, 0x46, 0x38], // GIF
  [0x1f, 0x8b], // gzip
  [0xca, 0xfe, 0xba, 0xbe], // Mach-O (universal)
  [0xcf, 0xfa, 0xed, 0xfe], // Mach-O (64-bit)
];

const startsWith = (data: Buffer, bytes: readonly number[]) =>
  data.length >= bytes.length && bytes.every((b, i) => data[i] === b);

/**
 * Plain text, as a spreadsheet saves a CSV: UTF-8 (with or without a byte
 * order mark) or a single-byte Windows encoding. No NUL and no control
 * characters other than tab, line feed, carriage return and form feed.
 */
function isCsvText(data: Buffer): boolean {
  if (BINARY_SIGNATURES.some((s) => startsWith(data, s))) return false;
  for (const byte of data) {
    if (byte >= 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d) continue;
    return false;
  }
  return true;
}

/**
 * The file's type from its content, checked against its name: a ".pdf" must
 * be a PDF and a ".csv" plain text. Anything else is refused, so an executable
 * renamed to .csv never gets in.
 */
export function detectPreviousRecordType(
  data: Buffer,
  filename: string,
): PreviousRecordType | null {
  const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase();
  if (ext === 'pdf')
    return startsWith(data, [0x25, 0x50, 0x44, 0x46, 0x2d]) ? 'application/pdf' : null;
  if (ext === 'csv') return isCsvText(data) ? 'text/csv' : null;
  return null;
}

/** A name safe to keep and to send back in a download: no path, no control characters. */
export function cleanFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? '';
  let out = '';
  for (const c of base) if (c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0x7f) out += c;
  return out.trim().slice(0, 255);
}

async function audit(tx: TenantTx, actor: Actor, action: string, id: string, data: object) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'previous_record',
      subject_id: id,
      data: JSON.stringify(data),
    })
    .execute();
}

const day = (column: string) => sql<string | null>`to_char(${sql.ref(column)}, 'YYYY-MM-DD')`;

const listed = (tx: TenantTx) =>
  tx
    .selectFrom('previous_records as r')
    .innerJoin('users as u', 'u.id', 'r.uploaded_by')
    .where('r.deleted_at', 'is', null)
    .select([
      'r.id',
      'r.original_filename as filename',
      'r.content_type as contentType',
      'r.size_bytes as sizeBytes',
      'r.sha256',
      'u.name as uploadedBy',
      'r.uploaded_at as uploadedAt',
      day('r.covered_from').as('coveredFrom'),
      day('r.covered_to').as('coveredTo'),
    ]);

type Row = Awaited<ReturnType<ReturnType<typeof listed>['execute']>>[number];
const toRecord = (r: Row): PreviousRecord => ({
  ...r,
  contentType: r.contentType as PreviousRecord['contentType'],
  uploadedAt: new Date(r.uploadedAt).toISOString(),
});

/** The site's previous-system files, newest first. Deleted files are not listed. */
export async function listPreviousRecords(tx: TenantTx): Promise<PreviousRecord[]> {
  const rows = await listed(tx).orderBy('r.uploaded_at', 'desc').orderBy('r.id').execute();
  return rows.map(toRecord);
}

export async function uploadPreviousRecord(
  tx: TenantTx,
  actor: Actor,
  input: {
    filename: string;
    coveredFrom?: string;
    coveredTo?: string;
    data: Buffer;
    /**
     * The browser's id for this file (decision 0125), kept as the record's
     * own id: a resend after a lost answer finds it and is answered with it.
     */
    clientId?: string;
  },
): Promise<PreviousRecord> {
  const filename = cleanFilename(input.filename);
  if (!filename) throw badRequest('Give the file a name');
  if (input.data.length === 0) throw badRequest('The file is empty');
  if (input.data.length > PREVIOUS_RECORD_MAX_BYTES)
    throw badRequest('The file is larger than 25 MB');
  const contentType = detectPreviousRecordType(input.data, filename);
  if (!contentType) throw badRequest('Upload a CSV or PDF file');
  // The site the records are from: the organization's first location, as
  // the audit packet's time zone is.
  const home = await tx
    .selectFrom('locations')
    .select('id')
    .orderBy('created_at')
    .orderBy('id')
    .executeTakeFirstOrThrow();
  const sha256 = createHash('sha256').update(input.data).digest('hex');
  const inserted = await tx
    .insertInto('previous_records')
    .values({
      ...(input.clientId ? { id: input.clientId } : {}),
      org_id: actor.orgId,
      location_id: home.id,
      original_filename: filename,
      content_type: contentType,
      size_bytes: input.data.length,
      sha256,
      data: input.data,
      uploaded_by: actor.userId,
      covered_from: input.coveredFrom ?? null,
      covered_to: input.coveredTo ?? null,
    })
    // A resend racing the first waits for it here, then inserts nothing.
    .onConflict((oc) => oc.column('id').doNothing())
    .returning('id')
    .executeTakeFirst();
  if (!inserted) {
    // Already stored: the same file again from this site is answered with
    // its record, and nothing else is written. Anything else under that id
    // (another file, a deleted one, or none this site can see) is refused.
    const stored = await listed(tx)
      .where('r.id', '=', input.clientId ?? '')
      .where('r.sha256', '=', sha256)
      .executeTakeFirst();
    if (!stored) throw badRequest('That upload was already used for another file.');
    return toRecord(stored);
  }
  const { id } = inserted;
  await audit(tx, actor, 'previous_record.uploaded', id, {
    filename,
    sizeBytes: input.data.length,
    sha256,
    coveredFrom: input.coveredFrom ?? null,
    coveredTo: input.coveredTo ?? null,
  });
  const row = await listed(tx).where('r.id', '=', id).executeTakeFirstOrThrow();
  return toRecord(row);
}

/** A file's bytes for download, recorded in the audit log. */
export async function downloadPreviousRecord(tx: TenantTx, actor: Actor, id: string) {
  const row = await tx
    .selectFrom('previous_records')
    .select(['id', 'original_filename', 'content_type', 'sha256', 'data'])
    .where('id', '=', id)
    .where('deleted_at', 'is', null)
    .executeTakeFirst();
  if (!row?.data) throw notFound('No such file');
  await audit(tx, actor, 'previous_record.downloaded', id, {
    filename: row.original_filename,
    sha256: row.sha256,
  });
  return { filename: row.original_filename, contentType: row.content_type, data: row.data };
}

/**
 * Deletes a file: its bytes go at once; the row stays, marked deleted and
 * listed nowhere, until retention removes it, so the audit log's entries
 * still point at something.
 */
export async function deletePreviousRecord(tx: TenantTx, actor: Actor, id: string): Promise<void> {
  const row = await tx
    .updateTable('previous_records')
    .set({ data: null, deleted_at: sql`now()` })
    .where('id', '=', id)
    .where('deleted_at', 'is', null)
    .returning(['original_filename', 'sha256'])
    .executeTakeFirst();
  if (!row) throw notFound('No such file');
  await audit(tx, actor, 'previous_record.deleted', id, {
    filename: row.original_filename,
    sha256: row.sha256,
  });
}

/**
 * The files an audit packet for these dates lists: those whose covered dates
 * overlap the range, and those that give no dates. Never their contents.
 */
export async function previousRecordsForPacket(
  tx: TenantTx,
  range: { from: string; to: string },
): Promise<PreviousRecord[]> {
  const rows = await listed(tx)
    .where((eb) =>
      eb.or([
        eb('r.covered_from', 'is', null),
        eb.and([
          eb('r.covered_from', '<=', sql<Date>`${range.to}::date`),
          eb('r.covered_to', '>=', sql<Date>`${range.from}::date`),
        ]),
      ]),
    )
    .orderBy('r.covered_from', 'asc')
    .orderBy('r.uploaded_at', 'asc')
    .execute();
  return rows.map(toRecord);
}
