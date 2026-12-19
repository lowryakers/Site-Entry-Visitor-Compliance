// What a site's own staff see: who is on site now (the evacuation list), the
// visit log, and each visit in full with exactly what was signed. Everything
// runs inside withTenant, so a query can only ever see the staff member's org.
import { visitWatch } from './safety-video.ts';
import type {
  EntryPointInfo,
  LocalizedText,
  RefusedSignIn,
  SignedOutMethod,
  VisitDetail,
  VisitSummary,
} from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { notFound } from '../http/http-error.ts';
import { hashToken, newToken } from './tokens.ts';
import { visitDocuments } from './documents.ts';
import { alertNotThrough, HOST_ALERT_TEMPLATES } from './hosts.ts';
import { matchesAny } from './search.ts';

const summaries = (tx: TenantTx) =>
  tx
    .selectFrom('visits as v')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    // The booking it came from, if any (decision 0047): one booking per visit.
    .leftJoin('bookings as b', 'b.visit_id', 'v.id')
    .select([
      'v.id',
      'b.starts_at as booking_starts_at',
      'p.first_name',
      'p.last_name',
      'p.company',
      't.name as type_name',
      'l.name as location_name',
      'v.host_name',
      'v.signed_in_at',
      'v.signed_out_at',
      'v.signed_out_method',
      'v.signed_out_by',
      'v.documents_required',
      'v.uploads_refused',
      'v.video_not_watched',
    ])
    // The alert for this visit, if one was sent (decision 0085).
    .select((eb) =>
      eb
        .selectFrom('outbound_emails as e')
        .select(alertNotThrough('e').as('failed'))
        .whereRef('e.visit_id', '=', 'v.id')
        .where('e.template', 'in', HOST_ALERT_TEMPLATES)
        .orderBy('e.created_at', 'desc')
        .limit(1)
        .as('host_alert_failed'),
    );

type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaries>['executeTakeFirstOrThrow']>>;

const toSummary = (r: SummaryRow, documents: VisitSummary['documents']): VisitSummary => ({
  id: r.id,
  visitorName: `${r.first_name} ${r.last_name}`,
  company: r.company,
  visitorTypeName: r.type_name as LocalizedText,
  locationName: r.location_name,
  hostName: r.host_name,
  signedInAt: r.signed_in_at.toISOString(),
  signedOutAt: r.signed_out_at?.toISOString() ?? null,
  signedOutMethod: r.signed_out_method as SignedOutMethod | null,
  signedOutBy: r.signed_out_by,
  documents,
  bookingStartsAt: r.booking_starts_at ? new Date(r.booking_starts_at).toISOString() : null,
  hostAlertFailed: r.host_alert_failed === true,
  videoNotWatched: r.video_not_watched === 'offline' ? 'offline' : null,
});

/** Summaries with each visit's documents, read in one query for the whole list. */
async function toSummaries(tx: TenantTx, rows: SummaryRow[]): Promise<VisitSummary[]> {
  const documents = await visitDocuments(
    tx,
    rows.map((r) => ({
      id: r.id,
      documentsRequired: r.documents_required,
      uploadsRefused: r.uploads_refused,
    })),
  );
  return rows.map((r) => toSummary(r, documents.get(r.id) ?? []));
}

/** Everyone signed in and not yet out, newest first: the list to read out in an evacuation. */
export async function onSite(tx: TenantTx): Promise<VisitSummary[]> {
  const rows = await summaries(tx)
    .where('v.signed_out_at', 'is', null)
    .orderBy('v.signed_in_at', 'desc')
    .execute();
  return toSummaries(tx, rows);
}

export interface LogQuery {
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
  show?: 'documents' | 'on_site' | undefined;
  limit: number;
}

/**
 * A visit asked for a document it has no current one of: for some kind it
 * requires, the file shown (the latest added by staff, else the one given at
 * sign-in) is missing or was not current. The same rule as `status` in
 * visitDocuments, in SQL so a limit counts matching visits and no others.
 */
const lacksCurrentDocument = sql<boolean>`EXISTS (
  SELECT 1 FROM unnest(v.documents_required) AS k(kind)
  WHERE NOT coalesce((
    SELECT vd.current FROM visit_documents vd
    JOIN documents d ON d.id = vd.document_id
    WHERE vd.visit_id = v.id AND d.kind = k.kind
      AND (vd.source = 'sign_in' OR (vd.source = 'staff_later' AND vd.added_at IS NOT NULL))
    ORDER BY (vd.source = 'staff_later') DESC, vd.added_at DESC
    LIMIT 1
  ), false)
)`;

