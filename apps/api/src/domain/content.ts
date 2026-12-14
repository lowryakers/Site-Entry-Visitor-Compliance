// A site changing its own content. Every change is audited with who made it.
// Agreement wording is append-only: a change is a new revision, offered to new
// visitors from then on, while every existing signature keeps its own words.
import {
  Questions,
  type AgreementCreate,
  type AgreementRevisionCreate,
  type AgreementReuse,
  type AgreementSettings,
  type DocumentKind,
  type EditableAgreement,
  FieldLabels,
  type LocalizedText,
  type SiteContent,
  type SiteSettings,
  type VisitorTypeCreate,
  type VisitorTypeUpdateData,
} from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { listHosts } from './hosts.ts';

type Actor = { orgId: string; userId: string };

async function audit(
  tx: TenantTx,
  actor: Actor,
  action: string,
  subjectType: string,
  subjectId: string,
  data: object,
) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: subjectType,
      subject_id: subjectId,
      data: JSON.stringify(data),
    })
    .execute();
}

/** A key from a name, unique among `taken`: "Truck driver" → "truck_driver", then "truck_driver_2". */
export function keyFrom(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'k_$1')
      .slice(0, 32) || 'item';
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}

const latestRevisions = (tx: TenantTx) =>
  tx
    .selectFrom('agreement_revisions as r')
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
    );

export async function loadContent(tx: TenantTx): Promise<SiteContent> {
  const agreements = await tx
    .selectFrom('agreements as a')
    .innerJoin(latestRevisions(tx).selectAll('r').as('r'), 'r.agreement_id', 'a.id')
    .select([
      'a.id',
      'a.key',
      'a.require_signature',
      'a.retired_at',
      'a.reuse',
      'a.reuse_months',
      'r.revision',
      'r.title',
      'r.body',
      sql<number>`(SELECT count(*)::int FROM signatures s JOIN agreement_revisions ar ON ar.id = s.agreement_revision_id WHERE ar.agreement_id = a.id)`.as(
        'signature_count',
      ),
    ])
    .orderBy('a.created_at')
    .execute();
  const types = await tx
    .selectFrom('visitor_types')
    .select(['id', 'key', 'name', 'active', 'questions', 'documents'])
    .orderBy('sort_order')
    .orderBy('created_at')
    .execute();
  const links = await tx
    .selectFrom('visitor_type_agreements')
    .select(['visitor_type_id', 'agreement_id', 'position'])
    .orderBy('position')
    .execute();
  return {
    agreements: agreements.map((a): EditableAgreement => ({
      id: a.id,
      key: a.key,
      requireSignature: a.require_signature,
      retired: a.retired_at !== null,
      reuse: a.reuse as AgreementReuse,
      reuseMonths: a.reuse_months,
      revision: a.revision,
      title: a.title as LocalizedText,
      body: a.body as LocalizedText,
      signatureCount: a.signature_count,
    })),
    visitorTypes: types.map((t) => ({
      id: t.id,
      key: t.key,
      name: t.name as LocalizedText,
      active: t.active,
      questions: Questions.parse(t.questions),
      agreementIds: links.filter((l) => l.visitor_type_id === t.id).map((l) => l.agreement_id),
      documents: t.documents as DocumentKind[],
    })),
    settings: await readSettings(tx),
    hosts: await listHosts(tx),
    fieldLabels: await readFieldLabels(tx),
  };
}

/** The site's own words for some visitor details fields (decision 0078). */
export async function readFieldLabels(tx: TenantTx): Promise<FieldLabels> {
  const org = await tx.selectFrom('organizations').select('field_labels').executeTakeFirstOrThrow();
  // Stored by this code alone; anything that no longer parses falls back to the app's words.
  const parsed = FieldLabels.safeParse(org.field_labels);
  return parsed.success ? parsed.data : {};
}

export async function updateFieldLabels(
  tx: TenantTx,
  actor: Actor,
  input: FieldLabels,
): Promise<SiteContent> {
  const before = await readFieldLabels(tx);
  await tx
    .updateTable('organizations')
    .set({ field_labels: JSON.stringify(input) })
    .where('id', '=', actor.orgId)
    .execute();
  await audit(tx, actor, 'field_labels.updated', 'organization', actor.orgId, {
    before,
    after: input,
  });
  return loadContent(tx);
}

