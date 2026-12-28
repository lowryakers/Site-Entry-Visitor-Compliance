// The visit loop, as seen from the visitor's phone. Ported from ReadyDoc's
// visitor module, generalized to visitor types, two languages and many customers.
//
// Two rules from ReadyDoc shape everything here:
//  1. A signature is against words, not a pointer. The phone is given the hash
//     of the exact wording it shows; it sends that hash back when signing, and
//     a mismatch (the agreement was re-issued meanwhile) refuses the sign-in
//     rather than recording a signature against words the visitor never saw.
//  2. How a visit ended is recorded as what happened, never inferred.
import { recordVisitWatch, siteSafetyVideo, watchForSignIn } from './safety-video.ts';
import {
  localize,
  PASS_LINK_HOURS_AFTER_SIGN_OUT,
  Questions,
  type AgreementReuse,
  type DocumentKind,
  type EntryAgreement,
  type EntryConfig,
  type Language,
  type LocalizedText,
  type OfflineSignOutRequest,
  type PreviewSignInData,
  type PreviewSignInResponse,
  type ReturningRequest,
  type ReturningResponse,
  type ScreeningData,
  type ScreeningResponse,
  shownQuestions,
  type Question,
  type SignInData,
  type SignInResponse,
  type VisitPass,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import type { EntryContext } from '../http/entry-auth.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import {
  checkDocuments,
  enforceUploadCap,
  uploadsToday,
  expiredDocumentsPolicy,
  recordDocuments,
  siteToday,
  type CheckedUploads,
  type DocumentCheck,
} from './documents.ts';
import { attachBooking, siteTakesBookings } from './scheduling.ts';
import { checkKeptTimes, claimClientId, passTaken } from './offline-sign-in.ts';
import { recordInviteArrival, takeInvite, type InviteTaken } from './invites.ts';
import { chosenHost, listHosts, queueHostAlert, type Arrival } from './hosts.ts';
import { getBranding } from './branding.ts';
import { readFieldLabels } from './content.ts';
import { logoPath, logoVersion } from './logo.ts';
import { hashToken, newToken } from './tokens.ts';
import {
  coverFor,
  coveredList,
  isReusable,
  tokenForVisit,
  vouchingToken,
  type Cover,
} from './reuse.ts';

// ── Reading what a visitor is offered ───────────────────────────────────────

export interface CurrentRevision {
  agreementId: string;
  key: string;
  requireSignature: boolean;
  reuse: AgreementReuse;
  reuseMonths: number | null;
  revisionId: string;
  title: LocalizedText;
  body: LocalizedText;
}

/** The latest revision of every live agreement linked to the given visitor types. */
export async function currentRevisions(tx: TenantTx, visitorTypeIds: string[]) {
  if (visitorTypeIds.length === 0) return [];
  return tx
    .selectFrom('visitor_type_agreements as vta')
    .innerJoin('agreements as a', 'a.id', 'vta.agreement_id')
    .innerJoin('agreement_revisions as r', 'r.agreement_id', 'a.id')
    .where('vta.visitor_type_id', 'in', visitorTypeIds)
    .where('a.retired_at', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('agreement_revisions as newer')
            .select('newer.id')
            .whereRef('newer.agreement_id', '=', 'r.agreement_id')
            .whereRef('newer.revision', '>', 'r.revision'),
        ),
      ),
    )
    .select([
      'vta.visitor_type_id as visitorTypeId',
      'a.id as agreementId',
      'a.key',
      'a.require_signature as requireSignature',
      'a.reuse',
      'a.reuse_months as reuseMonths',
      'r.id as revisionId',
      'r.title',
      'r.body',
    ])
    .orderBy('vta.position')
    .execute() as Promise<(CurrentRevision & { visitorTypeId: string })[]>;
}

export const contentHash = async (tx: TenantTx, revisionId: string, language: Language) => {
  const r = await sql<{ hash: string | null }>`
    SELECT app.revision_content_hash(title, body, ${language}) AS hash
    FROM agreement_revisions WHERE id = ${revisionId}`.execute(tx);
  return r.rows[0]?.hash ?? null;
};

/** The language an agreement is actually shown in: the visitor's, if it has that wording. */
export const displayLanguage = (rev: { body: LocalizedText }, wanted: Language): Language =>
  wanted === 'es' && rev.body.es !== undefined ? 'es' : 'en';

export async function toEntryAgreement(
  tx: TenantTx,
  rev: CurrentRevision,
): Promise<EntryAgreement> {
  const languages: Language[] = rev.body.es !== undefined ? ['en', 'es'] : ['en'];
  const contentHashes: Partial<Record<Language, string>> = {};
  for (const language of languages) {
    const hash = await contentHash(tx, rev.revisionId, language);
    if (hash) contentHashes[language] = hash;
  }
  return {
    revisionId: rev.revisionId,
    key: rev.key,
    requireSignature: rev.requireSignature,
    title: rev.title,
    body: rev.body,
    contentHash: contentHashes,
    reusable: isReusable(rev),
  };
}

