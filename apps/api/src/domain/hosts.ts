// The people visitors ask for, and the email each gets when someone arrives for
// them (decision 0017). An alert is queued in the same transaction as the visit,
// so a host is never told about a sign-in that did not happen.
import type { Host, HostInput, Language, LocalizedText, PeopleList } from '@app/shared';
import { localize } from '@app/shared/locale';
import type { TenantTx } from '../db/tenant.ts';
import { siteTime } from '../exports/labels.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { applyPeopleList } from './people-list.ts';

type Actor = { orgId: string; userId: string };

export async function listHosts(tx: TenantTx): Promise<Host[]> {
  const rows = await tx
    .selectFrom('hosts')
    .select(['id', 'name', 'email', 'language'])
    .where('active', '=', true)
    .orderBy('name')
    .execute();
  return rows.map((r) => ({ ...r, language: r.language as Language }));
}

async function audit(tx: TenantTx, actor: Actor, action: string, id: string, data: object) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'host',
      subject_id: id,
      data: JSON.stringify(data),
    })
    .execute();
}

async function emailTaken(tx: TenantTx, email: string, except?: string) {
  let q = tx.selectFrom('hosts').select('id').where('active', '=', true).where('email', '=', email);
  if (except) q = q.where('id', '!=', except);
  if (await q.executeTakeFirst()) throw badRequest('Someone on the list already has that email');
}

export async function addHost(tx: TenantTx, actor: Actor, input: HostInput): Promise<void> {
  const host = { name: input.name, email: input.email, language: input.language };
  await emailTaken(tx, host.email);
  const row = await tx
    .insertInto('hosts')
    .values({ org_id: actor.orgId, ...host })
    .returning('id')
    .executeTakeFirstOrThrow();
  await audit(tx, actor, 'host.added', row.id, host);
}

export async function updateHost(
  tx: TenantTx,
  actor: Actor,
  id: string,
  input: HostInput,
): Promise<void> {
  const host = { name: input.name, email: input.email, language: input.language };
  await emailTaken(tx, host.email, id);
  const updated = await tx
    .updateTable('hosts')
    .set(host)
    .where('id', '=', id)
    .where('active', '=', true)
    .returning('id')
    .executeTakeFirst();
  if (!updated) throw notFound('Host not found');
  await audit(tx, actor, 'host.updated', id, host);
}

/**
 * Hosts from a list (decision 0069): checked row by row, and with `add`,
 * every good row added, each with its own audit entry, in one transaction.
 */
export async function addHostList(
  tx: TenantTx,
  actor: Actor,
  request: { csv: string; language: Language; add: boolean },
): Promise<PeopleList> {
  return applyPeopleList(request.csv, {
    add: request.add,
    defaultLanguage: request.language,
    taken: async (emails) => {
      if (!emails.length) return new Set();
      const rows = await tx
        .selectFrom('hosts')
        .select('email')
        .where('active', '=', true)
        .where('email', 'in', emails)
        .execute();
      return new Set(rows.map((r) => r.email.toLowerCase()));
    },
    addOne: async (host) => {
      const row = await tx
        .insertInto('hosts')
        .values({ org_id: actor.orgId, ...host })
        .returning('id')
        .executeTakeFirstOrThrow();
      await audit(tx, actor, 'host.added', row.id, { ...host, from: 'list' });
    },
  });
}

/** Taken off the list. Kept, so past visits still say who was visited. */
export async function removeHost(tx: TenantTx, actor: Actor, id: string): Promise<void> {
  const removed = await tx
    .updateTable('hosts')
    .set({ active: false })
    .where('id', '=', id)
    .where('active', '=', true)
    .returning('id')
    .executeTakeFirst();
  if (!removed) throw notFound('Host not found');
  await audit(tx, actor, 'host.removed', id, {});
}

export interface ChosenHost {
  id: string;
  name: string;
  email: string;
  language: Language;
}

/** The host a visitor chose: one on this site's list now. */
export async function chosenHost(tx: TenantTx, hostId: string): Promise<ChosenHost> {
  const row = await tx
    .selectFrom('hosts')
    .select(['id', 'name', 'email', 'language'])
    .where('id', '=', hostId)
    .where('active', '=', true)
    .executeTakeFirst();
  if (!row) throw badRequest('That person is not on this site’s list');
  return { ...row, language: row.language as Language };
}

export type Arrival = { outcome: 'arrived'; notes: LocalizedText[] } | { outcome: 'stopped' };

/**
 * Tells a host someone has arrived for them, or was stopped at sign-in and is
 * waiting at the gate. Why they were stopped is not said: a screening answer
 * can be health information, and the host only needs to go and meet them.
 */
export async function queueHostAlert(
  tx: TenantTx,
  ids: { orgId: string; locationId: string },
  host: ChosenHost,
  visitor: { name: string; company: string | null; visitorType: LocalizedText },
  arrival: Arrival,
): Promise<void> {
  const site = await tx
    .selectFrom('locations as l')
    .innerJoin('organizations as o', 'o.id', 'l.org_id')
    .select(['o.name as organizationName', 'l.name as locationName', 'l.timezone'])
    .where('l.id', '=', ids.locationId)
    .executeTakeFirstOrThrow();
  const language = host.language;
  await tx
    .insertInto('outbound_emails')
    .values({
      org_id: ids.orgId,
      to_address: host.email,
      template: arrival.outcome === 'arrived' ? 'visitor_arrived' : 'visitor_stopped',
      language,
      data: JSON.stringify({
        organizationName: site.organizationName,
        locationName: site.locationName,
        hostName: host.name,
        visitorName: visitor.name,
        company: visitor.company,
        visitorType: localize(visitor.visitorType, language),
        at: siteTime(language, site.timezone, new Date()),
        notes: arrival.outcome === 'arrived' ? arrival.notes.map((n) => localize(n, language)) : [],
      }),
    })
    .execute();
}
