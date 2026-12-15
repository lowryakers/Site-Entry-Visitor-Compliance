// Pre-registration invites (decision 0088). A host or staff member invites a
// visitor by name, email, visitor type and day. The visitor opens the emailed
// link, gives their details, signs the agreements and adds a certificate. At
// the gate they scan the poster, their phone is recognised ("Welcome back",
// decision 0081), they answer the screening questions fresh, and the visit
// takes the invite's signatures as its own, marked as signed before arrival.
//
// Built on what is already here: the token stored as a hash and resolved by
// one narrow definer function (as booking links, decision 0047), the same
// signature checks as a sign-in, the same document path (decision 0058).
// Never the screening questions: an invite neither shows nor stores them.
import { inviteWatchedCurrent, siteSafetyVideo } from './safety-video.ts';
import {
  INVITE_DAYS_AFTER,
  INVITE_MAX_DAYS_AHEAD,
  type CoveredAgreement,
  type DocumentKind,
  type InviteCheckRequest,
  type InviteCheckResponse,
  type InviteCreateRequest,
  type InviteList,
  type InvitePage,
  type InviteState,
  type InviteStatus,
  type InviteSubmitData,
  type InviteSubmitResponse,
  type InviteSummary,
  type Language,
  type LocalizedText,
} from '@app/shared';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import type { TenantTx } from '../db/tenant.ts';
import type { EntryContext } from '../http/entry-auth.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { getBranding } from './branding.ts';
import {
  checkDocuments,
  enforceUploadCap,
  recordDocuments,
  siteToday,
  type CheckedUploads,
} from './documents.ts';
import { logoPath, logoVersion } from './logo.ts';
import { isKiosk } from './reuse.ts';
import { primaryLocation, requireLive } from './scheduling.ts';
import { hashToken, newToken } from './tokens.ts';
import {
  checkSignatures,
  currentRevisions,
  findOrCreatePerson,
  toEntryAgreement,
  type CurrentRevision,
} from './visits.ts';

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
/** Invites one site may send in a day: a ceiling against misuse, far above a real gate's. */
export const INVITES_PER_DAY = 200;

export const inviteEnded = () =>
  new HttpError(410, 'invite_ended', 'This invite has ended. Sign in at the site as usual.');

// ── Who a link belongs to ───────────────────────────────────────────────────

/** The invite a link opens, and whether it is still open. 404 for an unknown link. */
export async function resolveInvite(
  db: Database,
  token: string,
  billingEnabled: boolean,
): Promise<{ orgId: string; inviteId: string; open: boolean }> {
  if (!TOKEN.test(token)) throw notFound();
  const { rows } = await sql<{ org_id: string; invite_id: string; open: boolean }>`
    SELECT * FROM app.resolve_invite_token(${hashToken(token)})`.execute(db);
  const row = rows[0];
  if (!row) throw notFound();
  await requireLive(db, row.org_id, billingEnabled);
  return { orgId: row.org_id, inviteId: row.invite_id, open: row.open };
}

// ── Staff ───────────────────────────────────────────────────────────────────