/**
 * @param logoBase where the phone fetches the logo: the QR link's own logo
 * route, or the staff one for a preview (decision 0057).
 */
export async function loadEntryConfig(
  tx: TenantTx,
  entry: EntryContext,
  logoBase: string,
  schedulingEnabled = false,
  uploads: 'inline' | 'direct' = 'inline',
  /** A certificate is read as it is chosen (decision 0109): AI reading is on. */
  aiReading = false,
): Promise<EntryConfig> {
  const site = await tx
    .selectFrom('locations as l')
    .innerJoin('organizations as o', 'o.id', 'l.org_id')
    .innerJoin('entry_points as e', 'e.location_id', 'l.id')
    .where('l.id', '=', entry.locationId)
    .where('e.id', '=', entry.entryPointId)
    .select(['o.name as organizationName', 'l.name as locationName', 'l.timezone', 'e.kind'])
    .executeTakeFirstOrThrow();
  const types = await tx
    .selectFrom('visitor_types')
    .where('active', '=', true)
    .select(['id', 'key', 'name', 'questions', 'documents'])
    .orderBy('sort_order')
    .orderBy('key')
    .execute();
  const revisions = await currentRevisions(
    tx,
    types.map((t) => t.id),
  );
  const visitorTypes = [];
  for (const t of types) {
    const agreements = [];
    for (const rev of revisions.filter((r) => r.visitorTypeId === t.id)) {
      agreements.push(await toEntryAgreement(tx, rev));
    }
    visitorTypes.push({
      id: t.id,
      key: t.key,
      name: t.name as LocalizedText,
      questions: Questions.parse(t.questions),
      agreements,
      documents: t.documents as DocumentKind[],
    });
  }
  const version = await logoVersion(tx);
  const { brandColor, welcome, showEntrisaLink, fallback, fallbackPhone } = await getBranding(tx);
  return {
    site: {
      organizationName: site.organizationName,
      locationName: site.locationName,
      logoUrl: version ? logoPath(logoBase, version) : null,
      brandColor,
      welcome,
      kiosk: site.kind === 'kiosk',
      expiredDocuments: await expiredDocumentsPolicy(tx),
      hosts: (await listHosts(tx)).map((h) => ({ id: h.id, name: h.name })),
      bookings: schedulingEnabled && (await siteTakesBookings(tx, entry.locationId)),
      demo: entry.demo,
      uploads,
      entrisaLink: showEntrisaLink && site.kind !== 'kiosk',
      fieldLabels: await readFieldLabels(tx),
      fallback: { sentence: fallback, phone: fallbackPhone },
      // The demo never has one: the API refuses a video there (decision 0089).
      safetyVideo: entry.demo ? null : await siteSafetyVideo(tx, entry.locationId),
      timezone: site.timezone,
      // Never at the demo site: it takes no files (decision 0049).
      aiReading: aiReading && !entry.demo,
    },
    visitorTypes,
  };
}

// ── A returning visitor (decision 0035) ─────────────────────────────────────

/**
 * What a returning phone need not ask, before it shows the agreements. Empty
 * for a kiosk, an unknown token, someone else's email, or nothing valid, with
 * no hint which. Sign-in works it out again itself; this only saves taps.
 */
export async function returningCover(
  tx: TenantTx,
  entry: EntryContext,
  request: ReturningRequest,
): Promise<ReturningResponse> {
  const presented = await vouchingToken(tx, entry, request.token, request.email || undefined);
  if (!presented) return { covered: [] };
  const type = await tx
    .selectFrom('visitor_types')
    .select('id')
    .where('id', '=', request.visitorTypeId)
    .where('active', '=', true)
    .executeTakeFirst();
  if (!type) return { covered: [] };
  const covers = await coverFor(tx, entry, presented.id, await currentRevisions(tx, [type.id]));
  return { covered: coveredList(covers) };
}

// ── Signing in ──────────────────────────────────────────────────────────────

/** What a host should know about the documents of the person arriving for them. */
function documentNotes(check: DocumentCheck): LocalizedText[] {
  const given = new Set(check.given.map((g) => g.kind));
  const waiting = new Set(check.given.filter((g) => 'waiting' in g).map((g) => g.kind));
  return check.lacking.map((kind) =>
    waiting.has(kind)
      ? {
          en: 'Their certificate of insurance is still uploading.',
          es: 'Su certificado de seguro todavía se está subiendo.',
        }
      : given.has(kind)
        ? {
            en: 'Their certificate of insurance has expired.',
            es: 'Su certificado de seguro está vencido.',
          }
        : {
            en: 'They did not give a certificate of insurance.',
            es: 'No entregó un certificado de seguro.',
          },
  );
}

const DOCUMENT_BLOCKED: LocalizedText = {
  en: 'This site needs a current certificate of insurance before you enter. Please contact site staff.',
  es: 'Este sitio necesita un certificado de seguro vigente antes de que entre. Comuníquese con el personal del sitio.',
};

