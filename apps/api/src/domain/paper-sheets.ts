// A paper day turned into a record (decision 0087): an owner or admin adds a
// photo or PDF of the site's paper sign-in sheet (decision 0072), the dates it
// covers and, if they like, the names on it. Like records from a previous
// system (decision 0060) it is kept apart from what Entrisa captured: never a
// visit, a roll-call entry, a count or a row in the visit exports. The audit
// packet lists it under "Paper backup, not signed evidence", with the SHA-256
// the server worked out over the file it kept.
//
// Rows are added, never changed (CLAUDE.md rule 2): each sheet is sealed the
// night it is added (decision 0082) and stays until its site's period has
// passed (app.purge_expired_paper_sheets).
import type {
  PaperSheet,
  PreviousRecord,
  ScannedSheetForPacket,
  UploadContentType,
} from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { scanSummaries, scannedForPacket } from './paper-sheet-scan.ts';
import { previousRecordsForPacket } from './previous-records.ts';

type Actor = { orgId: string; userId: string };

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

const day = (column: string) => sql<string>`to_char(${sql.ref(column)}, 'YYYY-MM-DD')`;

const listed = (tx: TenantTx) =>
  tx
    .selectFrom('paper_sheets as s')
    .innerJoin('users as u', 'u.id', 's.uploaded_by')
    .select([
      's.id',
      's.original_filename as filename',
      's.content_type as contentType',
      's.size_bytes as sizeBytes',
      's.sha256',
      's.names',
      'u.name as uploadedBy',
      's.uploaded_at as uploadedAt',
      day('s.covered_from').as('coveredFrom'),
      day('s.covered_to').as('coveredTo'),
    ]);

type Row = Awaited<ReturnType<ReturnType<typeof listed>['execute']>>[number];
type Scans = Awaited<ReturnType<typeof scanSummaries>>;
const toSheet =
  (scans: Scans) =>
  (r: Row): PaperSheet => ({
    ...r,
    contentType: r.contentType as UploadContentType,
    uploadedAt: new Date(r.uploadedAt).toISOString(),
    scannedRows: scans.get(r.id)?.scannedRows ?? null,
    readingWaiting: scans.get(r.id)?.readingWaiting ?? false,
  });

/** The site's paper sheets, the latest days first. */
export async function listPaperSheets(tx: TenantTx): Promise<PaperSheet[]> {
  const rows = await listed(tx)
    .orderBy('s.covered_to', 'desc')
    .orderBy('s.uploaded_at', 'desc')
    .orderBy('s.id')
    .execute();
  return rows.map(toSheet(await scanSummaries(tx)));
}

/** The site a sheet is from: the organization's first location, as the packet's zone is. */
export async function homeLocation(tx: TenantTx): Promise<{ id: string; timezone: string }> {
  return tx
    .selectFrom('locations')
    .select(['id', 'timezone'])
    .orderBy('created_at')
    .orderBy('id')
    .executeTakeFirstOrThrow();
}

/**
 * The days a sheet may cover: from the day the site started on Entrisa (paper
 * from before then is a previous system's, decision 0060) and inside the
 * site's record period, up to today at the site. Never a day still to come:
 * a sheet is added after it was filled in.
 */
export async function checkSheetDates(
  tx: TenantTx,
  dates: { coveredFrom: string; coveredTo: string },
): Promise<void> {
  const home = await homeLocation(tx);
  const { rows } = await sql<{ today: string; started: string; kept_from: string }>`
    SELECT to_char((now() AT TIME ZONE ${home.timezone})::date, 'YYYY-MM-DD') AS today,
           to_char((o.created_at AT TIME ZONE ${home.timezone})::date, 'YYYY-MM-DD') AS started,
           to_char(((now() AT TIME ZONE ${home.timezone})::date
                    - make_interval(years => o.retention_years))::date, 'YYYY-MM-DD') AS kept_from
      FROM organizations o`.execute(tx);
  const site = rows[0];
  if (!site) throw notFound('No such site');
  if (dates.coveredTo > site.today)
    throw badRequest('A sheet can only cover days that have passed');
  if (dates.coveredFrom < site.started)
    throw badRequest(
      'These days are before the site started on Entrisa. Add that paper under Records from your previous system.',
    );
  if (dates.coveredFrom < site.kept_from)
    throw badRequest('These days are older than the records this site keeps');
}