/** First and last name from one field: the last word is the last name. */
export function splitName(full: string): { firstName: string; lastName: string } {
  const name = full.trim().replace(/\s+/g, ' ');
  const cut = name.lastIndexOf(' ');
  if (cut <= 0) return { firstName: name, lastName: '-' };
  return { firstName: name.slice(0, cut).slice(0, 80), lastName: name.slice(cut + 1).slice(0, 80) };
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function statusOf(
  row: {
    arrived_at: Date | null;
    canceled_at: Date | null;
    ready_at: Date | null;
    visit_on: string;
  },
  today: string,
): InviteStatus {
  if (row.arrived_at) return 'arrived';
  if (row.canceled_at) return 'canceled';
  if (addDays(row.visit_on, INVITE_DAYS_AFTER) < today) return 'ended';
  return row.ready_at ? 'ready' : 'sent';
}

function summaries(tx: TenantTx) {
  return tx
    .selectFrom('invites as i')
    .innerJoin('visitor_types as t', 't.id', 'i.visitor_type_id')
    .select([
      'i.id',
      'i.first_name',
      'i.last_name',
      'i.email',
      't.name as type_name',
      sql<string>`to_char(i.visit_on, 'YYYY-MM-DD')`.as('visit_on'),
      'i.host_name',
      'i.arrived_at',
      'i.canceled_at',
      'i.ready_at',
      'i.visit_id',
    ]);
}
type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaries>['execute']>>[number];

const toSummary = (r: SummaryRow, today: string): InviteSummary => ({
  id: r.id,
  name: `${r.first_name} ${r.last_name}`,
  email: r.email,
  visitorTypeName: r.type_name as LocalizedText,
  visitOn: r.visit_on,
  hostName: r.host_name,
  status: statusOf(r, today),
  visitId: r.visit_id,
});

/** Yesterday's invites and later, for the staff screen, with the form's visitor types. */
export async function listInvites(tx: TenantTx): Promise<InviteList> {
  const locationId = await primaryLocation(tx);
  const today = await siteToday(tx, locationId);
  const rows = await summaries(tx)
    .where('i.location_id', '=', locationId)
    .where('i.visit_on', '>=', sql<Date>`${addDays(today, -1)}::date`)
    .orderBy('i.visit_on')
    .orderBy('i.created_at')
    .execute();
  const types = await tx
    .selectFrom('visitor_types')
    .select(['id', 'name'])
    .where('active', '=', true)
    .orderBy('sort_order')
    .orderBy('key')
    .execute();
  return {
    today,
    invites: rows.map((r) => toSummary(r, today)),
    visitorTypes: types.map((t) => ({ id: t.id, name: t.name as LocalizedText })),
  };
}

/** The visitor's day, said in the email's language. */
const longDay = (day: string, language: Language) =>
  new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));

/**
 * Creates the invite and queues its email. The link is in the email only: the
 * row keeps its hash. The host is the person inviting: on the site's host list
 * when their email is there (they are then emailed at arrival, as any host),
 * else by name.
 */
export async function createInvite(
  tx: TenantTx,
  user: { orgId: string; userId: string },
  body: InviteCreateRequest & { language: Language },
  publicUrl: string,
): Promise<InviteSummary> {
  const locationId = await primaryLocation(tx);
  const today = await siteToday(tx, locationId);
  if (body.visitOn < today) throw badRequest('Choose today or a later day.');
  if (body.visitOn > addDays(today, INVITE_MAX_DAYS_AHEAD))
    throw badRequest(`Choose a day within ${INVITE_MAX_DAYS_AHEAD} days.`);
  const org = await tx
    .selectFrom('organizations')
    .select(['is_demo', 'name'])
    .executeTakeFirstOrThrow();
  if (org.is_demo) throw badRequest('The demo sends no invites.');
  const type = await tx
    .selectFrom('visitor_types')
    .select(['id', 'name'])
    .where('id', '=', body.visitorTypeId)
    .where('active', '=', true)
    .executeTakeFirst();
  if (!type) throw badRequest('That visitor type is not available here');
  const sent = await tx
    .selectFrom('invites')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('created_at', '>', sql<Date>`now() - interval '1 day'`)
    .executeTakeFirstOrThrow();
  if (sent.n >= INVITES_PER_DAY)
    throw new HttpError(429, 'rate_limited', 'This site has sent all the invites it can today.');
  const inviter = await tx
    .selectFrom('users')
    .select(['name', 'email'])
    .where('id', '=', user.userId)
    .executeTakeFirstOrThrow();
  const host = await tx
    .selectFrom('hosts')
    .select(['id', 'name'])
    .where('active', '=', true)
    .where('email', '=', inviter.email)
    .executeTakeFirst();
  const location = await tx
    .selectFrom('locations')
    .select('name')
    .where('id', '=', locationId)
    .executeTakeFirstOrThrow();
  const { firstName, lastName } = splitName(body.name);
  const token = newToken();
  const row = await tx
    .insertInto('invites')
    .values({
      org_id: user.orgId,
      location_id: locationId,
      visitor_type_id: type.id,
      first_name: firstName,
      last_name: lastName,
      email: body.email,
      visit_on: body.visitOn,
      host_id: host?.id ?? null,
      host_name: host?.name ?? inviter.name,
      language: body.language,
      token_hash: hashToken(token),
      invited_by: user.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('outbound_emails')
    .values({
      org_id: user.orgId,
      to_address: body.email,
      template: 'visitor_invite',
      language: body.language,
      data: JSON.stringify({
        link: `${publicUrl}/i/${token}`,
        name: firstName,
        organizationName: org.name,
        locationName: location.name,
        day: longDay(body.visitOn, body.language),
        invitedBy: inviter.name,
      }),
    })
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: user.orgId,
      actor_type: 'user',
      actor_id: user.userId,
      action: 'invite.created',
      subject_type: 'invite',
      subject_id: row.id,
      data: JSON.stringify({ visitOn: body.visitOn, visitorTypeId: type.id }),
    })
    .execute();
  const created = await summaries(tx).where('i.id', '=', row.id).executeTakeFirstOrThrow();
  return toSummary(created, today);
}