interface AnswerRecord {
  key: string;
  label: LocalizedText;
  answer: string | null;
  /** For a choice, the option's wording as the visitor saw it. */
  answerLabel?: LocalizedText;
  /** For a screening question, the result in place of the answer. */
  screening?: 'passed';
}

/**
 * The answers of a sign-in kept with no signal (decisions 0090, 0094),
 * recorded against the questions as they are now, never refused: the site may
 * have changed them after the device loaded the form, and the person is
 * already inside. An answer to a question since removed, or no longer asked
 * given the other answers, is left out; a required question added since is
 * recorded unanswered; an answer that no longer fits its question (a choice
 * since removed, a shorter limit) is recorded as given.
 */
export function keptAnswers(
  questions: Question[],
  answers: Record<string, string>,
): AnswerRecord[] {
  const known = new Set(questions.map((q) => q.key));
  const current = Object.fromEntries(Object.entries(answers).filter(([k]) => known.has(k)));
  return shownQuestions(questions, current).map((q): AnswerRecord => {
    const given = current[q.key]?.trim() ?? '';
    if (q.type === 'yes_no' && q.allowedAnswer !== undefined)
      return { key: q.key, label: q.label, answer: null, screening: 'passed' };
    if (given === '') return { key: q.key, label: q.label, answer: null };
    const option = q.type === 'choice' ? q.options.find((o) => o.value === given) : undefined;
    return {
      key: q.key,
      label: q.label,
      answer: given,
      ...(option ? { answerLabel: option.label } : {}),
    };
  });
}

/** Checks every answer against its question. Returns the snapshot to store, or the screening question that stopped entry. */
export function checkAnswers(
  questions: Question[],
  answers: Record<string, string>,
): { records: AnswerRecord[]; blockedBy: Question | null } {
  const known = new Set(questions.map((q) => q.key));
  const unknown = Object.keys(answers).find((k) => !known.has(k));
  if (unknown) throw badRequest(`There is no question "${unknown}"`);

  // Only the questions actually asked, given the answers (shared with the
  // phone). An answer to a question that was not asked is refused, so the
  // record never holds one.
  const asked = shownQuestions(questions, answers);
  const askedKeys = new Set(asked.map((q) => q.key));
  const notAsked = Object.keys(answers).find((k) => !askedKeys.has(k) && answers[k]?.trim());
  if (notAsked) throw badRequest(`The question "${notAsked}" was not asked`);

  const records: AnswerRecord[] = [];
  let blockedBy: Question | null = null;
  for (const q of asked) {
    const given = answers[q.key]?.trim() ?? '';
    if (given === '') {
      if (q.required) throw badRequest(`Please answer: ${q.label.en}`);
      records.push({ key: q.key, label: q.label, answer: null });
      continue;
    }
    switch (q.type) {
      case 'text':
        if (given.length > q.maxLength) throw badRequest(`Answer too long: ${q.label.en}`);
        break;
      case 'yes_no':
        if (given !== 'yes' && given !== 'no') throw badRequest(`Answer yes or no: ${q.label.en}`);
        if (q.allowedAnswer !== undefined) {
          if (given !== q.allowedAnswer) blockedBy ??= q;
          // A screening answer can be health information: only the result is
          // kept, and a visit exists only if it passed (decision 0021).
          records.push({ key: q.key, label: q.label, answer: null, screening: 'passed' });
          continue;
        }
        break;
      case 'choice': {
        const option = q.options.find((o) => o.value === given);
        if (!option) throw badRequest(`Choose one of the options: ${q.label.en}`);
        records.push({ key: q.key, label: q.label, answer: given, answerLabel: option.label });
        continue;
      }
    }
    records.push({ key: q.key, label: q.label, answer: given });
  }
  return { records, blockedBy };
}

/** An active visitor type of this site, or the sign-in is refused. */
async function offeredType(tx: TenantTx, visitorTypeId: string) {
  const type = await tx
    .selectFrom('visitor_types')
    .where('id', '=', visitorTypeId)
    .where('active', '=', true)
    .select(['id', 'name', 'questions', 'documents'])
    .executeTakeFirst();
  if (!type) throw badRequest('That visitor type is not available here');
  return type;
}

/** What a visitor stopped by a screening answer is told: the site's own words, if it has them. */
export function stopMessage(blockedBy: Question): LocalizedText {
  return blockedBy.type === 'yes_no' && blockedBy.blockedMessage
    ? blockedBy.blockedMessage
    : {
        en: 'Please contact site staff before entering.',
        es: 'Comuníquese con el personal del sitio antes de entrar.',
      };
}

