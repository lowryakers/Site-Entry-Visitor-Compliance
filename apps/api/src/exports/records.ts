// The records an export is made from: every visit in a date range with what was
// asked, what was signed, and the exact wording of each agreement signed. One
// query per kind of row, whatever the number of visits.
import type {
  Language,
  LocalizedText,
  SignedOutMethod,
  VisitDetail,
  VisitDocument,
  VisitVideoWatch,
} from '@app/shared';
import { localize } from '@app/shared/locale';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { visitDocuments } from '../domain/documents.ts';
import { visitWatches } from '../domain/safety-video.ts';

/** More than a small site signs in in a year; past it, ask for a shorter range. */
export const EXPORT_MAX_VISITS = 5000;

export interface ExportVisit {
  id: string;
  firstName: string;
  lastName: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  visitorTypeName: LocalizedText;
  locationName: string;
  timezone: string;
  hostName: string | null;
  language: Language;
  answers: VisitDetail['answers'];
  signedInAt: Date;
  /**
   * A kiosk sign-in kept with no signal (decision 0090): the tablet's clock
   * when it was finished. signedInAt is when the server received it.
   */
  recordedOfflineAt: Date | null;
  /**
   * A sign-out a visitor's phone kept with no signal (decision 0094): the
   * phone's clock when they tapped Sign out. signedOutAt is when the server
   * received it.
   */
  signedOutOfflineAt: Date | null;
  signedOutAt: Date | null;
  signedOutMethod: SignedOutMethod | null;
  signedOutBy: string | null;
  signatures: ExportSignature[];
  /** Agreements covered by an earlier signature instead of a new one (decision 0035). */
  covered: ExportCover[];
  documents: VisitDocument[];
  /** The site's safety video watch the visit was signed in with (decision 0089). */
  safetyVideo: VisitVideoWatch | null;
}

/** The original signature a visit relied on, as it was made. */
export interface ExportCover {
  wordingKey: string;
  agreementTitle: string;
  revision: number;
  language: Language;
  signedName: string;
  contentSha256: string;
  signedAt: Date;
  /** The visit the signature was made in, which may be outside the range. */
  signedInVisitId: string;
}

export interface ExportSignature {
  wordingKey: string;
  agreementTitle: string;
  revision: number;
  language: Language;
  signedName: string;
  method: 'drawn' | 'typed';
  drawing: string | null;
  contentSha256: string;
  signedAt: Date;
}

/** One agreement revision in one language: the words a signature's hash is of. */
export interface ExportWording {
  key: string;
  title: string;
  body: string;
  revision: number;
  language: Language;
  contentSha256: string;
}

/** One person on a roll call's list, and who marked them accounted for, when. */
export interface ExportRollCallPerson {
  visitId: string;
  firstName: string;
  lastName: string;
  company: string | null;
  visitorTypeName: LocalizedText;
  accountedAt: Date | null;
  accountedBy: string | null;
}

/** An evacuation roll call (decision 0018) started in the range. */
export interface ExportRollCall {
  id: string;
  startedAt: Date;
  startedBy: string;
  finishedAt: Date | null;
  finishedBy: string | null;
  people: ExportRollCallPerson[];
}

export interface ExportRecords {
  organizationName: string;
  /** The first location's zone: the time the packet itself was made is shown in it. */
  timezone: string;
  generatedBy: string;
  generatedAt: Date;
  from: string;
  to: string;
  visits: ExportVisit[];
  /**
   * Each wording signed in the range, once, in the order first signed, then
   * each wording a visit in the range was covered by, even if signed before it.
   */
  wordings: ExportWording[];
  /** Roll calls started in the range, in the site's own time (the first location's zone). */
  rollCalls: ExportRollCall[];
  /**
   * Check-ins refused at the door in the range (audit_log 'visit.blocked'):
   * a count, never who or why (decision 0021).
   */
  refusals: number;
  /**
   * The site's newest records seal (decision 0082), or null before its first
   * night. Printed on the cover: it covers every day up to its own.
   */
  seal: { day: string; hash: string } | null;
}

export class TooManyVisits extends Error {}

/**
 * The hash of what a visitor signed, computed the same way the database does
 * (app.revision_content_hash). The export recomputes it from the words it
 * prints, so a packet can never show wording other than what was signed.
 */