/** Staff cancel an invite not yet used: its link stops working at once. */
export async function cancelInvite(
  tx: TenantTx,
  user: { orgId: string; userId: string },
  inviteId: string,
): Promise<InviteSummary> {
  const r = await tx
    .updateTable('invites')
    .set({ canceled_at: new Date() })
    .where('id', '=', inviteId)
    .where('canceled_at', 'is', null)
    .where('arrived_at', 'is', null)
    .executeTakeFirst();
  const row = await summaries(tx).where('i.id', '=', inviteId).executeTakeFirst();
  if (!row) throw notFound('Invite not found');
  if (Number(r.numUpdatedRows) === 1)
    await tx
      .insertInto('audit_log')
      .values({
        org_id: user.orgId,
        actor_type: 'user',
        actor_id: user.userId,
        action: 'invite.canceled',
        subject_type: 'invite',
        subject_id: inviteId,
        data: '{}',
      })
      .execute();
  const locationId = await primaryLocation(tx);
  return toSummary(row, await siteToday(tx, locationId));
}

// ── The visitor's invite page ───────────────────────────────────────────────

async function inviteRow(tx: TenantTx, inviteId: string, lock = false) {
  let q = tx
    .selectFrom('invites')
    .selectAll()
    .select(sql<string>`to_char(visit_on, 'YYYY-MM-DD')`.as('visit_day'))
    .where('id', '=', inviteId);
  if (lock) q = q.forUpdate();
  const row = await q.executeTakeFirst();
  if (!row) throw notFound();
  return row;
}
type InviteRow = Awaited<ReturnType<typeof inviteRow>>;

async function stateOf(tx: TenantTx, row: InviteRow): Promise<InviteState> {
  if (row.arrived_at) return 'arrived';
  if (row.canceled_at) return 'canceled';
  const today = await siteToday(tx, row.location_id);
  return addDays(row.visit_day, INVITE_DAYS_AFTER) < today ? 'ended' : 'open';
}

/** The type's current agreements that need a signature, in their set order. */
async function agreementsOf(tx: TenantTx, typeId: string): Promise<CurrentRevision[]> {
  return (await currentRevisions(tx, [typeId])).filter((r) => r.requireSignature);
}