/** Tells the chosen host, if any, that the visitor arrived or was stopped. */
const hostAlert =
  (
    tx: TenantTx,
    entry: EntryContext,
    host: Awaited<ReturnType<typeof chosenHost>> | null,
    type: { name: unknown },
    request: Pick<ScreeningData, 'person'>,
  ) =>
  (arrival: Arrival) =>
    host
      ? queueHostAlert(
          tx,
          entry,
          host,
          {
            name: `${request.person.firstName} ${request.person.lastName}`,
            company: request.person.company ?? null,
            visitorType: type.name as LocalizedText,
          },
          arrival,
        )
      : Promise.resolve();

/**
 * A sign-in stopped by a screening answer: recorded, because a refused entry is
 * part of the site's record too, and the host is told someone is waiting.
 * Only that it stopped (decision 0021, 0091): never which question or answer.
 */
async function recordScreeningStop(
  tx: TenantTx,
  entry: EntryContext,
  type: { id: string },
  request: Pick<ScreeningData, 'person'>,
  alertHost: (arrival: Arrival) => Promise<void>,
  /** A kiosk's id for the sign-in (decision 0090): one refusal per id. */
  clientId: { clientId?: string } = {},
) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: entry.orgId,
      actor_type: 'visitor',
      action: 'visit.blocked',
      subject_type: 'visitor_type',
      subject_id: type.id,
      data: JSON.stringify({
        name: `${request.person.firstName} ${request.person.lastName}`,
        email: request.person.email ?? null,
        entryPointId: entry.entryPointId,
        ...clientId,
      }),
    })
    .execute();
  await alertHost({ outcome: 'stopped' });
}

/**
 * The screening answers alone, when the visitor continues from the questions
 * (decision 0091): the same check as signIn, before any document, agreement or
 * signature. A stop is recorded and the host told exactly as at sign-in; a
 * pass writes nothing, and signIn checks the answers again.
 */
export async function checkScreening(
  tx: TenantTx,
  entry: EntryContext,
  request: ScreeningData,
): Promise<ScreeningResponse> {
  const type = await offeredType(tx, request.visitorTypeId);
  const host = request.hostId ? await chosenHost(tx, request.hostId) : null;
  const { blockedBy } = checkAnswers(Questions.parse(type.questions), request.answers);
  if (!blockedBy) return { outcome: 'passed' };
  await recordScreeningStop(tx, entry, type, request, hostAlert(tx, entry, host, type, request));
  return { outcome: 'blocked', message: stopMessage(blockedBy) };
}

/** The same check for a staff preview (decision 0057): nothing is written. */
export async function previewScreening(
  tx: TenantTx,
  request: Pick<ScreeningData, 'visitorTypeId' | 'answers'>,
): Promise<ScreeningResponse> {
  const type = await offeredType(tx, request.visitorTypeId);
  const { blockedBy } = checkAnswers(Questions.parse(type.questions), request.answers);
  return blockedBy
    ? { outcome: 'blocked', message: stopMessage(blockedBy) }
    : { outcome: 'passed' };
}

interface SignatureToRecord {
  revision: CurrentRevision;
  language: Language;
  signedName: string;
  drawing?: string;
}

/**
 * Every signature must be for a current revision of an agreement this type
 * requires, against the exact words the phone showed. Reads only.
 */
export async function checkSignatures(
  tx: TenantTx,
  typeId: string,
  request: Pick<SignInData, 'signatures' | 'language'>,
) {
  const revisions = await currentRevisions(tx, [typeId]);
  const byRevision = new Map(revisions.map((r) => [r.revisionId, r]));
  const toRecord: SignatureToRecord[] = [];
  for (const sig of request.signatures) {
    const revision = byRevision.get(sig.revisionId);
    if (!revision) {
      throw new HttpError(
        409,
        'agreement_changed',
        'An agreement was updated. Please review it again.',
      );
    }
    const language = displayLanguage(revision, request.language);
    if ((await contentHash(tx, revision.revisionId, language)) !== sig.contentHash) {
      throw new HttpError(
        409,
        'agreement_changed',
        'An agreement was updated. Please review it again.',
      );
    }
    toRecord.push({
      revision,
      language,
      signedName: sig.signedName,
      ...(sig.drawing ? { drawing: sig.drawing } : {}),
    });
  }
  const signedIds = new Set(toRecord.map((s) => s.revision.revisionId));
  if (signedIds.size !== toRecord.length) throw badRequest('Each agreement is signed once');
  return { revisions, toRecord, signedIds };
}

