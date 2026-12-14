// What a webhook says about a visit (decision 0074). An allowlist: the
// payload is built here, field by field, from named columns, and nothing
// else can reach it. Never screening answers (decision 0021), never a
// signature, a phone, an email or a document's file. The test in
// webhooks.test.ts fails on any key not listed in PAYLOAD_KEYS.
import type { WebhookEvent } from '@app/shared';
import { localize, type LocalizedValue } from '@app/shared/locale';
import type { TenantTx } from '../db/tenant.ts';
import { visitDocuments } from '../domain/documents.ts';

export type CertificateStatus = 'not_required' | 'current' | 'expired' | 'missing' | 'waiting';

export interface WebhookPayload {
  event: WebhookEvent;
  visit_id: string;
  /** The site (location) the visit is at. */
  site: string;
  /** When the visitor signed in, or out. ISO 8601, UTC. */
  time: string;
  visitor_name: string;
  company: string | null;
  visitor_type: string;
  host: string | null;
  certificate_status: CertificateStatus;
  /**
   * On sign-outs: how the visit ended. 'auto' means the visit timed out:
   * the time is when the record closed, not when the person left.
   */
  sign_out_method?: 'self' | 'host' | 'replaced' | 'auto';
}

/** Every key a payload may carry. A key not here never leaves. */
export const PAYLOAD_KEYS = [
  'event',
  'visit_id',
  'site',
  'time',
  'visitor_name',
  'company',
  'visitor_type',
  'host',
  'certificate_status',
  'sign_out_method',
] as const satisfies readonly (keyof WebhookPayload)[];

const SIGN_OUT_METHODS = ['self', 'host', 'replaced', 'auto'] as const;

/** The payload for one event on one visit, read as its site. Null if the visit is gone. */
export async function buildPayload(
  tx: TenantTx,
  event: WebhookEvent,
  visitId: string,
): Promise<WebhookPayload | null> {
  const v = await tx
    .selectFrom('visits as v')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .where('v.id', '=', visitId)
    .select([
      'v.id',
      'v.signed_in_at',
      'v.signed_out_at',
      'v.signed_out_method',
      'v.host_name',
      'v.documents_required',
      'v.uploads_refused',
      'l.name as site',
      'p.first_name',
      'p.last_name',
      'p.company',
      't.name as type_name',
    ])
    .executeTakeFirst();
  if (!v) return null;
  const documents =
    (
      await visitDocuments(tx, [
        { id: v.id, documentsRequired: v.documents_required, uploadsRefused: v.uploads_refused },
      ])
    ).get(v.id) ?? [];
  const signedOut = event === 'visit.signed_out';
  const time = signedOut ? (v.signed_out_at ?? v.signed_in_at) : v.signed_in_at;
  const method = SIGN_OUT_METHODS.find((m) => m === v.signed_out_method);
  const payload: WebhookPayload = {
    event,
    visit_id: v.id,
    site: v.site,
    time: time.toISOString(),
    visitor_name: `${v.first_name} ${v.last_name}`.trim(),
    company: v.company,
    visitor_type: localize(v.type_name as unknown as LocalizedValue, 'en'),
    host: v.host_name,
    certificate_status: certificateStatus(documents),
  };
  if (signedOut && method) payload.sign_out_method = method;
  return payload;
}

/** One word for all the documents a visit was asked for, the worst first. */
export function certificateStatus(
  documents: readonly { status: 'current' | 'expired' | 'missing'; upload: string | null }[],
): CertificateStatus {
  if (documents.length === 0) return 'not_required';
  if (documents.some((d) => d.status === 'missing' && d.upload !== 'waiting')) return 'missing';
  if (documents.some((d) => d.status === 'missing')) return 'waiting';
  if (documents.some((d) => d.status === 'expired')) return 'expired';
  return 'current';
}