export async function createVisitorType(
  tx: TenantTx,
  actor: Actor,
  input: VisitorTypeCreate,
): Promise<SiteContent> {
  const taken = new Set(
    (await tx.selectFrom('visitor_types').select('key').execute()).map((r) => r.key),
  );
  const last = await tx
    .selectFrom('visitor_types')
    .select(sql<number>`coalesce(max(sort_order), -1)`.as('n'))
    .executeTakeFirstOrThrow();
  const created = await tx
    .insertInto('visitor_types')
    .values({
      org_id: actor.orgId,
      key: keyFrom(input.name.en, taken),
      name: JSON.stringify(input.name),
      sort_order: last.n + 1,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await audit(tx, actor, 'visitor_type.created', 'visitor_type', created.id, { name: input.name });
  return loadContent(tx);
}

/** "Guest" → "Guest (copy)", within the 80 characters a name may have. */
function copyName(name: string, suffix: string): string {
  return `${name.slice(0, 80 - suffix.length).trimEnd()}${suffix}`;
}

/**
 * A copy of a visitor type (decision 0078): its questions, documents and the
 * same agreements in the same order (linked, not copied, so one wording
 * change still reaches both). The copy is not offered to visitors until it is
 * turned on, so two types with the same questions never appear on the phone
 * while the copy is being changed.
 */
export async function duplicateVisitorType(
  tx: TenantTx,
  actor: Actor,
  id: string,
): Promise<{ id: string; content: SiteContent }> {
  const source = await tx
    .selectFrom('visitor_types')
    .select(['name', 'questions', 'documents'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!source) throw notFound('Visitor type not found');
  const name = source.name as LocalizedText;
  const copy: LocalizedText = {
    en: copyName(name.en, ' (copy)'),
    ...(name.es !== undefined ? { es: copyName(name.es, ' (copia)') } : {}),
  };
  const taken = new Set(
    (await tx.selectFrom('visitor_types').select('key').execute()).map((r) => r.key),
  );
  const last = await tx
    .selectFrom('visitor_types')
    .select(sql<number>`coalesce(max(sort_order), -1)`.as('n'))
    .executeTakeFirstOrThrow();
  const created = await tx
    .insertInto('visitor_types')
    .values({
      org_id: actor.orgId,
      key: keyFrom(copy.en, taken),
      name: JSON.stringify(copy),
      active: false,
      questions: JSON.stringify(source.questions),
      documents: source.documents,
      sort_order: last.n + 1,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const links = await tx
    .selectFrom('visitor_type_agreements')
    .select(['agreement_id', 'position'])
    .where('visitor_type_id', '=', id)
    .orderBy('position')
    .execute();
  if (links.length) {
    await tx
      .insertInto('visitor_type_agreements')
      .values(
        links.map((l) => ({
          org_id: actor.orgId,
          visitor_type_id: created.id,
          agreement_id: l.agreement_id,
          position: l.position,
        })),
      )
      .execute();
  }
  await audit(tx, actor, 'visitor_type.duplicated', 'visitor_type', created.id, { from: id });
  return { id: created.id, content: await loadContent(tx) };
}

export async function updateVisitorType(
  tx: TenantTx,
  actor: Actor,
  id: string,
  input: VisitorTypeUpdateData,
): Promise<SiteContent> {
  const before = await tx
    .selectFrom('visitor_types')
    .select(['name', 'active', 'questions', 'documents'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!before) throw notFound('Visitor type not found');
  if (new Set(input.documents).size !== input.documents.length)
    throw badRequest('Each document is listed once');
  if (new Set(input.agreementIds).size !== input.agreementIds.length)
    throw badRequest('Each agreement is listed once');
  if (input.agreementIds.length) {
    const usable = await tx
      .selectFrom('agreements')
      .select('id')
      .where('id', 'in', input.agreementIds)
      .where('retired_at', 'is', null)
      .execute();
    if (usable.length !== input.agreementIds.length)
      throw badRequest('An agreement is retired or does not exist');
  }
  const linksBefore = await tx
    .selectFrom('visitor_type_agreements')
    .select('agreement_id')
    .where('visitor_type_id', '=', id)
    .orderBy('position')
    .execute();

  await tx
    .updateTable('visitor_types')
    .set({
      name: JSON.stringify(input.name),
      active: input.active,
      questions: JSON.stringify(input.questions),
      documents: input.documents,
    })
    .where('id', '=', id)
    .execute();
  await tx.deleteFrom('visitor_type_agreements').where('visitor_type_id', '=', id).execute();
  if (input.agreementIds.length) {
    await tx
      .insertInto('visitor_type_agreements')
      .values(
        input.agreementIds.map((agreement_id, position) => ({
          org_id: actor.orgId,
          visitor_type_id: id,
          agreement_id,
          position,
        })),
      )
      .execute();
  }
  await audit(tx, actor, 'visitor_type.updated', 'visitor_type', id, {
    before: { ...before, agreementIds: linksBefore.map((l) => l.agreement_id) },
    after: input,
  });
  return loadContent(tx);
}

/** The site's settings: for now, what an expired or missing document does. */
async function readSettings(tx: TenantTx): Promise<SiteSettings> {
  const org = await tx
    .selectFrom('organizations')
    .select(['expired_documents', 'retention_years'])
    .executeTakeFirstOrThrow();
  return {
    expiredDocuments: org.expired_documents as SiteSettings['expiredDocuments'],
    retentionYears: org.retention_years,
  };
}

export async function updateSettings(
  tx: TenantTx,
  actor: Actor,
  input: SiteSettings,
): Promise<SiteContent> {
  const before = await readSettings(tx);
  await tx
    .updateTable('organizations')
    .set({ expired_documents: input.expiredDocuments, retention_years: input.retentionYears })
    .where('id', '=', actor.orgId)
    .execute();
  await audit(tx, actor, 'settings.updated', 'organization', actor.orgId, {
    before,
    after: input,
  });
  return loadContent(tx);
}

export async function createAgreement(
  tx: TenantTx,
  actor: Actor,
  input: AgreementCreate,
): Promise<SiteContent> {
  const reuse = reuseOf(input);
  const taken = new Set(
    (await tx.selectFrom('agreements').select('key').execute()).map((r) => r.key),
  );
  const agreement = await tx
    .insertInto('agreements')
    .values({
      org_id: actor.orgId,
      key: keyFrom(input.title.en, taken),
      require_signature: input.requireSignature,
      reuse: reuse.reuse,
      reuse_months: reuse.reuseMonths,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('agreement_revisions')
    .values({
      org_id: actor.orgId,
      agreement_id: agreement.id,
      revision: 1,
      title: JSON.stringify(input.title),
      body: JSON.stringify(input.body),
    })
    .execute();
  await audit(tx, actor, 'agreement.created', 'agreement', agreement.id, { revision: 1 });
  return loadContent(tx);
}

/**
 * The reuse rule to store. Only a signed agreement can be reused: one that
 * needs no signature has nothing to cover a visitor with (decision 0035).
 */
function reuseOf(input: {
  requireSignature: boolean;
  reuse?: AgreementReuse | undefined;
  reuseMonths?: number | null | undefined;
}): { reuse: AgreementReuse; reuseMonths: number | null } {
  const reuse = input.reuse ?? 'every_visit';
  if (reuse !== 'every_visit' && !input.requireSignature)
    throw badRequest('Only an agreement visitors sign can be reused on later visits');
  return { reuse, reuseMonths: reuse === 'months' ? (input.reuseMonths ?? null) : null };
}

const sameText = (a: LocalizedText, b: LocalizedText) => a.en === b.en && a.es === b.es;

/** Publishes new wording as the next revision. Identical wording publishes nothing. */
export async function reviseAgreement(
  tx: TenantTx,
  actor: Actor,
  id: string,
  input: AgreementRevisionCreate,
): Promise<SiteContent> {
  const current = await latestRevisions(tx)
    .where('r.agreement_id', '=', id)
    .select(['r.revision', 'r.title', 'r.body'])
    .executeTakeFirst();
  if (!current) throw notFound('Agreement not found');
  if (
    sameText(current.title as LocalizedText, input.title) &&
    sameText(current.body as LocalizedText, input.body)
  ) {
    return loadContent(tx);
  }
  const revision = current.revision + 1;
  await tx
    .insertInto('agreement_revisions')
    .values({
      org_id: actor.orgId,
      agreement_id: id,
      revision,
      title: JSON.stringify(input.title),
      body: JSON.stringify(input.body),
    })
    .execute();
  await audit(tx, actor, 'agreement.revised', 'agreement', id, {
    from: current.revision,
    to: revision,
  });
  return loadContent(tx);
}

export async function updateAgreementSettings(
  tx: TenantTx,
  actor: Actor,
  id: string,
  input: AgreementSettings,
): Promise<SiteContent> {
  const before = await tx
    .selectFrom('agreements')
    .select(['require_signature', 'retired_at', 'reuse', 'reuse_months'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!before) throw notFound('Agreement not found');
  // A setting, not wording: it never publishes a revision, so nobody is asked
  // to sign again because of it (decision 0035).
  const reuse = reuseOf(input);
  await tx
    .updateTable('agreements')
    .set({
      require_signature: input.requireSignature,
      reuse: reuse.reuse,
      reuse_months: reuse.reuseMonths,
      // Keep the original retirement time if it is already retired.
      retired_at: input.retired ? (before.retired_at ?? new Date()) : null,
    })
    .where('id', '=', id)
    .execute();
  if (input.retired) {
    // A retired agreement is no longer offered to any visitor type.
    await tx.deleteFrom('visitor_type_agreements').where('agreement_id', '=', id).execute();
  }
  await audit(tx, actor, 'agreement.settings_changed', 'agreement', id, {
    before: {
      requireSignature: before.require_signature,
      retired: before.retired_at !== null,
      reuse: before.reuse,
      reuseMonths: before.reuse_months,
    },
    after: { ...input, ...reuse },
  });
  return loadContent(tx);
}