export async function findOrCreatePerson(
  tx: TenantTx,
  orgId: string,
  p: SignInData['person'],
  demo: boolean,
): Promise<string> {
  const details = {
    first_name: p.firstName,
    last_name: p.lastName,
    phone: p.phone ?? null,
    company: p.company ?? null,
  };
  // The demo (decision 0049): every check-in is someone new. Everyone there
  // starts as the same made-up visitor, so matching them would sign one
  // prospect's visit out the moment the next one signs in. No email is kept:
  // the demo never sends one.
  if (demo) {
    const created = await tx
      .insertInto('people')
      .values({ org_id: orgId, ...details })
      .returning('id')
      .executeTakeFirstOrThrow();
    return created.id;
  }
  if (p.email) {
    // Matched on email: the one thing a visitor types that is actually theirs.
    const r = await sql<{ id: string }>`
      INSERT INTO people (org_id, email, first_name, last_name, phone, company)
      VALUES (${orgId}, ${p.email}, ${details.first_name}, ${details.last_name}, ${details.phone}, ${details.company})
      ON CONFLICT (org_id, lower(email)) WHERE email IS NOT NULL DO UPDATE SET
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        phone = COALESCE(EXCLUDED.phone, people.phone),
        company = COALESCE(EXCLUDED.company, people.company),
        last_seen_at = now()
      RETURNING id`.execute(tx);
    const id = r.rows[0]?.id;
    if (!id) throw new Error('person upsert returned no row');
    return id;
  }
  // No email: match an earlier email-less record with the same name (and phone,
  // when one is given). Looser matching would merge different people.
  let query = tx
    .selectFrom('people')
    .select('id')
    .where('email', 'is', null)
    .where(
      sql<boolean>`lower(first_name) = lower(${p.firstName}) AND lower(last_name) = lower(${p.lastName})`,
    );
  if (p.phone) query = query.where('phone', '=', p.phone);
  const existing = await query.orderBy('last_seen_at', 'desc').executeTakeFirst();
  if (existing) {
    await tx
      .updateTable('people')
      .set({
        ...details,
        phone: details.phone ?? sql`phone`,
        company: details.company ?? sql`company`,
        last_seen_at: new Date(),
      })
      .where('id', '=', existing.id)
      .execute();
    return existing.id;
  }
  const created = await tx
    .insertInto('people')
    .values({ org_id: orgId, ...details })
    .returning('id')
    .executeTakeFirstOrThrow();
  return created.id;
}

/** What the public sign-in path refuses past (the Dec 11 audit). Null: no cap. */
export interface SignInLimits {
  documentsMaxPerDay: number | null;
  /** The server offers scheduling (SCHEDULING_ENABLED): a visit may attach to a booking. */
  schedulingEnabled?: boolean;
}

