// Draft a setup from the paper form (decision 0076). An owner or admin sends
// the form the site uses today; a reader drafts visitor types, questions and
// agreements from it; the owner previews each visitor type and approves it,
// one at a time, and only then is it copied into the site's own content.
// The form is a blank one, and is held only while it is read: the transaction
// that records the draft (or the failure) clears its bytes, text or bucket key
// and the uploads that carried it. The draft is deleted PAPER_FORM_HOURS after
// sending. app.delete_paper_form_drafts() (jobs.ts) is the backstop for both.
import {
  checkPaperFormReading,
  PAPER_FORM_HOURS,
  PAPER_FORMS_PER_DAY,
  PaperFormContent,
  Questions,
  type PaperFormDraft,
  type PaperFormFailure,
  type UploadContentType,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import {
  FILLED_IN,
  NOT_A_FORM,
  ReaderUnavailable,
  type PaperFormInput,
  type PaperFormReader,
} from '../paper-forms/reader.ts';
import type { Storage } from '../storage/index.ts';
import { retireUploadedObject } from '../storage/retire.ts';
import { keyFrom } from './content.ts';

type Actor = { orgId: string; userId: string };

/** A reading still unfinished after this long was cut short (a restart): shown as failed. */
export const READING_STALE_MS = 10 * 60_000;
/** How long a reader may take before the draft is marked failed. */
export const READING_BUDGET_MS = 5 * 60_000;

async function audit(tx: TenantTx, actor: Actor, action: string, id: string, data: object) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'paper_form',
      subject_id: id,
      data: JSON.stringify(data),
    })
    .execute();
}

const columns = [
  'id',
  'content_type',
  'created_at',
  'state',
  'failure',
  'content',
  'previewed',
  'approved',
] as const;

type Row = {
  id: string;
  content_type: string;
  created_at: Date | string;
  state: string;
  failure: string | null;
  content: unknown;
  previewed: string[];
  approved: unknown;
};

function view(row: Row, now = Date.now()): PaperFormDraft {
  const created = new Date(row.created_at);
  const stale = row.state === 'reading' && now - created.getTime() > READING_STALE_MS;
  return {
    id: row.id,
    source:
      row.content_type === 'text/plain'
        ? 'text'
        : row.content_type === 'application/pdf'
          ? 'pdf'
          : 'photo',
    createdAt: created.toISOString(),
    deletesAt: new Date(created.getTime() + PAPER_FORM_HOURS * 3_600_000).toISOString(),
    state: stale ? 'failed' : (row.state as PaperFormDraft['state']),
    failure: stale ? 'unavailable' : (row.failure as PaperFormFailure | null),
    content: row.content === null ? null : PaperFormContent.parse(row.content),
    previewed: row.previewed,
    approved: row.approved as Record<string, string>,
  };
}

export async function listDrafts(tx: TenantTx): Promise<PaperFormDraft[]> {
  const rows = await tx
    .selectFrom('paper_form_drafts')
    .select(columns)
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
  return rows.map((r) => view(r));
}

export async function getDraft(tx: TenantTx, id: string): Promise<PaperFormDraft> {
  const row = await tx
    .selectFrom('paper_form_drafts')
    .select(columns)
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw notFound('No such draft');
  return view(row);
}

/**
 * The day's count, from the audit log (drafts themselves go within a day):
 * each one is a paid reading, so a site has a handful a day at most.
 */