export async function visitLog(tx: TenantTx, query: LogQuery): Promise<VisitSummary[]> {
  let q = summaries(tx);
  if (query.from) q = q.where('v.signed_in_at', '>=', new Date(query.from));
  if (query.to) q = q.where('v.signed_in_at', '<', new Date(query.to));
  if (query.q)
    q = q.where(
      matchesAny(query.q, [
        sql`p.first_name || ' ' || p.last_name`,
        sql`p.company`,
        sql`v.host_name`,
        sql`p.email`,
      ]),
    );
  if (query.show === 'on_site') q = q.where('v.signed_out_at', 'is', null);
  if (query.show === 'documents') q = q.where(lacksCurrentDocument);
  const rows = await q.orderBy('v.signed_in_at', 'desc').limit(query.limit).execute();
  return toSummaries(tx, rows);
}

/**
 * Sign-ins stopped at the gate, newest first (decision 0076). They are audit
 * rows ('visit.blocked'), not visits. The name and the visitor type are all that is
 * returned: the row's question key and document kinds say why, and never leave
 * this query, so a screening refusal looks like any other (decision 0021).
 * Searched by name and email, which is all a refusal keeps of the person.
 */
export async function refusals(
  tx: TenantTx,
  query: Omit<LogQuery, 'show'>,
): Promise<RefusedSignIn[]> {
  let q = tx
    .selectFrom('audit_log as a')
    .innerJoin('visitor_types as t', (j) =>
      j.on(sql<boolean>`t.id::text = a.subject_id`).on('a.subject_type', '=', 'visitor_type'),
    )
    .where('a.action', '=', 'visit.blocked')
    // A person with some of the locations (decision 0106): refusals at their entry points.
    .where(
      sql<boolean>`(app.location_scope() IS NULL OR EXISTS (
        SELECT 1 FROM entry_points e WHERE e.id::text = a.data ->> 'entryPointId'))`,
    )
    .select([
      sql<string>`a.id::text`.as('id'),
      sql<string>`coalesce(a.data->>'name', '')`.as('name'),
      't.name as type_name',
      'a.occurred_at',
    ]);
  if (query.from) q = q.where('a.occurred_at', '>=', new Date(query.from));
  if (query.to) q = q.where('a.occurred_at', '<', new Date(query.to));
  if (query.q) q = q.where(matchesAny(query.q, [sql`a.data->>'name'`, sql`a.data->>'email'`]));
  const rows = await q.orderBy('a.occurred_at', 'desc').limit(query.limit).execute();
  return rows.map((r) => ({
    id: r.id,
    visitorName: r.name,
    visitorTypeName: r.type_name as LocalizedText,
    refusedAt: r.occurred_at.toISOString(),
  }));
}

export async function visitDetail(tx: TenantTx, visitId: string): Promise<VisitDetail> {
  const base = await summaries(tx)
    .innerJoin('people as pp', 'pp.id', 'v.person_id')
    .select(['pp.email', 'pp.phone', 'v.language', 'v.answers'])
    .where('v.id', '=', visitId)
    .executeTakeFirst();
  if (!base) throw notFound('Visit not found');
  const signatures = await tx
    .selectFrom('signatures as s')
    .innerJoin('agreement_revisions as r', 'r.id', 's.agreement_revision_id')
    .where('s.visit_id', '=', visitId)
    .select([
      'r.title',
      'r.revision',
      's.language',
      's.signed_name',
      's.method',
      's.drawing_svg_path',
      's.content_sha256',
      's.signed_at',
      's.signed_before_arrival',
    ])
    .orderBy('s.signed_at')
    .execute();
  // Agreements this visit was covered for by an earlier signature (decision
  // 0035): the original signature, as it was made, and the visit it was made in.
  const covered = await tx
    .selectFrom('signature_reuses as c')
    .innerJoin('signatures as s', 's.id', 'c.signature_id')
    .innerJoin('agreement_revisions as r', 'r.id', 'c.agreement_revision_id')
    .where('c.visit_id', '=', visitId)
    .select([
      'r.title',
      'r.revision',
      's.language',
      's.signed_name',
      's.content_sha256',
      's.signed_at',
      's.visit_id',
    ])
    .orderBy('s.signed_at')
    .execute();
  const [summary] = await toSummaries(tx, [base]);
  if (!summary) throw notFound('Visit not found');
  return {
    ...summary,
    email: base.email,
    phone: base.phone,
    language: base.language as VisitDetail['language'],
    answers: base.answers as VisitDetail['answers'],
    signatures: signatures.map((s) => ({
      agreementTitle: s.title as LocalizedText,
      revision: s.revision,
      language: s.language as VisitDetail['language'],
      signedName: s.signed_name,
      method: s.method as 'drawn' | 'typed',
      drawing: s.drawing_svg_path,
      contentSha256: s.content_sha256,
      signedAt: s.signed_at.toISOString(),
      beforeArrival: s.signed_before_arrival,
    })),
    covered: covered.map((c) => ({
      agreementTitle: c.title as LocalizedText,
      revision: c.revision,
      language: c.language as VisitDetail['language'],
      signedName: c.signed_name,
      contentSha256: c.content_sha256,
      signedAt: c.signed_at.toISOString(),
      signedInVisitId: c.visit_id,
    })),
    safetyVideo: await visitWatch(tx, visitId),
  };
}