export async function signIn(
  tx: TenantTx,
  entry: EntryContext,
  request: SignInData,
  limits: SignInLimits = { documentsMaxPerDay: null },
  now = new Date(),
  /** Files named by upload id, checked in the bucket before this transaction (decision 0058). */
  uploads: CheckedUploads = new Map(),
): Promise<SignInResponse> {
  // A phone's own pass goes with its id: kept and sent later, it is the same sign-in (decision 0094).
  if (request.passToken && !request.clientId)
    throw badRequest('A pass is sent with its sign-in id');
  // A kiosk's id for this sign-in (decision 0090): stored once, whichever way it arrives.
  if (request.clientId && (await claimClientId(tx, entry, request.clientId)))
    throw new HttpError(409, 'already_received', 'This sign-in was already received.');
  const clientId = request.clientId ? { clientId: request.clientId } : {};
  const type = await offeredType(tx, request.visitorTypeId);
  const documentsRequired = type.documents as DocumentKind[];
  const host = request.hostId ? await chosenHost(tx, request.hostId) : null;
  const alertHost = hostAlert(tx, entry, host, type, request);

  const { records, blockedBy } = checkAnswers(Questions.parse(type.questions), request.answers);
  const visitorName = `${request.person.firstName} ${request.person.lastName}`;

  // Checked again here, whatever the phone did at the questions (decision 0091).
  if (blockedBy) {
    await recordScreeningStop(tx, entry, type, request, alertHost, clientId);
    return { outcome: 'blocked', message: stopMessage(blockedBy) };
  }

  const { revisions, toRecord, signedIds } = await checkSignatures(tx, type.id, request);
  // A returning visitor's earlier signatures, on this phone only (decision
  // 0035). Worked out here from the token; a phone never says what is covered.
  // The demo never vouches (decision 0049): no reuse forms at a made-up site.
  // An invite opened on this phone before arriving (decision 0088): what was
  // signed through it becomes this visit's own signature, for each agreement
  // not signed now. Checked here from the token; the phone never says what is
  // covered. The demo takes no invites.
  const invite: InviteTaken | null =
    request.inviteToken && !entry.demo
      ? await takeInvite(
          tx,
          entry,
          request.inviteToken,
          type.id,
          request.person.email,
          revisions.filter((r) => !signedIds.has(r.revisionId)).map((r) => r.revisionId),
        )
      : null;
  const fromInvite = new Set(invite?.signatures.map((s) => s.agreement_revision_id) ?? []);
  const presented = entry.demo
    ? null
    : await vouchingToken(tx, entry, request.returningToken, request.person.email);
  const covers = presented
    ? await coverFor(
        tx,
        entry,
        presented.id,
        revisions.filter((r) => !signedIds.has(r.revisionId) && !fromInvite.has(r.revisionId)),
      )
    : new Map<string, Cover>();
  const missing = revisions.find(
    (r) =>
      r.requireSignature &&
      !signedIds.has(r.revisionId) &&
      !fromInvite.has(r.revisionId) &&
      !covers.has(r.revisionId),
  );
  if (missing) {
    // Signed through the invite, but the wording has changed since: as with
    // changed wording anywhere, the phone shows it again.
    if (invite) {
      throw new HttpError(
        409,
        'agreement_changed',
        'An agreement was updated. Please review it again.',
      );
    }
    // The phone may have expected it to be covered (it had expired, or the
    // rule changed): the same answer as changed wording, so it asks again.
    if (isReusable(missing)) {
      throw new HttpError(
        409,
        'agreement_changed',
        'An agreement was updated. Please review it again.',
      );
    }
    throw badRequest(`Please sign: ${localize(missing.title, request.language)}`);
  }

  // The site's safety video (decision 0089): played to the end at the gate
  // just now, or watched through the invite, or on an earlier visit signed in
  // with this phone. Only the current version counts. The demo never has one.
  const watch = entry.demo
    ? null
    : await watchForSignIn(tx, entry.locationId, {
        watchedNow: request.safetyVideoWatched,
        inviteId: invite?.inviteId ?? null,
        ticket: request.safetyVideoTicket,
        returningTokenId: presented?.id ?? null,
      });

  // Documents: an expired or missing one is flagged for staff, or stops entry
  // if the site has chosen that (decision 0016).
  const documents = await checkDocuments(
    tx,
    documentsRequired,
    request.documents,
    await siteToday(tx, entry.locationId),
    uploads,
  );
  const policy = await expiredDocumentsPolicy(tx);
  // Before anything is stored. A document offered again by its token is not a new upload.
  // At a site that blocks missing documents the visitor cannot go on without it.
  if (limits.documentsMaxPerDay !== null)
    await enforceUploadCap(
      tx,
      entry.locationId,
      documents.given.filter((g) => 'upload' in g).length,
      limits.documentsMaxPerDay,
      policy !== 'block',
    );
  // A document the site would not take today (its daily limit) and the visitor
  // went on without (decision 0048): honoured only where the site does not block
  // missing documents, and only if the limit really is reached now. It is then
  // flagged for staff. At a blocking site it blocks, as any missing document.
  const claimed = new Set(request.uploadsRefused ?? []);
  const refused =
    policy !== 'block' &&
    claimed.size > 0 &&
    limits.documentsMaxPerDay !== null &&
    (await uploadsToday(tx, entry.locationId)) >= limits.documentsMaxPerDay
      ? documents.lacking.filter((k) => claimed.has(k))
      : [];
  const stopping = documents.lacking.filter((k) => !refused.includes(k));
  if (stopping.length && policy === 'block') {
    await tx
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
          documents: stopping,
          entryPointId: entry.entryPointId,
          ...clientId,
        }),
      })
      .execute();
    await alertHost({ outcome: 'stopped' });
    return { outcome: 'blocked', message: DOCUMENT_BLOCKED };
  }

  const personId = await findOrCreatePerson(tx, entry.orgId, request.person, entry.demo);

  // Signing in again without signing out closes the earlier visit, and says so.
  await tx
    .updateTable('visits')
    .set({ signed_out_at: new Date(), signed_out_method: 'replaced' })
    .where('person_id', '=', personId)
    .where('location_id', '=', entry.locationId)
    .where('signed_out_at', 'is', null)
    .execute();

  // Which phone this visit was signed in on: the token it showed, or a new one.
  const returning = await tokenForVisit(tx, entry, personId, presented, request.person.email);

  // A phone's own pass, made with its id (decision 0094), else a new one.
  const passToken = request.passToken ?? newToken();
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
      pass_token_hash: hashToken(passToken),
      documents_required: documentsRequired,
      returning_token_id: returning?.id ?? null,
      uploads_refused: refused,
      client_id: request.clientId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow()
    .catch(passTaken);

  if (toRecord.length) {
    await tx
      .insertInto('signatures')
      .values(
        toRecord.map((s) => ({
          org_id: entry.orgId,
          visit_id: visit.id,
          agreement_revision_id: s.revision.revisionId,
          language: s.language,
          signed_name: s.signedName,
          method: s.drawing ? ('drawn' as const) : ('typed' as const),
          drawing_svg_path: s.drawing ?? null,
        })),
      )
      .execute();
  }
  if (invite) await recordInviteArrival(tx, entry, visit.id, invite);
  if (watch) await recordVisitWatch(tx, entry.orgId, visit.id, watch);
  if (covers.size) {
    await tx
      .insertInto('signature_reuses')
      .values(
        [...covers.values()].map((c) => ({
          org_id: entry.orgId,
          visit_id: visit.id,
          signature_id: c.signatureId,
          agreement_revision_id: c.revisionId,
          reuse_rule: c.rule,
          reuse_months: c.months,
        })),
      )
      .execute();
  }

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
        signed: toRecord.map((s) => ({ revisionId: s.revision.revisionId, language: s.language })),
        covered: [...covers.values()].map((c) => ({
          revisionId: c.revisionId,
          signatureId: c.signatureId,
          signedAt: c.signedAt.toISOString(),
        })),
        // The safety video watch it was signed in with (decision 0089).
        ...(watch
          ? {
              safetyVideo: {
                version: watch.version,
                place: watch.place,
                watchedAt: watch.watchedAt.toISOString(),
                earlierVisit: watch.earlierVisit,
              },
            }
          : {}),
        // Kinds the site would not store today (decision 0048).
        ...(refused.length ? { uploadsRefused: refused } : {}),
        // Signed on the invite page before arriving (decision 0088).
        ...(invite
          ? {
              inviteId: invite.inviteId,
              signedBeforeArrival: invite.signatures.map((s) => ({
                revisionId: s.agreement_revision_id,
                signedAt: s.signed_at.toISOString(),
              })),
            }
          : {}),
      }),
    })
    .execute();

  await alertHost({ outcome: 'arrived', notes: documentNotes(documents), visitId: visit.id });

  const issued = await recordDocuments(
    tx,
    { orgId: entry.orgId, personId, visitId: visit.id },
    documents,
  );

  // A booking becomes this visit (decision 0047): after every rule above has
  // run unchanged, in the same transaction. No match never fails a sign-in.
  const booking = limits.schedulingEnabled
    ? await attachBooking(tx, entry, visit.id, request.booking, request.person.company, now)
    : null;

  return {
    outcome: 'signed_in',
    passToken,
    pass: await readPass(tx, entry, hashToken(passToken)),
    documents: issued,
    uploads: documents.given.flatMap((g) =>
      'uploadId' in g
        ? [
            {
              kind: g.kind,
              uploadId: g.uploadId,
              status: 'waiting' in g ? ('waiting' as const) : ('received' as const),
            },
          ]
        : [],
    ),
    covered: coveredList(covers),
    ...(returning?.issued ? { returningToken: returning.issued } : {}),
    booking,
  };
}