export function wordingHash(title: string, body: string): string {
  return createHash('sha256').update(`${title}\n\n${body}`, 'utf8').digest('hex');
}

export async function loadExport(
  tx: TenantTx,
  range: { from: string; to: string },
  /** Who the packet is made by: a signed-in user, or a name (an auditor's link, decision 0082). */
  by: { userId: string } | { name: string },
): Promise<ExportRecords> {
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  const home = await tx
    .selectFrom('locations')
    .select('timezone')
    .orderBy('created_at')
    .executeTakeFirst();
  const generatedBy =
    'name' in by
      ? by.name
      : (
          await tx
            .selectFrom('users')
            .select('name')
            .where('id', '=', by.userId)
            .executeTakeFirstOrThrow()
        ).name;

  // A visit belongs to the day it began at its own location.
  const day = sql<string>`((v.signed_in_at AT TIME ZONE l.timezone)::date)`;
  const visits = await tx
    .selectFrom('visits as v')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .where(day, '>=', sql<string>`${range.from}::date`)
    .where(day, '<=', sql<string>`${range.to}::date`)
    .select([
      'v.id',
      'p.first_name',
      'p.last_name',
      'p.company',
      'p.email',
      'p.phone',
      't.name as type_name',
      'l.name as location_name',
      'l.timezone',
      'v.host_name',
      'v.language',
      'v.answers',
      'v.signed_in_at',
      'v.offline_recorded_at',
      'v.offline_signed_out_at',
      'v.signed_out_at',
      'v.signed_out_method',
      'v.signed_out_by',
      'v.documents_required',
    ])
    .orderBy('v.signed_in_at')
    .orderBy('v.id')
    .limit(EXPORT_MAX_VISITS + 1)
    .execute();
  if (visits.length > EXPORT_MAX_VISITS) throw new TooManyVisits();

  const ids = visits.map((v) => v.id);
  const signatures = ids.length
    ? await tx
        .selectFrom('signatures as s')
        .innerJoin('agreement_revisions as r', 'r.id', 's.agreement_revision_id')
        .where('s.visit_id', 'in', ids)
        .select([
          's.visit_id',
          's.agreement_revision_id',
          's.language',
          's.signed_name',
          's.method',
          's.drawing_svg_path',
          's.content_sha256',
          's.signed_at',
          'r.title',
          'r.body',
          'r.revision',
        ])
        .orderBy('s.signed_at')
        .orderBy('s.id')
        .execute()
    : [];

  const wordings = new Map<string, ExportWording>();
  const byVisit = new Map<string, ExportSignature[]>();
  /** Adds a signature's wording, once, after checking it against the stored hash. */
  const addWording = (s: {
    agreement_revision_id: string;
    language: string;
    title: unknown;
    body: unknown;
    revision: number;
    content_sha256: string;
  }) => {
    const language = s.language as Language;
    const title = (s.title as Record<string, string>)[language] ?? '';
    const body = (s.body as Record<string, string>)[language] ?? '';
    const key = `${s.agreement_revision_id}:${language}`;
    if (!wordings.has(key)) {
      const computed = wordingHash(title, body);
      // The stored hash was set by the database from these same words; a
      // mismatch means the evidence was altered, and no packet is produced.
      if (computed !== s.content_sha256)
        throw new Error(`Wording of revision ${s.agreement_revision_id} does not match its hash`);
      wordings.set(key, {
        key,
        title,
        body,
        revision: s.revision,
        language,
        contentSha256: computed,
      });
    }
    return { key, title, language };
  };
  for (const s of signatures) {
    const { key, title, language } = addWording(s);
    const list = byVisit.get(s.visit_id) ?? [];
    list.push({
      wordingKey: key,
      agreementTitle: title,
      revision: s.revision,
      language,
      signedName: s.signed_name,
      method: s.method as 'drawn' | 'typed',
      drawing: s.drawing_svg_path,
      contentSha256: s.content_sha256,
      signedAt: s.signed_at,
    });
    byVisit.set(s.visit_id, list);
  }

  // Visits covered by an earlier signature: the original, wherever it was made.
  const covers = ids.length
    ? await tx
        .selectFrom('signature_reuses as c')
        .innerJoin('signatures as s', 's.id', 'c.signature_id')
        .innerJoin('agreement_revisions as r', 'r.id', 'c.agreement_revision_id')
        .where('c.visit_id', 'in', ids)
        .select([
          'c.visit_id',
          's.visit_id as signed_in_visit_id',
          's.agreement_revision_id',
          's.language',
          's.signed_name',
          's.content_sha256',
          's.signed_at',
          'r.title',
          'r.body',
          'r.revision',
        ])
        .orderBy('s.signed_at')
        .orderBy('s.id')
        .execute()
    : [];
  const coveredByVisit = new Map<string, ExportCover[]>();
  for (const c of covers) {
    const { key, title, language } = addWording(c);
    const list = coveredByVisit.get(c.visit_id) ?? [];
    list.push({
      wordingKey: key,
      agreementTitle: title,
      revision: c.revision,
      language,
      signedName: c.signed_name,
      contentSha256: c.content_sha256,
      signedAt: c.signed_at,
      signedInVisitId: c.signed_in_visit_id,
    });
    coveredByVisit.set(c.visit_id, list);
  }

  const homeZone = home?.timezone ?? 'UTC';
  const rollCalls = await loadRollCalls(tx, range, homeZone);
  const refusals = await countRefusals(tx, range, homeZone);
  const seal = await newestSeal(tx);

  const documents = await visitDocuments(
    tx,
    visits.map((v) => ({ id: v.id, documentsRequired: v.documents_required })),
  );
  const watches = await visitWatches(
    tx,
    visits.map((v) => v.id),
  );

  return {
    organizationName: org.name,
    timezone: homeZone,
    generatedBy,
    generatedAt: new Date(),
    from: range.from,
    to: range.to,
    wordings: [...wordings.values()],
    rollCalls,
    refusals,
    seal,
    visits: visits.map((v) => ({
      id: v.id,
      firstName: v.first_name,
      lastName: v.last_name,
      company: v.company,
      email: v.email,
      phone: v.phone,
      visitorTypeName: v.type_name as LocalizedText,
      locationName: v.location_name,
      timezone: v.timezone,
      hostName: v.host_name,
      language: v.language as Language,
      answers: v.answers as VisitDetail['answers'],
      signedInAt: v.signed_in_at,
      recordedOfflineAt: v.offline_recorded_at,
      signedOutOfflineAt: v.offline_signed_out_at,
      signedOutAt: v.signed_out_at,
      signedOutMethod: v.signed_out_method as SignedOutMethod | null,
      signedOutBy: v.signed_out_by,
      signatures: byVisit.get(v.id) ?? [],
      covered: coveredByVisit.get(v.id) ?? [],
      documents: documents.get(v.id) ?? [],
      safetyVideo: watches.get(v.id) ?? null,
    })),
  };
}

