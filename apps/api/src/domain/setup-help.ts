// "Want us to set this up?" (decision 0074): an owner or admin sends a photo or
// PDF of the sign-in form the site uses today. Owners and admins see it (the
// Entrisa helper is an admin). It is deleted, row and file, SETUP_FORM_DAYS
// after upload by app.end_setup_help() (jobs.ts). Entrisa hears about it by an
// email to HELPER_EMAIL through the outbox, carrying the site's name and a
// link, never the file, its name, or who sent it.
import { SETUP_FORM_DAYS, type SetupForm, type UploadContentType } from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { detectDocumentType } from './documents.ts';
import { cleanFilename } from './previous-records.ts';
import { HELPER_EMAIL } from './team.ts';

type Actor = { orgId: string; userId: string };

async function audit(tx: TenantTx, actor: Actor, action: string, id: string, data: object) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'setup_form',
      subject_id: id,
      data: JSON.stringify(data),
    })
    .execute();
}

export async function listSetupForms(tx: TenantTx): Promise<SetupForm[]> {
  const rows = await tx
    .selectFrom('setup_forms as f')
    .innerJoin('users as u', 'u.id', 'f.uploaded_by')
    .select([
      'f.id',
      'f.original_filename as filename',
      'f.content_type as contentType',
      'f.size_bytes as sizeBytes',
      'u.name as uploadedBy',
      'f.uploaded_at as uploadedAt',
    ])
    .orderBy('f.uploaded_at', 'desc')
    .orderBy('f.id')
    .execute();
  return rows.map((r) => {
    const at = new Date(r.uploadedAt);
    return {
      ...r,
      contentType: r.contentType as UploadContentType,
      uploadedAt: at.toISOString(),
      deletesAt: new Date(at.getTime() + SETUP_FORM_DAYS * 24 * 3_600_000).toISOString(),
    };
  });
}

export function checkFilename(name: string): string {
  const filename = cleanFilename(name);
  if (!filename) throw badRequest('Give the file a name');
  return filename;
}

/** A form sent inside the request (no bucket): its own bytes say what it is. */
export function inlineForm(data: Buffer): { contentType: UploadContentType; sha256: string } {
  if (data.length === 0) throw badRequest('The file is empty');
  const contentType = detectDocumentType(data);
  if (!contentType) throw badRequest('Send a photo or a PDF');
  return { contentType, sha256: createHash('sha256').update(data).digest('hex') };
}

/**
 * Records the form, its audit entry and the email to Entrisa, in the caller's
 * transaction: the email is sent once the form is on file, never before.
 */
export async function recordSetupForm(
  tx: TenantTx,
  ctx: { publicUrl: string },
  actor: Actor,
  form: {
    filename: string;
    contentType: UploadContentType;
    sizeBytes: number;
    sha256: string;
  } & ({ data: Buffer } | { storageKey: string }),
): Promise<string> {
  const { id } = await tx
    .insertInto('setup_forms')
    .values({
      org_id: actor.orgId,
      original_filename: form.filename,
      content_type: form.contentType,
      size_bytes: form.sizeBytes,
      sha256: form.sha256,
      data: 'data' in form ? form.data : null,
      storage_key: 'storageKey' in form ? form.storageKey : null,
      uploaded_by: actor.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // Not the file's name: it may carry a person's name, and the entry outlives the file.
  await audit(tx, actor, 'setup_form.uploaded', id, {
    contentType: form.contentType,
    sizeBytes: form.sizeBytes,
    sha256: form.sha256,
  });
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  await tx
    .insertInto('outbound_emails')
    .values({
      org_id: actor.orgId,
      to_address: HELPER_EMAIL,
      template: 'setup_help_request',
      language: 'en',
      data: JSON.stringify({
        organizationName: org.name,
        link: new URL('/app/setup#team', ctx.publicUrl).toString(),
      }),
    })
    .execute();
  return id;
}

/** A form's bytes or bucket key, for its download; recorded in the audit log. */
export async function setupFormFile(tx: TenantTx, actor: Actor, id: string) {
  const row = await tx
    .selectFrom('setup_forms')
    .select(['id', 'original_filename', 'content_type', 'sha256', 'data', 'storage_key'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw notFound('No such file');
  await audit(tx, actor, 'setup_form.downloaded', id, { sha256: row.sha256 });
  return row;
}

/** How many a site has sent today: a bound, since each one emails Entrisa. */
export async function formsToday(tx: TenantTx): Promise<number> {
  const { rows } = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM setup_forms
     WHERE uploaded_at > now() - interval '1 day'`.execute(tx);
  return rows[0]?.n ?? 0;
}
