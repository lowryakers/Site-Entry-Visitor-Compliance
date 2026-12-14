// Copies a pack into one customer's account. From then on the content is the
// customer's own: updating the pack file later never changes what an existing
// customer's visitors are asked or what they sign. What was copied, from which
// pack version, is recorded (decision 0072), so a later version of the pack
// can be offered as a list of changes the owner chooses to apply.
import { packContent, type Pack, type Setup } from '@app/shared';
import type { TenantTx } from '../db/tenant.ts';

export async function applyPack(
  tx: TenantTx,
  orgId: string,
  source: Pack,
  setup: Setup,
): Promise<void> {
  const pack = packContent(source, setup);
  const agreementIds = new Map<string, string>();
  for (const a of pack.agreements) {
    const agreement = await tx
      .insertInto('agreements')
      .values({
        org_id: orgId,
        key: a.key,
        require_signature: a.requireSignature,
        reuse: a.reuse,
        reuse_months: a.reuseMonths,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('agreement_revisions')
      .values({
        org_id: orgId,
        agreement_id: agreement.id,
        revision: 1,
        title: JSON.stringify(a.title),
        body: JSON.stringify(a.body),
      })
      .execute();
    agreementIds.set(a.key, agreement.id);
  }

  for (const [index, t] of pack.visitorTypes.entries()) {
    const type = await tx
      .insertInto('visitor_types')
      .values({
        org_id: orgId,
        key: t.key,
        name: JSON.stringify(t.name),
        // `essential` belongs to the pack, not to the customer's content.
        questions: JSON.stringify(t.questions.map(({ essential, ...question }) => question)),
        sort_order: index,
        documents: t.documents,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const links = t.agreements.map((key, position) => {
      const agreement_id = agreementIds.get(key);
      // The pack schema guarantees every referenced agreement exists.
      if (!agreement_id) throw new Error(`pack ${pack.id}: unknown agreement ${key}`);
      return { org_id: orgId, visitor_type_id: type.id, agreement_id, position };
    });
    if (links.length) await tx.insertInto('visitor_type_agreements').values(links).execute();
  }

  await tx
    .insertInto('audit_log')
    .values({
      org_id: orgId,
      actor_type: 'system',
      action: 'pack.applied',
      subject_type: 'pack',
      subject_id: pack.id,
      data: JSON.stringify({ version: pack.version, setup }),
    })
    .execute();
  await tx
    .insertInto('pack_baselines')
    .values({
      org_id: orgId,
      pack_id: pack.id,
      pack_version: pack.version,
      setup,
      content: JSON.stringify(pack),
      reason: 'sign_up',
    })
    .execute();
}