export async function checkDailyLimit(tx: TenantTx): Promise<void> {
  const { rows } = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM audit_log
     WHERE action = 'paper_form.sent' AND occurred_at > now() - interval '1 day'`.execute(tx);
  if ((rows[0]?.n ?? 0) >= PAPER_FORMS_PER_DAY)
    throw new HttpError(429, 'rate_limited', 'That is enough forms for today. Try again tomorrow.');
}

export type NewDraft =
  | { text: string }
  | { contentType: UploadContentType; sizeBytes: number; sha256: string; data: Buffer }
  | { contentType: UploadContentType; sizeBytes: number; sha256: string; storageKey: string };

/** The form, recorded in the caller's transaction and marked "reading". */
export async function insertDraft(tx: TenantTx, actor: Actor, form: NewDraft): Promise<string> {
  await checkDailyLimit(tx);
  const values =
    'text' in form
      ? {
          content_type: 'text/plain',
          size_bytes: Buffer.byteLength(form.text),
          sha256: createHash('sha256').update(form.text).digest('hex'),
          source_text: form.text,
        }
      : {
          content_type: form.contentType,
          size_bytes: form.sizeBytes,
          sha256: form.sha256,
          ...('data' in form ? { data: form.data } : { storage_key: form.storageKey }),
        };
  const { id } = await tx
    .insertInto('paper_form_drafts')
    .values({ org_id: actor.orgId, created_by: actor.userId, ...values })
    .returning('id')
    .executeTakeFirstOrThrow();
  // Never the form's text or name: the entry outlives the form by years.
  await audit(tx, actor, 'paper_form.sent', id, {
    contentType: values.content_type,
    sizeBytes: values.size_bytes,
    sha256: values.sha256,
  });
  return id;
}

/** The form as the reader takes it. Outside any transaction: the bucket may be read. */
async function loadInput(
  db: Database,
  storage: Storage,
  orgId: string,
  id: string,
): Promise<PaperFormInput | null> {
  const row = await withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('paper_form_drafts')
      .select(['content_type', 'size_bytes', 'source_text', 'data', 'storage_key'])
      .where('id', '=', id)
      .where('state', '=', 'reading')
      .executeTakeFirst(),
  );
  if (!row) return null;
  if (row.source_text !== null) return { kind: 'text', text: row.source_text };
  const data =
    row.data ??
    (row.storage_key ? await storage.readRange(row.storage_key, 0, row.size_bytes - 1) : null);
  if (!data) return null;
  if (row.content_type === 'application/pdf') return { kind: 'pdf', data };
  return {
    kind: 'photo',
    contentType: row.content_type as 'image/jpeg' | 'image/png' | 'image/webp',
    data,
  };
}

type Outcome = { content: PaperFormContent } | { failure: PaperFormFailure };

/**
 * Records the result and deletes the form, in one transaction: its bytes or
 * text cleared, its bucket object listed for deletion (the deletion job
 * removes it), and the uploads that carried it deleted. The table's checks
 * make a made or failed draft that still holds its form impossible.
 */
async function finish(db: Database, orgId: string, id: string, outcome: Outcome): Promise<void> {
  await withTenant(db, orgId, async (tx) => {
    const held = await tx
      .selectFrom('paper_form_drafts')
      .select('storage_key')
      .where('id', '=', id)
      .where('state', '=', 'reading')
      .forUpdate()
      .executeTakeFirst();
    if (!held) return;
    await tx
      .updateTable('paper_form_drafts')
      .set({
        ...('content' in outcome
          ? { state: 'ready', content: JSON.stringify(outcome.content) }
          : { state: 'failed', failure: outcome.failure }),
        read_at: new Date(),
        data: null,
        storage_key: null,
        source_text: null,
      })
      .where('id', '=', id)
      .execute();
    if (held.storage_key) await retireUploadedObject(tx, held.storage_key);
    await tx.deleteFrom('pending_uploads').where('paper_form_draft_id', '=', id).execute();
    await tx
      .insertInto('audit_log')
      .values({
        org_id: orgId,
        actor_type: 'system',
        action: 'paper_form.form_deleted',
        subject_type: 'paper_form',
        subject_id: id,
        data: JSON.stringify({ result: 'content' in outcome ? 'ready' : outcome.failure }),
      })
      .execute();
  });
}

export interface ReadingDeps {
  db: Database;
  storage: Storage;
  reader: PaperFormReader;
  log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
}

/**
 * Reads one draft's form and stores the checked result. Runs after the
 * request that sent the form has answered; the browser asks again until the
 * draft is no longer "reading". Logs ids and outcomes, never the form or the
 * draft (they may name people).
 */
export async function readDraft(deps: ReadingDeps, orgId: string, id: string): Promise<void> {
  let outcome: Outcome;
  try {
    const input = await loadInput(deps.db, deps.storage, orgId, id);
    if (!input) return;
    const output = await deps.reader.read(input, AbortSignal.timeout(READING_BUDGET_MS));
    if (
      typeof output === 'object' &&
      output !== null &&
      'notAForm' in output &&
      output.notAForm === NOT_A_FORM.notAForm
    ) {
      outcome = { failure: 'unreadable' };
    } else if (
      typeof output === 'object' &&
      output !== null &&
      'filledIn' in output &&
      output.filledIn === FILLED_IN.filledIn
    ) {
      // A visitor's details: nothing drafted, nothing kept (decision 0021).
      outcome = { failure: 'filled_in' };
    } else {
      const checked = checkPaperFormReading(output);
      if (checked.ok) outcome = { content: checked.content };
      else {
        // The issues name paths and rules only; the draft itself is not logged.
        deps.log.warn(
          { draftId: id, issues: checked.issues.length, provider: deps.reader.provider },
          'paper form: the draft failed the Pack check',
        );
        outcome = { failure: 'invalid' };
      }
    }
  } catch (err) {
    deps.log.warn(
      {
        draftId: id,
        provider: deps.reader.provider,
        err: err instanceof ReaderUnavailable ? err.message : (err as Error).name,
      },
      'paper form: no reading',
    );
    outcome = { failure: 'unavailable' };
  }
  try {
    await finish(deps.db, orgId, id, outcome);
    deps.log.info(
      {
        draftId: id,
        provider: deps.reader.provider,
        result: 'content' in outcome ? 'ready' : outcome.failure,
      },
      'paper form read',
    );
  } catch (err) {
    // The draft may have been discarded meanwhile; it reads as failed once stale.
    deps.log.warn({ draftId: id, err: (err as Error).name }, 'paper form: result not saved');
  }
}

/** Locks the draft for a change and checks it is ready. */
async function readyDraft(tx: TenantTx, id: string) {
  const row = await tx
    .selectFrom('paper_form_drafts')
    .select([...columns, 'added_agreements'])
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirst();
  if (!row) throw notFound('No such draft');
  if (row.state !== 'ready' || row.content === null) throw badRequest('This draft is not ready.');
  return { row, content: PaperFormContent.parse(row.content) };
}

function draftType(content: PaperFormContent, key: string) {
  const type = content.visitorTypes.find((t) => t.key === key);
  if (!type) throw notFound('No such visitor type in this draft');
  return type;
}

/** The owner has looked at this visitor type as a visitor would see it. */
export async function markPreviewed(
  tx: TenantTx,
  actor: Actor,
  id: string,
  key: string,
): Promise<PaperFormDraft> {
  const { row, content } = await readyDraft(tx, id);
  draftType(content, key);
  if (!row.previewed.includes(key)) {
    await tx
      .updateTable('paper_form_drafts')
      .set({ previewed: sql<string[]>`array_append(previewed, ${key})` })
      .where('id', '=', id)
      .execute();
    await audit(tx, actor, 'paper_form.previewed', id, { visitorType: key });
  }
  return getDraft(tx, id);
}

/**
 * Adds one previewed visitor type to the site: its agreements first (once per
 * draft, shared by the types that use them), each as revision 1, then the type
 * with its questions and documents. Each with its own audit entry, as if the
 * owner had typed it in. Approving the same type twice adds nothing more.
 */
export async function approveType(
  tx: TenantTx,
  actor: Actor,
  id: string,
  key: string,
): Promise<PaperFormDraft> {
  const { row, content } = await readyDraft(tx, id);
  const type = draftType(content, key);
  const approved = row.approved as Record<string, string>;
  if (approved[key]) return getDraft(tx, id);
  if (!row.previewed.includes(key))
    throw badRequest('Preview this visitor type before you add it.');

  const added = { ...(row.added_agreements as Record<string, string>) };
  const agreementKeys = new Set(
    (await tx.selectFrom('agreements').select('key').execute()).map((r) => r.key),
  );
  for (const draftKey of type.agreements) {
    if (added[draftKey]) continue;
    const a = content.agreements.find((x) => x.key === draftKey);
    // The Pack check guarantees every agreement a type names exists.
    if (!a) throw new Error(`draft ${id}: unknown agreement ${draftKey}`);
    const siteKey = keyFrom(a.title.en, agreementKeys);
    agreementKeys.add(siteKey);
    const agreement = await tx
      .insertInto('agreements')
      .values({
        org_id: actor.orgId,
        key: siteKey,
        require_signature: a.requireSignature,
        reuse: a.reuse,
        reuse_months: a.reuseMonths,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('agreement_revisions')
      .values({
        org_id: actor.orgId,
        agreement_id: agreement.id,
        revision: 1,
        title: JSON.stringify(a.title),
        body: JSON.stringify(a.body),
      })
      .execute();
    await tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action: 'agreement.created',
        subject_type: 'agreement',
        subject_id: agreement.id,
        data: JSON.stringify({ revision: 1, from: 'paper_form', draftId: id }),
      })
      .execute();
    added[draftKey] = agreement.id;
  }

  const typeKeys = new Set(
    (await tx.selectFrom('visitor_types').select('key').execute()).map((r) => r.key),
  );
  const last = await tx
    .selectFrom('visitor_types')
    .select(sql<number>`coalesce(max(sort_order), -1)`.as('n'))
    .executeTakeFirstOrThrow();
  // The site's own question rules, as for anything an owner types in.
  const questions = Questions.parse(type.questions.map(({ essential, ...q }) => q));
  const created = await tx
    .insertInto('visitor_types')
    .values({
      org_id: actor.orgId,
      key: keyFrom(type.name.en, typeKeys),
      name: JSON.stringify(type.name),
      questions: JSON.stringify(questions),
      documents: type.documents,
      sort_order: last.n + 1,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const links = type.agreements.map((draftKey, position) => ({
    org_id: actor.orgId,
    visitor_type_id: created.id,
    agreement_id: added[draftKey] ?? '',
    position,
  }));
  if (links.length) await tx.insertInto('visitor_type_agreements').values(links).execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'visitor_type.created',
      subject_type: 'visitor_type',
      subject_id: created.id,
      data: JSON.stringify({ name: type.name, from: 'paper_form', draftId: id }),
    })
    .execute();
  await tx
    .updateTable('paper_form_drafts')
    .set({
      approved: JSON.stringify({ ...approved, [key]: created.id }),
      added_agreements: JSON.stringify(added),
    })
    .where('id', '=', id)
    .execute();
  return getDraft(tx, id);
}

/** Deletes a draft now, its form with it (row and bucket object). */
export async function discardDraft(tx: TenantTx, actor: Actor, id: string): Promise<void> {
  const gone = await tx
    .deleteFrom('paper_form_drafts')
    .where('id', '=', id)
    .returning(['storage_key'])
    .executeTakeFirst();
  if (!gone) throw notFound('No such draft');
  // Listed in the same transaction; the deletion job removes the object.
  if (gone.storage_key) await retireUploadedObject(tx, gone.storage_key);
  await audit(tx, actor, 'paper_form.discarded', id, {});
}