/** The site's newest records seal (decision 0082), or null before its first night. */
export async function newestSeal(tx: TenantTx): Promise<{ day: string; hash: string } | null> {
  const s = await tx
    .selectFrom('record_seals')
    .select([sql<string>`day::text`.as('day'), 'hash'])
    .orderBy('day', 'desc')
    .limit(1)
    .executeTakeFirst();
  return s ? { day: s.day, hash: s.hash } : null;
}

/**
 * Roll calls started in the range. A roll call is called across the whole
 * site, so its day is the site's own (the first location's zone). A start that
 * joined another roll call (decision 0071) is not one of its own: its people
 * and marks are on the roll call it joined, so it is left out of the cover's
 * count, the packet and the spreadsheet.
 */
async function loadRollCalls(
  tx: TenantTx,
  range: { from: string; to: string },
  timezone: string,
): Promise<ExportRollCall[]> {
  const day = sql<string>`((r.started_at AT TIME ZONE ${timezone})::date)`;
  const heads = await tx
    .selectFrom('roll_calls as r')
    .innerJoin('users as s', 's.id', 'r.started_by')
    .leftJoin('users as f', 'f.id', 'r.finished_by')
    .where(day, '>=', sql<string>`${range.from}::date`)
    .where(day, '<=', sql<string>`${range.to}::date`)
    .where('r.merged_into', 'is', null)
    .select([
      'r.id',
      'r.started_at',
      's.name as started_by',
      'r.finished_at',
      'f.name as finished_by',
    ])
    .orderBy('r.started_at')
    .orderBy('r.id')
    .execute();
  if (!heads.length) return [];
  const people = await tx
    .selectFrom('roll_call_people as rp')
    .innerJoin('visits as v', 'v.id', 'rp.visit_id')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .leftJoin('users as u', 'u.id', 'rp.accounted_by')
    .where(
      'rp.roll_call_id',
      'in',
      heads.map((h) => h.id),
    )
    .select([
      'rp.roll_call_id',
      'rp.visit_id',
      'p.first_name',
      'p.last_name',
      'p.company',
      't.name as type_name',
      'rp.accounted_at',
      'u.name as accounted_by',
    ])
    .orderBy(sql`lower(p.last_name)`)
    .orderBy(sql`lower(p.first_name)`)
    .orderBy('rp.visit_id')
    .execute();
  const byCall = new Map<string, ExportRollCallPerson[]>();
  for (const p of people) {
    const list = byCall.get(p.roll_call_id) ?? [];
    list.push({
      visitId: p.visit_id,
      firstName: p.first_name,
      lastName: p.last_name,
      company: p.company,
      visitorTypeName: p.type_name as LocalizedText,
      accountedAt: p.accounted_at,
      accountedBy: p.accounted_by,
    });
    byCall.set(p.roll_call_id, list);
  }
  return heads.map((h) => ({
    id: h.id,
    startedAt: h.started_at,
    startedBy: h.started_by,
    finishedAt: h.finished_at,
    finishedBy: h.finished_by,
    people: byCall.get(h.id) ?? [],
  }));
}

