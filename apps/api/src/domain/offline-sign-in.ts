// A sign-in a kiosk tablet (decision 0090) or a visitor's own phone (decision
// 0091) finished with no signal, arriving when the signal is back. The person is already inside: what the tablet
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
import { badRequest, HttpError } from '../http/http-error.ts';
import {
  checkDocuments,
  enforceUploadCap,
  recordDocuments,
  siteToday,
  type CheckedUploads,
  type DocumentCheck,
} from './documents.ts';
import { chosenHost } from './hosts.ts';
import { recordVisitWatch, watchForSignIn, type WatchToRecord } from './safety-video.ts';
import { hashToken, newToken } from './tokens.ts';
import { checkAnswers, contentHash, displayLanguage, findOrCreatePerson } from './visits.ts';

/** A tablet's clock may run this far ahead of the server's (as for a roll call, decision 0071). */
const AHEAD_MS = 2 * 60_000;

export const NOT_KEPT = () =>
  new HttpError(403, 'forbidden', 'The demo keeps nothing with no signal.');

/**
 * A pass the phone made itself (decision 0091) that another visit already
 * has: never by chance (192 random bits), so a request that could not have
 * come from the phone's own code.
 */
export const passTaken = (e: unknown): never => {
  if (
    e instanceof Error &&
    'constraint' in e &&
    (e as { constraint?: string }).constraint === 'visits_pass_token_hash_key'
  )
    throw badRequest('That pass is already in use');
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
 * A kept sign-in or sign-out (decisions 0090, 0091): never sent before it was
 * made, and refused once older than the device keeps one, by the server's
 * clock (410 offline_expired).
 */
export function checkKeptTimes(
  request: Pick<OfflineSignInData, 'recordedAt' | 'sentAt'>,
  receivedAt: Date,
): void {
  if (Date.parse(request.recordedAt) > Date.parse(request.sentAt) + AHEAD_MS)
    throw badRequest('Nothing can be sent before it was made');
  const recorded = recordedOnServerClock(request, receivedAt);
  if (recorded.getTime() < receivedAt.getTime() - OFFLINE_EXPIRE_DAYS * 86_400_000)
    throw new HttpError(
      410,
      'offline_expired',
      `This was kept for more than ${String(OFFLINE_EXPIRE_DAYS)} days`,
    );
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
  // out with it before this arrived (decision 0091). A shared tablet is never
  // given one.
  if ((point.kind === 'qr') !== (request.passToken !== undefined))
    throw badRequest(
      point.kind === 'qr'
        ? 'A sign-in kept on a phone carries its pass'
        : 'A kiosk tablet is never given a pass',
    );

  const already = await claimClientId(tx, entry, request.clientId);
  if (already) return already;

  checkKeptTimes(request, receivedAt);

  // A type the site has since turned off is still the one the visitor chose.
  const type = await tx
    .selectFrom('visitor_types')
    .where('id', '=', request.visitorTypeId)
    .select(['id', 'name', 'questions', 'documents'])
    .executeTakeFirst();
  if (!type) throw badRequest('That visitor type is not available here');
  const questions = Questions.parse(type.questions);
  const screening = new Set(questions.filter(isScreeningQuestion).map((q) => q.key));
  // The tablet never sends one; a request that does was not made by it.
  if (Object.keys(request.answers).some((k) => screening.has(k)))
    throw badRequest('Screening answers are never sent from a kiosk with no signal');

  const visitorName = `${request.person.firstName} ${request.person.lastName}`;
  const offline = {
    clientId: request.clientId,
    recordedAt: request.recordedAt,
    sentAt: request.sentAt,
  };

  if (request.screening === 'stopped') {
    if (request.signatures.length || request.documents.length)
      throw badRequest('A stopped sign-in has nothing signed or given');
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

  const { records } = checkAnswers(questions, withPassedScreening(questions, request.answers));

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
    if (!revision) throw badRequest('That agreement is not this site’s');
    const language = displayLanguage({ body: revision.body as LocalizedText }, request.language);
    if ((await contentHash(tx, revision.id, language)) !== sig.contentHash)
      throw badRequest('The signed wording does not match the agreement');
    signatures.push({ ...sig, language });
  }
  if (new Set(signatures.map((s) => s.revisionId)).size !== signatures.length)
    throw badRequest('Each agreement is signed once');

  const required = type.documents as DocumentKind[];
  let given = request.documents;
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
  const documents: DocumentCheck = await checkDocuments(
    tx,
    required,
    given,
    await siteToday(tx, entry.locationId),
    uploads,
  );

  const personId = await findOrCreatePerson(tx, entry.orgId, request.person, false);
  await tx
    .updateTable('visits')
    .set({ signed_out_at: receivedAt, signed_out_method: 'replaced' })
    .where('person_id', '=', personId)
    .where('location_id', '=', entry.locationId)
    .where('signed_out_at', 'is', null)
    .execute();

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

  const host = request.hostId ? await chosenHost(tx, request.hostId) : null;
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
      // The phone's own pass (decision 0091); a kiosk is never given one.
      pass_token_hash: hashToken(request.passToken ?? newToken()),
      documents_required: required,
      uploads_refused: refused,
      client_id: request.clientId,
      offline_recorded_at: new Date(request.recordedAt),
      offline_sent_at: new Date(request.sentAt),
      video_not_watched: videoNotWatched,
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