export async function invitePage(
  tx: TenantTx,
  inviteId: string,
  token: string,
  uploads: 'inline' | 'direct',
): Promise<InvitePage> {
  const row = await inviteRow(tx, inviteId);
  const site = await tx
    .selectFrom('locations as l')
    .innerJoin('organizations as o', 'o.id', 'l.org_id')
    .select(['o.name as organizationName', 'l.name as locationName'])
    .where('l.id', '=', row.location_id)
    .executeTakeFirstOrThrow();
  const version = await logoVersion(tx);
  const { brandColor } = await getBranding(tx);
  const shownSite = {
    organizationName: site.organizationName,
    locationName: site.locationName,
    logoUrl: version ? logoPath(`/api/invites/${token}/logo`, version) : null,
    brandColor,
  };
  const state = await stateOf(tx, row);
  if (state !== 'open') return { state, site: shownSite, visitOn: row.visit_day };
  const type = await tx
    .selectFrom('visitor_types')
    .select(['id', 'name', 'documents'])
    .where('id', '=', row.visitor_type_id)
    .executeTakeFirstOrThrow();
  const revisions = await currentRevisions(tx, [type.id]);
  const agreements = [];
  for (const r of revisions) agreements.push(await toEntryAgreement(tx, r));
  const signed = await tx
    .selectFrom('invite_signatures')
    .select('agreement_revision_id')
    .where('invite_id', '=', row.id)
    .execute();
  const current = new Set(revisions.map((r) => r.revisionId));
  // The site's safety video, offered before arriving (decision 0089).
  const safetyVideo = await siteSafetyVideo(tx, row.location_id);
  return {
    state,
    safetyVideo,
    videoWatched: safetyVideo ? await inviteWatchedCurrent(tx, row.id, row.location_id) : false,
    site: { ...shownSite, uploads },
    visitOn: row.visit_day,
    person: {
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email,
      phone: row.phone ?? '',
      company: row.company ?? '',
    },
    hostName: row.host_name,
    visitorType: {
      id: type.id,
      name: type.name as LocalizedText,
      agreements,
      documents: type.documents as DocumentKind[],
    },
    signed: signed.map((s) => s.agreement_revision_id).filter((id) => current.has(id)),
    ready: row.ready_at !== null,
  };
}

/**
 * The visitor's details, signatures and certificates, before arriving. Every
 * agreement that needs a signature is signed here, or was signed through this
 * invite before; a certificate is optional (the gate asks for one not given).
 * A certificate becomes a document of the person, offered at the gate by its
 * token like any document this phone gave before. No answers are taken.
 */
