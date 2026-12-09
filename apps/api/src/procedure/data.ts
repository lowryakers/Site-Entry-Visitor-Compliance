// What the procedure template needs to know about one site (decision 0031).
// Names of types, agreements and the settings only: no visitor, no email.
import type { ProcedureData } from '@app/shared/procedure';
import type { TenantTx } from '../db/tenant.ts';
import { loadContent } from '../domain/content.ts';

export async function procedureData(tx: TenantTx, now: Date = new Date()): Promise<ProcedureData> {
  // One after another: a transaction is one connection.
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  const location = await tx
    .selectFrom('locations')
    .select(['name', 'timezone', 'auto_sign_out_hours'])
    .orderBy('created_at')
    .executeTakeFirstOrThrow();
  const kiosk = await tx
    .selectFrom('entry_points')
    .select('id')
    .where('kind', '=', 'kiosk')
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  const content = await loadContent(tx);
  const live = content.agreements.filter((a) => !a.retired);
  const titles = new Map(live.map((a) => [a.id, a.title]));
  return {
    organizationName: org.name,
    locationName: location.name,
    today: new Intl.DateTimeFormat('en-US', {
      dateStyle: 'long',
      timeZone: location.timezone,
    }).format(now),
    visitorTypes: content.visitorTypes
      .filter((t) => t.active)
      .map((t) => ({
        name: t.name.en,
        agreementTitles: t.agreementIds.flatMap((id) => titles.get(id)?.en ?? []),
        questionCount: t.questions.length,
        screeningCount: t.questions.filter(
          (q) => q.type === 'yes_no' && q.allowedAnswer !== undefined,
        ).length,
        asksInsurance: t.documents.includes('insurance'),
      })),
    hostCount: content.hosts.length,
    retentionYears: content.settings.retentionYears,
    expiredDocuments: content.settings.expiredDocuments,
    autoSignOutHours: location.auto_sign_out_hours,
    hasTablet: kiosk !== undefined,
    agreementCount: live.length,
    // A visitor reads the wording, so Spanish is counted by the wording.
    agreementsWithSpanish: live.filter((a) => a.body.es !== undefined).length,
  };
}