// ── A staff preview (decision 0057) ─────────────────────────────────────────

/**
 * Signing in, as a preview for the site's own owner or admin: the same checks
 * as signIn, in the same order and by the same code, and then the pass the
 * visitor would get, marked a preview by the screen. Nothing is written: no
 * person, visit, signature, document, host email or audit entry. The route
 * also runs it in a read-only transaction, so a write here fails rather than
 * lands. Documents are not taken at all (the request has no field for them),
 * so the site's documents rule is not applied.
 */
export async function previewSignIn(
  tx: TenantTx,
  entry: EntryContext,
  request: PreviewSignInData,
  now = new Date(),
): Promise<PreviewSignInResponse> {
  const type = await offeredType(tx, request.visitorTypeId);
  const host = request.hostId ? await chosenHost(tx, request.hostId) : null;
  const { blockedBy } = checkAnswers(Questions.parse(type.questions), request.answers);
  if (blockedBy) return { outcome: 'blocked', message: stopMessage(blockedBy) };
  // No returning phone in a preview: every required agreement is signed here.
  const { revisions, signedIds } = await checkSignatures(tx, type.id, request);
  const missing = revisions.find((r) => r.requireSignature && !signedIds.has(r.revisionId));
  if (missing) throw badRequest(`Please sign: ${localize(missing.title, request.language)}`);
  const site = await tx
    .selectFrom('locations as l')
    .innerJoin('organizations as o', 'o.id', 'l.org_id')
    .where('l.id', '=', entry.locationId)
    .select(['o.name as organizationName', 'l.name as locationName'])
    .executeTakeFirstOrThrow();
  return {
    outcome: 'preview',
    pass: {
      visitorName: `${request.person.firstName} ${request.person.lastName}`,
      company: request.person.company ?? null,
      visitorTypeName: type.name as LocalizedText,
      organizationName: site.organizationName,
      locationName: site.locationName,
      hostName: host?.name ?? request.hostName ?? null,
      signedInAt: now.toISOString(),
      signedOutAt: null,
      // The same small link the real pass shows (decision 0055), so the
      // preview is what a visitor would see.
      entrisaLink: await entrisaLinkAt(tx, entry),
    },
  };
}

// ── The phone pass ──────────────────────────────────────────────────────────

/**
 * "Visitor sign-in by Entrisa" under the screens (decision 0055): unless the
 * site turned it off, and never on a shared kiosk tablet, which must not steer
 * the next visitor away.
 */
async function entrisaLinkAt(tx: TenantTx, entry: EntryContext): Promise<boolean> {
  const point = await tx
    .selectFrom('entry_points')
    .where('id', '=', entry.entryPointId)
    .select('kind')
    .executeTakeFirstOrThrow();
  return point.kind !== 'kiosk' && (await getBranding(tx)).showEntrisaLink;
}