/**
 * How many check-ins were refused in the range: screening stops and missing
 * documents at a site that requires them. Counted by the day at the location
 * the visitor tried to enter. The count is all that is read: never the row's data
 * beyond where it happened, so never who or why.
 */
async function countRefusals(
  tx: TenantTx,
  range: { from: string; to: string },
  homeZone: string,
): Promise<number> {
  const zone = sql<string>`coalesce(l.timezone, ${homeZone})`;
  const day = sql<string>`((a.occurred_at AT TIME ZONE ${zone})::date)`;
  const row = await tx
    .selectFrom('audit_log as a')
    .leftJoin('entry_points as e', (j) =>
      j.on('e.id', '=', sql<string>`(a.data ->> 'entryPointId')::uuid`),
    )
    .leftJoin('locations as l', 'l.id', 'e.location_id')
    .where('a.action', '=', 'visit.blocked')
    // A person with some of the locations (decision 0097): refusals at their entry points.
    .where(sql<boolean>`(app.location_scope() IS NULL OR e.id IS NOT NULL)`)
    // A day either side, for any zone, so the index on time is used.
    .where('a.occurred_at', '>=', sql<Date>`${range.from}::date - interval '1 day'`)
    .where('a.occurred_at', '<', sql<Date>`${range.to}::date + interval '2 days'`)
    .where(day, '>=', sql<string>`${range.from}::date`)
    .where(day, '<=', sql<string>`${range.to}::date`)
    .select(sql<number>`count(*)::int`.as('n'))
    .executeTakeFirstOrThrow();
  return row.n;
}

/** The cover's counts (decision 0070): numbers, from records already loaded. */
export function coverCounts(
  records: ExportRecords,
  language: Language,
): {
  signatures: number;
  byType: { name: string; visits: number }[];
  documentsNotCurrent: number;
} {
  const byType = new Map<string, number>();
  let signatures = 0;
  let documentsNotCurrent = 0;
  for (const v of records.visits) {
    signatures += v.signatures.length;
    const name = localize(v.visitorTypeName, language);
    byType.set(name, (byType.get(name) ?? 0) + 1);
    // How it stood at sign-in: a certificate staff added later does not change it.
    documentsNotCurrent += v.documents.filter((d) => d.atSignIn !== 'current').length;
  }
  return {
    signatures,
    byType: [...byType]
      .map(([name, visits]) => ({ name, visits }))
      .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, language)),
    documentsNotCurrent,
  };
}
