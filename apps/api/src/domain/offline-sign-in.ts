// A sign-in a kiosk tablet (decision 0090) or a visitor's own phone (decision
// 0094) finished with no signal, arriving when the signal is back. The person is already inside: what the tablet
// recorded is recorded, with the tablet's clock beside the server's. It is
// never refused for a rule that changed after the tablet loaded the form (new
// wording, a document rule, the day's upload limit); only a request that could
// not have come from the form, or one older than the tablet keeps it, is.
//
// Every row it writes takes the database's own time of writing (the column
// defaults), never the tablet's: the records seal (decision 0082) groups
// evidence by day, and a sign-in sent days late must land on the day it was
// received, or it would change a day already sealed. The tablet's time is
// kept only in visits.offline_recorded_at and offline_sent_at, which the seal
// does not read.
//
// No screening answer ever arrives here (decision 0021): only "passed" or
// "stopped". A pass is rebuilt as each screening question asked answered with
// its allowed answer, so the stored record is the same as online.
import {
  DOCUMENT_MAX_BYTES,
  isScreeningQuestion,
  OFFLINE_EXPIRE_DAYS,
  Questions,
  withPassedScreening,
  type DocumentKind,
  type LocalizedText,
  type OfflineSignInData,
  type OfflineSignInResponse,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import type { EntryContext } from '../http/entry-auth.ts';
import { HttpError } from '../http/http-error.ts';
import {
  checkDocuments,
  detectDocumentType,
  enforceUploadCap,
  recordDocuments,
  siteToday,
  type CheckedUploads,
  type DocumentCheck,
} from './documents.ts';
import { recordVisitWatch, watchForSignIn, type WatchToRecord } from './safety-video.ts';
import { hashToken, newToken } from './tokens.ts';
import { contentHash, displayLanguage, findOrCreatePerson, keptAnswers } from './visits.ts';

/** A tablet's clock may run this far ahead of the server's (as for a roll call, decision 0071). */
const AHEAD_MS = 2 * 60_000;

/**
 * Every reason a kept sign-in may be refused (decision 0090, "The person is
 * already inside"), and nothing else: each is a request that could not have
 * come from the form, or one kept too long. A refused sign-in stays on the
 * device, marked, and is never sent again, so a rule that changed after the
 * form loaded (a host, a question, a document, an agreement, a type turned
 * off, an upload's hold) is never one of these. The batch route turns any
 * other error into the server's own (the device keeps the sign-in and sends
 * it again), so a refusal added later anywhere on the path cannot drop a
 * sign-in unless it is added here, in the decision and in its test.
 */
export const KEPT_REFUSALS = {
  /** A phone's kept sign-in carries the pass it made; a tablet's never does. */
  pass_mismatch: 'A sign-in kept on a phone carries its pass; a kiosk tablet is never given one',
  sent_before_made: 'Nothing can be sent before it was made',
  expired: `This was kept for more than ${String(OFFLINE_EXPIRE_DAYS)} days`,
  /** A type id this site never had (types are turned off, never deleted). */
  unknown_type: 'That visitor type is not available here',
  screening_answer: 'Screening answers are never sent from a device with no signal',
  stopped_with_evidence: 'A stopped sign-in has nothing signed or given',
  /** A revision this site never had (revisions are never deleted). */
  foreign_agreement: 'That agreement is not this site’s',
  wording_mismatch: 'The signed wording does not match the agreement',
  signed_twice: 'Each agreement is signed once',
  document_twice: 'Each document is given once',
  /** Another visit's pass: never by chance (192 random bits). */
  pass_taken: 'That pass is already in use',
  /** An upload attached to something else, another site's, or of another kind. */
  upload_not_ours: 'That upload is attached elsewhere or is not this site’s',
} as const;
export type KeptRefusalReason = keyof typeof KEPT_REFUSALS;

/** A refusal decision 0090 allows. The only error the batch answers per sign-in. */
export class KeptRefusal extends HttpError {
  override name = 'KeptRefusal';
  readonly reason: KeptRefusalReason;
  constructor(reason: KeptRefusalReason) {
    super(
      reason === 'expired' ? 410 : 400,
      reason === 'expired' ? 'offline_expired' : 'invalid_request',
      KEPT_REFUSALS[reason],
    );
    this.reason = reason;
  }
}
export const refuseKept = (reason: KeptRefusalReason) => new KeptRefusal(reason);

/**
 * Any other error a kept sign-in meets: the server's (500), so the device
 * keeps it and sends it again, and the log says which check it was. Never a
 * name: an error's message is what the API would have answered.
 */
export const keptNotRefused = (e: HttpError) =>
  new Error(`A kept sign-in met a refusal decision 0090 does not allow: ${e.code}, ${e.message}`, {
    cause: e,
  });

export const NOT_KEPT = () =>
  new HttpError(403, 'forbidden', 'The demo keeps nothing with no signal.');

/**
 * A pass the phone made itself (decision 0094) that another visit already
 * has: never by chance (192 random bits), so a request that could not have
 * come from the phone's own code.
 */
export const passTaken = (e: unknown): never => {
  if (
    e instanceof Error &&
    'constraint' in e &&
    (e as { constraint?: string }).constraint === 'visits_pass_token_hash_key'
  )
    throw refuseKept('pass_taken');
  throw e;
};

/**
 * When the visitor finished, on the server's clock: the tablet's time, moved
 * by however far the tablet's clock was off when it sent. Used only to check
 * the age; the record keeps the tablet's own times as sent.
 */
export function recordedOnServerClock(
  request: Pick<OfflineSignInData, 'recordedAt' | 'sentAt'>,
  receivedAt: Date,
): Date {
  const skew = receivedAt.getTime() - Date.parse(request.sentAt);
  return new Date(Date.parse(request.recordedAt) + skew);
}

/**
 * When a visit began on the server's clock: signed_in_at, or for a kept one
 * (whose signed_in_at is when it was received) the device's time moved by
 * however far its clock was off, as recordedOnServerClock does.
 */
const visitBegan = sql<Date>`CASE WHEN offline_recorded_at IS NULL THEN signed_in_at
  ELSE offline_recorded_at + (signed_in_at - offline_sent_at) END`;

/**
 * A kept sign-in or sign-out (decisions 0090, 0094): never sent before it was
 * made, and refused once older than the device keeps one, by the server's
 * clock (410 offline_expired).
 */
export function checkKeptTimes(
  request: Pick<OfflineSignInData, 'recordedAt' | 'sentAt'>,
  receivedAt: Date,
): void {
  if (Date.parse(request.recordedAt) > Date.parse(request.sentAt) + AHEAD_MS)
    throw refuseKept('sent_before_made');
  const recorded = recordedOnServerClock(request, receivedAt);
  if (recorded.getTime() < receivedAt.getTime() - OFFLINE_EXPIRE_DAYS * 86_400_000)
    throw refuseKept('expired');
}

export async function signInOffline(
  tx: TenantTx,
  entry: EntryContext,
  request: OfflineSignInData,
  limits: { documentsMaxPerDay: number | null },
  receivedAt = new Date(),
  /** Files named by upload id, checked in the bucket before this transaction (decision 0058). */
  uploads: CheckedUploads = new Map(),
): Promise<OfflineSignInResponse> {
  const point = await tx
    .selectFrom('entry_points')
    .select('kind')
    .where('id', '=', entry.entryPointId)
    .executeTakeFirstOrThrow();
  // The demo keeps nothing (decision 0049).
  if (entry.demo) throw NOT_KEPT();
  // A visitor's own phone made its pass with the sign-in, to show it and sign
  // out with it before this arrived (decision 0094). A shared tablet is never
  // given one.
  if ((point.kind === 'qr') !== (request.passToken !== undefined))
    throw refuseKept('pass_mismatch');

  const already = await claimClientId(tx, entry, request.clientId);
  if (already) return already;

  checkKeptTimes(request, receivedAt);

  // A type the site has since turned off is still the one the visitor chose.
  const type = await tx
    .selectFrom('visitor_types')
    .where('id', '=', request.visitorTypeId)
    .select(['id', 'name', 'questions', 'documents'])
    .executeTakeFirst();
  if (!type) throw refuseKept('unknown_type');
  const questions = Questions.parse(type.questions);
  const screening = new Set(questions.filter(isScreeningQuestion).map((q) => q.key));
  // The tablet never sends one; a request that does was not made by it.
  if (Object.keys(request.answers).some((k) => screening.has(k)))
    throw refuseKept('screening_answer');

  const visitorName = `${request.person.firstName} ${request.person.lastName}`;
  const offline = {
    clientId: request.clientId,
    recordedAt: request.recordedAt,
    sentAt: request.sentAt,
  };

  if (request.screening === 'stopped') {
    if (request.signatures.length || request.documents.length)
      throw refuseKept('stopped_with_evidence');
    // As a refusal online (visits.ts), with no question and no answer. The
    // host is not emailed: "waiting at the gate" would be long untrue.
    const refusal = await tx
      .insertInto('audit_log')
      .values({
        org_id: entry.orgId,
        actor_type: 'visitor',
        action: 'visit.blocked',
        subject_type: 'visitor_type',
        subject_id: type.id,
        data: JSON.stringify({
          name: visitorName,
          email: request.person.email ?? null,
          screening: true,
          entryPointId: entry.entryPointId,
          ...offline,
        }),
      })
      .returning('occurred_at')
      .executeTakeFirstOrThrow();
    return {
      clientId: request.clientId,
      outcome: 'stopped',
      receivedAt: refusal.occurred_at.toISOString(),
    };
  }

  // The questions as they are now, which may have changed since the form
  // loaded: answers are recorded against them, never refused (keptAnswers).
  const records = keptAnswers(questions, withPassedScreening(questions, request.answers));

  // What the visitor signed is what the tablet showed: any revision of an
  // agreement of this site, against its exact words. A newer one since is not
  // a reason to refuse; the record names the revision that was signed.
  const signatures = [];
  for (const sig of request.signatures) {
    const revision = await tx
      .selectFrom('agreement_revisions')
      .select(['id', 'body'])
      .where('id', '=', sig.revisionId)
      .executeTakeFirst();
    if (!revision) throw refuseKept('foreign_agreement');
    const language = displayLanguage({ body: revision.body as LocalizedText }, request.language);
    if ((await contentHash(tx, revision.id, language)) !== sig.contentHash)
      throw refuseKept('wording_mismatch');
    signatures.push({ ...sig, language });
  }
  if (new Set(signatures.map((s) => s.revisionId)).size !== signatures.length)
    throw refuseKept('signed_twice');

  const required = type.documents as DocumentKind[];
  if (new Set(request.documents.map((d) => d.kind)).size !== request.documents.length)
    throw refuseKept('document_twice');
  // A file kept on the device that is not a photo or PDF of at most 8 MB is
  // left out, as a file the bucket refuses (keptFiles): the visit shows the
  // document as missing.
  let given = request.documents.filter((d) => {
    if (!('data' in d)) return true;
    const data = Buffer.from(d.data, 'base64');
    return data.length > 0 && data.length <= DOCUMENT_MAX_BYTES && !!detectDocumentType(data);
  });
  let refused: DocumentKind[] = [];
  // A file sent to the bucket was counted when it was issued; one kept on the
  // tablet is counted now.
  const inline = given.filter((d) => 'data' in d);
  if (limits.documentsMaxPerDay !== null && inline.length) {
    // At the day's limit the files are not stored, and staff see why (decision 0048).
    try {
      await enforceUploadCap(tx, entry.locationId, inline.length, limits.documentsMaxPerDay, true);
    } catch (e) {
      if (!(e instanceof HttpError) || e.statusCode !== 429) throw e;
      refused = inline.map((d) => d.kind);
      given = given.filter((d) => !('data' in d));
    }
  }
  // A document the type no longer asks for is still the visitor's and is
  // stored with the visit; the visit's required list is the type's now.
  const documents: DocumentCheck = await checkDocuments(
    tx,
    [...new Set([...required, ...given.map((d) => d.kind)])],
    given,
    await siteToday(tx, entry.locationId),
    uploads,
  );

  const personId = await findOrCreatePerson(tx, entry.orgId, request.person, false);
  // A sign-in replaces only the visits that began before it did. One kept
  // since 6:00 and received at 10:00 never closes a visit signed in online at
  // 9:00; it is the one replaced, and is stored already signed out.
  const recorded = recordedOnServerClock(request, receivedAt);
  await tx
    .updateTable('visits')
    .set({ signed_out_at: receivedAt, signed_out_method: 'replaced' })
    .where('person_id', '=', personId)
    .where('location_id', '=', entry.locationId)
    .where('signed_out_at', 'is', null)
    .where(visitBegan, '<', recorded)
    .execute();
  const newer = await tx
    .selectFrom('visits')
    .select('id')
    .where('person_id', '=', personId)
    .where('location_id', '=', entry.locationId)
    .where(visitBegan, '>=', recorded)
    .executeTakeFirst();

  // The site's safety video (decision 0089): played at the gate before the
  // signal dropped counts as online. Otherwise the visit is kept, marked not
  // watched because the tablet had no signal (Lowry, December 15); no watch
  // is recorded, so the next sign-in with signal asks for it as usual.
  let watch: WatchToRecord | null = null;
  let videoNotWatched: 'offline' | null = null;
  try {
    watch = await watchForSignIn(tx, entry.locationId, {
      watchedNow: request.safetyVideoWatched,
      inviteId: null,
      returningTokenId: null,
    });
  } catch (e) {
    if (!(e instanceof HttpError) || e.statusCode !== 409) throw e;
    videoNotWatched = 'offline';
  }

  // The host the visitor chose from the form, even if turned off since (no
  // host is emailed for a kept sign-in). One this site never had: the name.
  const host = request.hostId
    ? await tx
        .selectFrom('hosts')
        .select(['id', 'name'])
        .where('id', '=', request.hostId)
        .executeTakeFirst()
    : undefined;
  const visit = await tx
    .insertInto('visits')
    .values({
      org_id: entry.orgId,
      location_id: entry.locationId,
      entry_point_id: entry.entryPointId,
      person_id: personId,
      visitor_type_id: type.id,
      language: request.language,
      host_id: host?.id ?? null,
      host_name: host?.name ?? request.hostName ?? null,
      answers: JSON.stringify(records),
      questions_sha256: createHash('sha256').update(JSON.stringify(type.questions)).digest('hex'),
      // The phone's own pass (decision 0094); a kiosk is never given one.
      pass_token_hash: hashToken(request.passToken ?? newToken()),
      documents_required: required,
      uploads_refused: refused,
      client_id: request.clientId,
      offline_recorded_at: new Date(request.recordedAt),
      offline_sent_at: new Date(request.sentAt),
      video_not_watched: videoNotWatched,
      // The same now() as signed_in_at, so it is never before it.
      ...(newer ? { signed_out_at: sql<Date>`now()`, signed_out_method: 'replaced' as const } : {}),
    })
    .returning(['id', 'signed_in_at'])
    .executeTakeFirstOrThrow()
    .catch(passTaken);

  if (signatures.length)
    await tx
      .insertInto('signatures')
      .values(
        signatures.map((s) => ({
          org_id: entry.orgId,
          visit_id: visit.id,
          agreement_revision_id: s.revisionId,
          language: s.language,
          signed_name: s.signedName,
          method: s.drawing ? ('drawn' as const) : ('typed' as const),
          drawing_svg_path: s.drawing ?? null,
        })),
      )
      .execute();

  await tx
    .insertInto('audit_log')
    .values({
      org_id: entry.orgId,
      actor_type: 'visitor',
      actor_id: personId,
      action: 'visit.signed_in',
      subject_type: 'visit',
      subject_id: visit.id,
      data: JSON.stringify({
        entryPointId: entry.entryPointId,
        signed: signatures.map((s) => ({ revisionId: s.revisionId, language: s.language })),
        covered: [],
        ...(refused.length ? { uploadsRefused: refused } : {}),
        ...(videoNotWatched ? { videoNotWatched } : {}),
        ...offline,
      }),
    })
    .execute();
  if (watch) await recordVisitWatch(tx, entry.orgId, visit.id, watch);
  await recordDocuments(tx, { orgId: entry.orgId, personId, visitId: visit.id }, documents);
  return {
    clientId: request.clientId,
    outcome: 'signed_in',
    receivedAt: visit.signed_in_at.toISOString(),
  };
}

/**
 * One sign-in at a time per tablet id: a resend waits for the first to finish,
 * then finds it. Returns what the server already has for the id, if anything.
 * Online and kept sign-ins share it, so neither can store one the other has.
 */
export async function claimClientId(
  tx: TenantTx,
  entry: EntryContext,
  clientId: string,
): Promise<OfflineSignInResponse | null> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`client:${entry.orgId}:${clientId}`}, 0))`.execute(
    tx,
  );
  return earlier(tx, clientId);
}

/** The answer already given for this id, if the server has it. */
export const alreadyReceived = (tx: TenantTx, clientId: string) => earlier(tx, clientId);

async function earlier(tx: TenantTx, clientId: string): Promise<OfflineSignInResponse | null> {
  const visit = await tx
    .selectFrom('visits')
    .select('signed_in_at')
    .where('client_id', '=', clientId)
    .executeTakeFirst();
  if (visit)
    return { clientId, outcome: 'signed_in', receivedAt: visit.signed_in_at.toISOString() };
  const stopped = await tx
    .selectFrom('audit_log')
    .select('occurred_at')
    .where('action', '=', 'visit.blocked')
    .where(sql<boolean>`data ->> 'clientId' = ${clientId}`)
    .executeTakeFirst();
  return stopped
    ? { clientId, outcome: 'stopped', receivedAt: stopped.occurred_at.toISOString() }
    : null;
}