/** A pass link past its end, or one that never existed: one answer for both (decision 0130). */
export const passEnded = () =>
  new HttpError(410, 'pass_ended', 'This pass has expired. Sign in again at the site.');

/**
 * The oldest sign-out whose pass link still works at `now`: 24 hours after
 * sign-out, by any method (decision 0130); after that the link answers exactly
 * as a pass that never existed. A visit's pass is
 * live while `signed_out_at IS NULL OR signed_out_at > passCutoff(now)`.
 */
export const passCutoff = (now: Date) =>
  new Date(now.getTime() - PASS_LINK_HOURS_AFTER_SIGN_OUT * 3_600_000);

/**
 * The visit of a live pass link, or none: an unknown token and an ended one
 * take the same query and come back the same (decision 0130).
 */
export const livePass = (tx: TenantTx, passTokenHash: string, now: Date) =>
  tx
    .selectFrom('visits as v')
    .where('v.pass_token_hash', '=', passTokenHash)
    .where((eb) =>
      eb.or([eb('v.signed_out_at', 'is', null), eb('v.signed_out_at', '>', passCutoff(now))]),
    );

async function readPass(
  tx: TenantTx,
  entry: EntryContext,
  passTokenHash: string,
  now = new Date(),
): Promise<VisitPass> {
  const row = await livePass(tx, passTokenHash, now)
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .innerJoin('organizations as o', 'o.id', 'v.org_id')
    .select([
      'p.first_name',
      'p.last_name',
      'p.company',
      't.name as type_name',
      'o.name as org_name',
      'l.name as location_name',
      'v.host_name',
      'v.signed_in_at',
      'v.signed_out_at',
    ])
    .executeTakeFirst();
  if (!row) throw passEnded();
  return {
    visitorName: `${row.first_name} ${row.last_name}`,
    company: row.company,
    visitorTypeName: row.type_name as LocalizedText,
    organizationName: row.org_name,
    locationName: row.location_name,
    hostName: row.host_name,
    signedInAt: row.signed_in_at.toISOString(),
    signedOutAt: row.signed_out_at?.toISOString() ?? null,
    entrisaLink: await entrisaLinkAt(tx, entry),
  };
}

export const getPass = (tx: TenantTx, entry: EntryContext, passToken: string, now = new Date()) =>
  readPass(tx, entry, hashToken(passToken), now);

/** The visitor signing themselves out from their pass. Signing out twice is harmless. */
export async function signOutSelf(
  tx: TenantTx,
  entry: EntryContext,
  passToken: string,
  now = new Date(),
): Promise<VisitPass> {
  const closed = await tx
    .updateTable('visits')
    .set({ signed_out_at: now, signed_out_method: 'self' })
    .where('pass_token_hash', '=', hashToken(passToken))
    .where('signed_out_at', 'is', null)
    .returning(['id', 'person_id'])
    .executeTakeFirst();
  if (closed) {
    await tx
      .insertInto('audit_log')
      .values({
        org_id: entry.orgId,
        actor_type: 'visitor',
        actor_id: closed.person_id,
        action: 'visit.signed_out',
        subject_type: 'visit',
        subject_id: closed.id,
        data: JSON.stringify({ method: 'self', entryPointId: entry.entryPointId }),
      })
      .execute();
  }
  return getPass(tx, entry, passToken, now);
}

/**
 * A sign-out the visitor's own phone kept with no signal (decision 0094),
 * arriving later. The visit closes when the server receives it, as any
 * sign-out, so On site now and every list stay on one clock; the phone's
 * time is kept beside it. A visit already closed (by staff, at the end of the
 * day, or by this same sign-out sent before) is left as it is: sent again, it
 * changes nothing.
 */
export async function signOutOffline(
  tx: TenantTx,
  entry: EntryContext,
  passToken: string,
  kept: OfflineSignOutRequest,
  receivedAt = new Date(),
): Promise<VisitPass> {
  checkKeptTimes(kept, receivedAt);
  const closed = await tx
    .updateTable('visits')
    .set({
      signed_out_at: receivedAt,
      signed_out_method: 'self',
      offline_signed_out_at: new Date(kept.recordedAt),
    })
    .where('pass_token_hash', '=', hashToken(passToken))
    .where('signed_out_at', 'is', null)
    .returning(['id', 'person_id'])
    .executeTakeFirst();
  if (closed)
    await tx
      .insertInto('audit_log')
      .values({
        org_id: entry.orgId,
        actor_type: 'visitor',
        actor_id: closed.person_id,
        action: 'visit.signed_out',
        subject_type: 'visit',
        subject_id: closed.id,
        data: JSON.stringify({
          method: 'self',
          entryPointId: entry.entryPointId,
          offline: { recordedAt: kept.recordedAt, sentAt: kept.sentAt },
        }),
      })
      .execute();
  return getPass(tx, entry, passToken, receivedAt);
}
