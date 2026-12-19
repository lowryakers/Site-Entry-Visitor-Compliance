// Contractor certificate emails (decision 0099). When a certificate of
// insurance is within DOCUMENT_REMINDER_DAYS of expiring, the contractor is
// emailed too (the owners' list is decision 0016's, unchanged), with a link to
// upload the new one and a link to stop these emails from that location.
//
// One cross-tenant question (app.contractor_certificates_due) says which
// certificates are due; each email is then written inside its own site's
// tenant transaction, with the notice row that stops it being written twice.
//
// The upload link is single-purpose: it never signs anyone in, shows only the
// person's first name and the site's name, and takes no screening answers.
import {
  DOCUMENT_MAX_BYTES,
  type CertificateLinkPage,
  type CertificateLinkUpload,
  type ContractorEmailSettings,
  type DocumentKind,
  type Language,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { detectDocumentType, enforceUploadCap, siteToday } from './documents.ts';
import { requireLive } from './scheduling.ts';
import { hashToken, newToken } from './tokens.ts';

/** The upload link works until this many days after the old certificate's last day. */
export const CERTIFICATE_LINK_DAYS_AFTER_EXPIRY = 30;

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const base = (publicUrl: string) => publicUrl.replace(/\/+$/, '');
/** The page the email's upload link opens. */
export const uploadLinkUrl = (publicUrl: string, token: string) => `${base(publicUrl)}/c/${token}`;
/** The opt-out: a page with one button, and the List-Unsubscribe one-click target. */
export const stopLinkUrl = (publicUrl: string, token: string) =>
  `${base(publicUrl)}/certificates/stop/${token}`;

// ── The job ─────────────────────────────────────────────────────────────────

export interface Due {
  org_id: string;
  document_id: string;
}

/** Hourly from jobs.ts. Returns how many contractor emails it queued. */
export async function queueContractorCertificateEmails(
  db: Database,
  publicUrl: string,
  days: number,
  log: { error: (obj: object, msg: string) => void },
): Promise<number> {
  const due = (
    await sql<Due>`SELECT org_id, document_id FROM app.contractor_certificates_due(${days})`.execute(
      db,
    )
  ).rows;
  return queueDueContractorEmails(db, publicUrl, due, log);
}

/**
 * Writes what app.contractor_certificates_due() listed. Two instances may list
 * the same certificate before either writes it; the notice lets one through.
 */
export async function queueDueContractorEmails(
  db: Database,
  publicUrl: string,
  due: readonly Due[],
  log: { error: (obj: object, msg: string) => void },
): Promise<number> {
  const bySite = new Map<string, string[]>();
  for (const d of due) bySite.set(d.org_id, [...(bySite.get(d.org_id) ?? []), d.document_id]);
  let queued = 0;
  // One site at a time, each in its own transaction: one failing never stops the rest.
  for (const [orgId, documentIds] of bySite) {
    try {
      queued += await withTenant(db, orgId, (tx) =>
        queueForSite(tx, orgId, documentIds, publicUrl),
      );
    } catch (err) {
      log.error({ err, orgId }, 'contractor certificate emails: queueing failed for a site');
    }
  }
  return queued;
}

async function queueForSite(
  tx: TenantTx,
  orgId: string,
  documentIds: string[],
  publicUrl: string,
): Promise<number> {
  let queued = 0;
  for (const documentId of documentIds) {
    const row = await tx
      .selectFrom('documents as d')
      .innerJoin('people as p', 'p.id', 'd.person_id')
      .select([
        'd.id',
        'd.kind',
        'd.person_id',
        sql<string>`to_char(d.expires_on, 'YYYY-MM-DD')`.as('expires_on'),
        'p.first_name',
        'p.email',
      ])
      .where('d.id', '=', documentId)
      .executeTakeFirst();
    // No address, no contractor email. Nothing is recorded, so an address
    // given at a later sign-in still gets one while the certificate is due.
    if (!row?.email) continue;
    const visit = await tx
      .selectFrom('visits as v')
      .innerJoin('locations as l', 'l.id', 'v.location_id')
      .select(['v.location_id', 'v.language', 'l.name', 'l.timezone'])
      .where('v.person_id', '=', row.person_id)
      .orderBy('v.signed_in_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (!visit) continue;
    // Two instances may list the same certificate; the notice lets one through.
    const noted = await tx
      .insertInto('document_notices')
      .values({ org_id: orgId, document_id: row.id, notice: 'expiring_contractor' })
      .onConflict((oc) => oc.columns(['document_id', 'notice']).doNothing())
      .returning('document_id')
      .executeTakeFirst();
    if (!noted) continue;
    const token = newToken();
    const stopToken = newToken();
    const expiresAt = new Date(`${row.expires_on}T00:00:00Z`);
    expiresAt.setUTCDate(expiresAt.getUTCDate() + CERTIFICATE_LINK_DAYS_AFTER_EXPIRY + 1);
    const language: Language = visit.language === 'es' ? 'es' : 'en';
    await tx
      .insertInto('certificate_links')
      .values({
        org_id: orgId,
        person_id: row.person_id,
        document_id: row.id,
        location_id: visit.location_id,
        language,
        token_hash: hashToken(token),
        stop_token_hash: hashToken(stopToken),
        expires_at: expiresAt,
      })
      .execute();
    await tx
      .insertInto('outbound_emails')
      .values({
        org_id: orgId,
        to_address: row.email,
        template: 'certificate_expiring',
        language,
        // Cleared from the row once sent (app.finish_outbound_email).
        data: JSON.stringify({
          siteName: visit.name,
          firstName: row.first_name,
          kind: row.kind,
          expiresOn: row.expires_on,
          link: uploadLinkUrl(publicUrl, token),
          stopLink: stopLinkUrl(publicUrl, stopToken),
        }),
      })
      .execute();
    queued += 1;
  }
  return queued;
}

// ── The links ───────────────────────────────────────────────────────────────

export interface ResolvedLink {
  orgId: string;
  linkId: string;
}

/** The link a token belongs to, as the purpose asked for; else 404. */
export async function resolveCertificateLink(
  db: Database,
  token: string,
  purpose: 'upload' | 'stop',
): Promise<ResolvedLink | null> {
  if (!TOKEN.test(token)) return null;
  const { rows } = await sql<{ org_id: string; link_id: string; purpose: string }>`
    SELECT org_id, link_id, purpose FROM app.resolve_certificate_link(${hashToken(token)})`.execute(
    db,
  );
  const row = rows[0];
  if (!row || row.purpose !== purpose) return null;
  return { orgId: row.org_id, linkId: row.link_id };
}

/** The upload link's site, live or not (decision 0019's billing), or 404. */
export async function openUploadLink(
  db: Database,
  token: string,
  billingEnabled: boolean,
): Promise<ResolvedLink> {
  const found = await resolveCertificateLink(db, token, 'upload');
  if (!found) throw notFound();
  await requireLive(db, found.orgId, billingEnabled);
  return found;
}

const linkRow = (tx: TenantTx, linkId: string) =>
  tx
    .selectFrom('certificate_links as c')
    .innerJoin('documents as d', 'd.id', 'c.document_id')
    .innerJoin('people as p', 'p.id', 'c.person_id')
    .innerJoin('locations as l', 'l.id', 'c.location_id')
    .select([
      'c.id',
      'c.org_id',
      'c.person_id',
      'c.document_id',
      'c.location_id',
      'c.language',
      'c.used_at',
      sql<boolean>`c.expires_at <= now()`.as('expired'),
      'd.kind',
      sql<string>`to_char(d.expires_on, 'YYYY-MM-DD')`.as('old_expires_on'),
      'p.first_name',
      'l.name as site_name',
    ])
    .where('c.id', '=', linkId)
    .executeTakeFirstOrThrow();

const stateOf = (row: { used_at: Date | null; expired: boolean }) =>
  row.used_at ? ('used' as const) : row.expired ? ('expired' as const) : ('open' as const);

/** What the upload page shows: a first name, the site's name, the kind. Nothing more. */
export async function certificateLinkPage(
  tx: TenantTx,
  linkId: string,
): Promise<CertificateLinkPage> {
  const row = await linkRow(tx, linkId);
  return {
    firstName: row.first_name,
    siteName: row.site_name,
    kind: row.kind as DocumentKind,
    language: row.language as Language,
    state: stateOf(row),
    // The route says whether AI reading is on (decision 0109).
    aiReading: false,
  };
}

const LINK_ENDED = () =>
  new HttpError(410, 'link_invalid', 'This link has already been used or has expired.');

/**
 * Stores the new certificate: the same checks as at sign-in (8 MB, a photo or
 * a PDF by its own bytes), the site's daily cap, and an expiry date after the
 * old one's, so it is the person's latest of its kind. Once only.
 */
export async function uploadThroughLink(
  tx: TenantTx,
  linkId: string,
  input: CertificateLinkUpload,
  documentsMaxPerDay: number | null,
): Promise<{ expiresOn: string }> {
  // Locked first, so two uploads at once cannot both use it.
  await tx
    .selectFrom('certificate_links')
    .select('id')
    .where('id', '=', linkId)
    .forUpdate()
    .execute();
  const link = await linkRow(tx, linkId);
  if (stateOf(link) !== 'open') throw LINK_ENDED();
  const file = Buffer.from(input.data, 'base64');
  if (file.length === 0 || file.length > DOCUMENT_MAX_BYTES)
    throw badRequest('The document must be a file of 8 MB or less');
  const contentType = detectDocumentType(file);
  if (!contentType) throw badRequest('The document must be a photo or a PDF');
  if (input.expiresOn < (await siteToday(tx, link.location_id)))
    throw badRequest('That certificate has already expired');
  if (input.expiresOn <= link.old_expires_on)
    throw badRequest('The new certificate must expire after the one on file');
  if (documentsMaxPerDay != null)
    await enforceUploadCap(tx, link.location_id, 1, documentsMaxPerDay);
  const sha256 = createHash('sha256').update(file).digest('hex');
  const document = await tx
    .insertInto('documents')
    .values({
      org_id: link.org_id,
      person_id: link.person_id,
      kind: link.kind,
      expires_on: input.expiresOn,
      content_type: contentType,
      data: file,
      size_bytes: file.length,
      sha256,
      // Never given out: the phone's token for the old certificate leads here
      // (currentDocumentByToken in documents.ts), so this one needs none of its own.
      token_hash: hashToken(newToken()),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .updateTable('certificate_links')
    .set({ used_at: sql<Date>`now()`, new_document_id: document.id })
    .where('id', '=', linkId)
    .where('used_at', 'is', null)
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: link.org_id,
      actor_type: 'visitor',
      action: 'document.added_by_link',
      subject_type: 'document',
      subject_id: document.id,
      // Ids and a hash only: no name.
      data: JSON.stringify({
        documentId: document.id,
        replaces: link.document_id,
        personId: link.person_id,
        kind: link.kind,
        expiresOn: input.expiresOn,
        sha256,
      }),
    })
    .execute();
  return { expiresOn: input.expiresOn };
}

/** The opt-out page's words: the site's name and the language, nothing else. */
export async function stopLinkView(
  tx: TenantTx,
  linkId: string,
): Promise<{ siteName: string; language: Language }> {
  const row = await tx
    .selectFrom('certificate_links as c')
    .innerJoin('locations as l', 'l.id', 'c.location_id')
    .select(['l.name', 'c.language'])
    .where('c.id', '=', linkId)
    .executeTakeFirstOrThrow();
  return { siteName: row.name, language: row.language as Language };
}

/** No more certificate emails to this person from this location. Idempotent. */
export async function stopCertificateEmails(tx: TenantTx, linkId: string): Promise<void> {
  const link = await tx
    .selectFrom('certificate_links')
    .select(['org_id', 'person_id', 'location_id'])
    .where('id', '=', linkId)
    .executeTakeFirstOrThrow();
  const added = await tx
    .insertInto('certificate_email_opt_outs')
    .values(link)
    .onConflict((oc) => oc.columns(['org_id', 'person_id', 'location_id']).doNothing())
    .returning('person_id')
    .executeTakeFirst();
  if (added)
    await tx
      .insertInto('audit_log')
      .values({
        org_id: link.org_id,
        actor_type: 'visitor',
        action: 'contractor_emails.stopped',
        subject_type: 'location',
        subject_id: link.location_id,
        data: JSON.stringify({ personId: link.person_id }),
      })
      .execute();
}

// ── The setting ─────────────────────────────────────────────────────────────

/** Every location of the site, in the order they were added, with its switch. */
export async function contractorEmailsSettings(tx: TenantTx): Promise<ContractorEmailSettings> {
  const rows = await tx
    .selectFrom('locations')
    .select(['id', 'name', 'contractor_certificate_emails'])
    // A person with some of the locations sees and sets theirs (decision 0106).
    .where(sql<boolean>`app.in_location_scope(id)`)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return {
    locations: rows.map((r) => ({
      id: r.id,
      name: r.name,
      contractorCertificateEmails: r.contractor_certificate_emails,
    })),
  };
}

export async function saveContractorEmailsSetting(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  input: { locationId: string; contractorCertificateEmails: boolean },
): Promise<ContractorEmailSettings> {
  const before = await tx
    .selectFrom('locations')
    .select('contractor_certificate_emails')
    .where('id', '=', input.locationId)
    // Another location is "not found" to a person without it (decision 0106).
    .where(sql<boolean>`app.in_location_scope(id)`)
    .executeTakeFirst();
  if (!before) throw notFound('No such location');
  const on = input.contractorCertificateEmails;
  if (before.contractor_certificate_emails !== on) {
    await tx
      .updateTable('locations')
      .set({ contractor_certificate_emails: on })
      .where('id', '=', input.locationId)
      .execute();
    await tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action: 'contractor_emails.updated',
        subject_type: 'location',
        subject_id: input.locationId,
        data: JSON.stringify({ contractorCertificateEmails: on }),
      })
      .execute();
  }
  return contractorEmailsSettings(tx);
}