/** Staff closing a visit for someone who left without signing out. Recorded as 'host', with who did it. */
export async function signOutByStaff(
  tx: TenantTx,
  visitId: string,
  user: { id: string },
): Promise<VisitDetail> {
  const staff = await tx
    .selectFrom('users')
    .select('name')
    .where('id', '=', user.id)
    .executeTakeFirstOrThrow();
  const closed = await tx
    .updateTable('visits')
    .set({ signed_out_at: new Date(), signed_out_method: 'host', signed_out_by: staff.name })
    .where('id', '=', visitId)
    .where('signed_out_at', 'is', null)
    .returning('org_id')
    .executeTakeFirst();
  if (closed) {
    await tx
      .insertInto('audit_log')
      .values({
        org_id: closed.org_id,
        actor_type: 'user',
        actor_id: user.id,
        action: 'visit.signed_out',
        subject_type: 'visit',
        subject_id: visitId,
        data: JSON.stringify({ method: 'host' }),
      })
      .execute();
  }
  return visitDetail(tx, visitId);
}

export async function entryPoints(tx: TenantTx, publicUrl: string): Promise<EntryPointInfo[]> {
  const rows = await tx
    .selectFrom('entry_points as e')
    .innerJoin('locations as l', 'l.id', 'e.location_id')
    .where('e.revoked_at', 'is', null)
    .select(['e.id', 'e.label', 'e.kind', 'l.name as location_name', 'e.token'])
    // Oldest location first, so a location added later (decision 0095) never
    // takes the place of the site's own QR code on setup screens.
    .orderBy('l.created_at')
    .orderBy('l.id')
    // QR posters first: the first one is "the" QR code on setup screens.
    .orderBy(sql`e.kind = 'kiosk'`)
    .orderBy('e.label')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    kind: r.kind as EntryPointInfo['kind'],
    locationName: r.location_name,
    url: r.token ? new URL(`/e/${r.token}`, publicUrl).toString() : null,
  }));
}

/**
 * The site's tablet-at-the-door link: an entry point of kind 'kiosk', which
 * resets after every visitor and never keeps anyone's pass. Created once, at
 * the first location; asking again returns the same one.
 */
export async function ensureKioskEntryPoint(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  publicUrl: string,
): Promise<EntryPointInfo[]> {
  const existing = await tx
    .selectFrom('entry_points')
    .select('id')
    .where('kind', '=', 'kiosk')
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!existing) {
    const location = await tx
      .selectFrom('locations')
      .select('id')
      .orderBy('created_at')
      .executeTakeFirstOrThrow();
    const token = newToken();
    const created = await tx
      .insertInto('entry_points')
      .values({
        org_id: actor.orgId,
        location_id: location.id,
        kind: 'kiosk',
        label: 'Tablet at the door',
        token,
        token_hash: hashToken(token),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action: 'entry_point.created',
        subject_type: 'entry_point',
        subject_id: created.id,
        data: JSON.stringify({ kind: 'kiosk' }),
      })
      .execute();
  }
  return entryPoints(tx, publicUrl);
}