export async function submitInvite(
  tx: TenantTx,
  inviteId: string,
  data: InviteSubmitData,
  options: { documentsMaxPerDay: number | null; uploads: CheckedUploads },
): Promise<InviteSubmitResponse> {
  const row = await inviteRow(tx, inviteId, true);
  if ((await stateOf(tx, row)) !== 'open') throw inviteEnded();
  const { toRecord } = await checkSignatures(tx, row.visitor_type_id, data);
  const before = await tx
    .selectFrom('invite_signatures')
    .select('agreement_revision_id')
    .where('invite_id', '=', row.id)
    .execute();
  const signed = new Set([
    ...before.map((b) => b.agreement_revision_id),
    ...toRecord.map((s) => s.revision.revisionId),
  ]);
  const missing = (await agreementsOf(tx, row.visitor_type_id)).find(
    (r) => !signed.has(r.revisionId),
  );
  if (missing) throw badRequest(`Please sign: ${missing.title[data.language] ?? missing.title.en}`);

  const type = await tx
    .selectFrom('visitor_types')
    .select('documents')
    .where('id', '=', row.visitor_type_id)
    .executeTakeFirstOrThrow();
  const documents = await checkDocuments(
    tx,
    type.documents as DocumentKind[],
    data.documents,
    await siteToday(tx, row.location_id),
    options.uploads,
  );
  // The visitor is not at the gate: a file the bucket has not confirmed yet is
  // sent again, never waited on in the background.
  if (documents.given.some((g) => 'waiting' in g))
    throw new HttpError(
      503,
      'storage_unavailable',
      data.language === 'es'
        ? 'No pudimos guardar su documento. Inténtelo de nuevo.'
        : 'We could not save your document. Try again.',
    );
  if (options.documentsMaxPerDay !== null)
    await enforceUploadCap(
      tx,
      row.location_id,
      documents.given.filter((g) => 'upload' in g).length,
      options.documentsMaxPerDay,
    );
  let issued: InviteSubmitResponse['documents'] = [];
  if (documents.given.length) {
    const personId = await findOrCreatePerson(
      tx,
      row.org_id,
      {
        firstName: data.person.firstName,
        lastName: data.person.lastName,
        email: row.email,
        phone: data.person.phone,
        company: data.person.company,
      },
      false,
    );
    issued = await recordDocuments(tx, { orgId: row.org_id, personId, visitId: null }, documents);
  }
  const fresh = toRecord.filter(
    (s) => !before.some((b) => b.agreement_revision_id === s.revision.revisionId),
  );
  if (fresh.length)
    await tx
      .insertInto('invite_signatures')
      .values(
        fresh.map((s) => ({
          org_id: row.org_id,
          invite_id: row.id,
          agreement_revision_id: s.revision.revisionId,
          language: s.language,
          signed_name: s.signedName,
          method: s.drawing ? ('drawn' as const) : ('typed' as const),
          drawing_svg_path: s.drawing ?? null,
        })),
      )
      .execute();
  await tx
    .updateTable('invites')
    .set({
      first_name: data.person.firstName,
      last_name: data.person.lastName,
      phone: data.person.phone ?? null,
      company: data.person.company ?? null,
      ready_at: new Date(),
    })
    .where('id', '=', row.id)
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: row.org_id,
      actor_type: 'visitor',
      action: 'invite.ready',
      subject_type: 'invite',
      subject_id: row.id,
      data: JSON.stringify({
        name: `${data.person.firstName} ${data.person.lastName}`,
        signed: fresh.map((s) => ({ revisionId: s.revision.revisionId, language: s.language })),
        documents: issued.map((d) => d.kind),
      }),
    })
    .execute();
  return {
    visitorTypeId: row.visitor_type_id,
    hostId: row.host_id,
    hostName: row.host_name,
    email: row.email,
    documents: issued,
  };
}

// ── At the gate ─────────────────────────────────────────────────────────────

/** An invite this phone holds, if it is for this site. */
async function inviteAtGate(tx: TenantTx, entry: EntryContext, token: string) {
  if (!TOKEN.test(token)) return null;
  const row = await tx
    .selectFrom('invites')
    .selectAll()
    .select(sql<string>`to_char(visit_on, 'YYYY-MM-DD')`.as('visit_day'))
    .where('token_hash', '=', hashToken(token))
    .executeTakeFirst();
  return row ?? null;
}

/** Signatures made through the invite that are for these current revisions. */
async function inviteSignatures(tx: TenantTx, inviteId: string, revisionIds: string[]) {
  if (!revisionIds.length) return [];
  return tx
    .selectFrom('invite_signatures as s')
    .innerJoin('invites as i', 'i.id', 's.invite_id')
    .innerJoin('locations as l', 'l.id', 'i.location_id')
    .selectAll('s')
    .select(
      sql<string>`to_char((s.signed_at AT TIME ZONE l.timezone)::date, 'YYYY-MM-DD')`.as(
        'signed_on',
      ),
    )
    .where('s.invite_id', '=', inviteId)
    .where('s.agreement_revision_id', 'in', revisionIds)
    .execute();
}

/**
 * What "Welcome back" asks as it opens, for a phone that holds an invite: is
 * it for this site and still open, and which agreements it covers today. The
 * sign-in works it out again itself; this only saves taps.
 */