export interface NewPaperSheet {
  filename: string;
  contentType: UploadContentType;
  sizeBytes: number;
  /** Worked out by the server over the bytes it kept, never the browser's. */
  sha256: string;
  coveredFrom: string;
  coveredTo: string;
  names: string[];
  /** The page's id for the sheet (decision 0126), when it sent one. */
  clientId?: string | undefined;
}

/**
 * A resend never makes a second sheet (decision 0126). Holds the page's id for
 * a sheet until the caller's transaction ends, so two sends of one sheet run
 * one after the other, and gives the sheet already recorded with it, if any.
 * The unique index paper_sheets_client stands behind it. No id, no lock.
 */
export async function claimSheetClientId(
  tx: TenantTx,
  orgId: string,
  clientId: string | undefined,
): Promise<string | null> {
  if (!clientId) return null;
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`paper_sheet:${orgId}:${clientId}`}, 0))`.execute(
    tx,
  );
  const row = await tx
    .selectFrom('paper_sheets')
    .select('id')
    .where('client_id', '=', clientId)
    .executeTakeFirst();
  return row?.id ?? null;
}

/** Adds the sheet and its audit entry, in the caller's transaction. */
export async function recordPaperSheet(
  tx: TenantTx,
  actor: Actor,
  sheet: NewPaperSheet & ({ data: Buffer } | { storageKey: string }),
): Promise<string> {
  await checkSheetDates(tx, sheet);
  const home = await homeLocation(tx);
  const { id } = await tx
    .insertInto('paper_sheets')
    .values({
      org_id: actor.orgId,
      location_id: home.id,
      original_filename: sheet.filename,
      content_type: sheet.contentType,
      size_bytes: sheet.sizeBytes,
      sha256: sheet.sha256,
      data: 'data' in sheet ? sheet.data : null,
      storage_key: 'storageKey' in sheet ? sheet.storageKey : null,
      covered_from: sheet.coveredFrom,
      covered_to: sheet.coveredTo,
      names: sheet.names,
      client_id: sheet.clientId ?? null,
      uploaded_by: actor.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // Neither the file's name nor the names typed: the entry is evidence of its
  // own, and only needs to say which file it was.
  await audit(tx, actor, 'paper_sheet.added', id, {
    contentType: sheet.contentType,
    sizeBytes: sheet.sizeBytes,
    sha256: sheet.sha256,
    coveredFrom: sheet.coveredFrom,
    coveredTo: sheet.coveredTo,
    namesTyped: sheet.names.length,
  });
  return id;
}

/** A sheet's bytes or bucket key, for its download; recorded in the audit log. */
export async function paperSheetFile(tx: TenantTx, actor: Actor, id: string) {
  const row = await tx
    .selectFrom('paper_sheets')
    .select(['id', 'original_filename', 'content_type', 'sha256', 'data', 'storage_key'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw notFound('No such file');
  await audit(tx, actor, 'paper_sheet.downloaded', id, { sha256: row.sha256 });
  return row;
}

/** The sheets an audit packet for these dates lists: those whose days overlap it. */
export async function paperSheetsForPacket(
  tx: TenantTx,
  range: { from: string; to: string },
): Promise<PaperSheet[]> {
  const rows = await listed(tx)
    .where('s.covered_from', '<=', sql<Date>`${range.to}::date`)
    .where('s.covered_to', '>=', sql<Date>`${range.from}::date`)
    .orderBy('s.covered_from', 'asc')
    .orderBy('s.uploaded_at', 'asc')
    .orderBy('s.id')
    .execute();
  return rows.map(toSheet(await scanSummaries(tx)));
}

/**
 * What an audit packet lists apart from Entrisa's own records, each in its own
 * section: files from a previous system (decision 0060), paper sheets, and the
 * rows the site confirmed from them (decision 0110). The site's packet and an
 * auditor's are made from this one place, so neither can leave a section out.
 */
export async function apartForPacket(
  tx: TenantTx,
  range: { from: string; to: string },
): Promise<{
  previous: PreviousRecord[];
  paper: PaperSheet[];
  scanned: ScannedSheetForPacket[];
}> {
  return {
    previous: await previousRecordsForPacket(tx, range),
    paper: await paperSheetsForPacket(tx, range),
    scanned: await scannedForPacket(tx, range),
  };
}