export async function inviteCover(
  tx: TenantTx,
  entry: EntryContext,
  request: InviteCheckRequest,
): Promise<InviteCheckResponse> {
  const row = await inviteAtGate(tx, entry, request.token);
  const none = { covered: [], videoWatched: false };
  if (await isKiosk(tx, entry)) return { state: 'other_site', ...none };
  // Another customer's invite is not visible here at all: the phone keeps it
  // for that site's poster (it forgets it by itself after its date).
  if (!row || row.location_id !== entry.locationId) return { state: 'other_site', ...none };
  if ((await stateOf(tx, row)) !== 'open') return { state: 'ended', ...none };
  // The site's safety video watched through it (decision 0089), whatever the type.
  const videoWatched = await inviteWatchedCurrent(tx, row.id, row.location_id);
  if (row.visitor_type_id !== request.visitorTypeId)
    return { state: 'open', covered: [], videoWatched };
  const revisions = await currentRevisions(tx, [row.visitor_type_id]);
  const found = await inviteSignatures(
    tx,
    row.id,
    revisions.map((r) => r.revisionId),
  );
  return {
    state: 'open',
    covered: found.map((s): CoveredAgreement => ({
      revisionId: s.agreement_revision_id,
      signedOn: s.signed_on,
    })),
    videoWatched,
  };
}

/** What a sign-in takes from an invite: its id, and the signatures to record as the visit's. */
export interface InviteTaken {
  inviteId: string;
  signatures: Awaited<ReturnType<typeof inviteSignatures>>;
}

/**
 * For a sign-in that names an invite: it must be this site's, still open, and
 * the visitor's own (the same email). Otherwise the sign-in is refused as
 * "ended", and the phone forgets the invite and asks for everything. On a
 * kiosk an invite is never used: a shared tablet holds nobody's invite.
 */
export async function takeInvite(
  tx: TenantTx,
  entry: EntryContext,
  token: string,
  visitorTypeId: string,
  email: string | undefined,
  revisionIds: string[],
): Promise<InviteTaken | null> {
  if (await isKiosk(tx, entry)) return null;
  const row = await inviteAtGate(tx, entry, token);
  if (
    !row ||
    row.location_id !== entry.locationId ||
    (await stateOf(tx, row)) !== 'open' ||
    !email ||
    row.email.toLowerCase() !== email.trim().toLowerCase()
  )
    throw inviteEnded();
  // A different visitor type (the visitor chose Edit): the invite's signatures
  // are for another set of agreements, so nothing is taken and it stays open.
  if (row.visitor_type_id !== visitorTypeId) return null;
  // Locked so two sign-ins with one invite cannot both use it.
  await tx.selectFrom('invites').select('id').where('id', '=', row.id).forUpdate().execute();
  return { inviteId: row.id, signatures: await inviteSignatures(tx, row.id, revisionIds) };
}

/** After the visit is written: its signatures from the invite, and the invite marked used. */
export async function recordInviteArrival(
  tx: TenantTx,
  entry: EntryContext,
  visitId: string,
  taken: InviteTaken,
): Promise<void> {
  if (taken.signatures.length)
    await tx
      .insertInto('signatures')
      .values(
        taken.signatures.map((s) => ({
          org_id: entry.orgId,
          visit_id: visitId,
          agreement_revision_id: s.agreement_revision_id,
          language: s.language,
          signed_name: s.signed_name,
          method: s.method,
          drawing_svg_path: s.drawing_svg_path,
          // When the visitor signed, on their invite page: never the arrival time.
          signed_at: s.signed_at,
          signed_before_arrival: true,
        })),
      )
      .execute();
  const used = await tx
    .updateTable('invites')
    .set({ visit_id: visitId, arrived_at: new Date() })
    .where('id', '=', taken.inviteId)
    .where('arrived_at', 'is', null)
    .where('canceled_at', 'is', null)
    .executeTakeFirst();
  if (Number(used.numUpdatedRows) !== 1) throw inviteEnded();
}
