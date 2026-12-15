// Staff emails (decision 0085): the owners' weekly line with the week's
// records seals, the daily on-site log
// to an address an owner chose, and the owners told when a host alert is given
// up on. One cross-tenant question (app.staff_emails_due) says what is due;
// each email is then written inside its own site's tenant transaction, with
// the row that stops it being written twice.
//
// What goes out is names, counts and times. Never a screening answer (decision
// 0021): no query here reads visits.answers, and the tests look for one.
import type { Language, LocalizedText, StaffEmailSettings } from '@app/shared';
import { localize } from '@app/shared/locale';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { sealsForWeek } from './auditor.ts';
import { HOST_ALERT_TEMPLATES } from './hosts.ts';

type Actor = { orgId: string; userId: string };

export async function emailSettings(tx: TenantTx): Promise<StaffEmailSettings> {
  const row = await tx
    .selectFrom('staff_email_settings')
    .select(['weekly_summary', 'daily_log_to'])
    .executeTakeFirst();
  return { weeklySummary: row?.weekly_summary ?? true, dailyLogTo: row?.daily_log_to ?? null };
}

/**
 * Owners only (the route says so). Every change is in the audit log with the
 * address itself: visitor names go to it, so who set it, and when, is kept.
 */
export async function saveEmailSettings(
  tx: TenantTx,
  actor: Actor,
  input: { weeklySummary: boolean; dailyLogTo: string | null; language: Language },
): Promise<StaffEmailSettings> {
  const before = await emailSettings(tx);
  await tx
    .insertInto('staff_email_settings')
    .values({
      org_id: actor.orgId,
      weekly_summary: input.weeklySummary,
      daily_log_to: input.dailyLogTo,
      language: input.language,
    })
    .onConflict((oc) =>
      oc.column('org_id').doUpdateSet({
        weekly_summary: input.weeklySummary,
        daily_log_to: input.dailyLogTo,
        language: input.language,
        updated_at: sql<Date>`now()`,
      }),
    )
    .execute();
  const changes: Record<string, unknown> = {};
  if (before.weeklySummary !== input.weeklySummary) changes.weeklySummary = input.weeklySummary;
  if (before.dailyLogTo !== input.dailyLogTo) {
    changes.dailyLogTo = input.dailyLogTo;
    changes.dailyLogWas = before.dailyLogTo;
  }
  if (Object.keys(changes).length)
    await tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action: 'staff_emails.updated',
        subject_type: 'organization',
        subject_id: actor.orgId,
        data: JSON.stringify(changes),
      })
      .execute();
  return emailSettings(tx);
}

// ── The job ─────────────────────────────────────────────────────────────────

export interface Due {
  org_id: string;
  kind: 'weekly' | 'daily' | 'alert_failed';
  key: string;
  timezone: string;
}

export interface StaffEmailCounts {
  weekly: number;
  daily: number;
  alertFailed: number;
}

/** Hourly from jobs.ts. Returns how many emails it queued, by kind. */
export async function queueStaffEmails(
  db: Database,
  publicUrl: string,
  now: Date,
  log: { error: (obj: object, msg: string) => void },
): Promise<StaffEmailCounts> {
  const due = (
    await sql<Due>`SELECT org_id, kind, key, timezone FROM app.staff_emails_due(${now})`.execute(db)
  ).rows;
  return queueDueEmails(db, publicUrl, due, log);
}

/**
 * Writes what app.staff_emails_due() listed. Two instances may list the same
 * email before either writes it; the claim row lets only one through.
 */
export async function queueDueEmails(
  db: Database,
  publicUrl: string,
  due: readonly Due[],
  log: { error: (obj: object, msg: string) => void },
): Promise<StaffEmailCounts> {
  const bySite = new Map<string, Due[]>();
  for (const d of due) bySite.set(d.org_id, [...(bySite.get(d.org_id) ?? []), d]);
  const counts: StaffEmailCounts = { weekly: 0, daily: 0, alertFailed: 0 };
  // One site at a time, each in its own transaction: one failing never stops the rest.
  for (const [orgId, items] of bySite) {
    try {
      const queued = await withTenant(db, orgId, (tx) => queueForSite(tx, orgId, items, publicUrl));
      counts.weekly += queued.weekly;
      counts.daily += queued.daily;
      counts.alertFailed += queued.alertFailed;
    } catch (err) {
      log.error({ err, orgId }, 'staff emails: queueing failed for a site');
    }
  }
  return counts;
}

async function queueForSite(
  tx: TenantTx,
  orgId: string,
  items: Due[],
  publicUrl: string,
): Promise<StaffEmailCounts> {
  const counts: StaffEmailCounts = { weekly: 0, daily: 0, alertFailed: 0 };
  const site = await tx
    .selectFrom('organizations as o')
    .leftJoin('staff_email_settings as s', 's.org_id', 'o.id')
    .select(['o.name', 's.language', 's.daily_log_to', 's.weekly_summary'])
    .where('o.id', '=', orgId)
    .executeTakeFirstOrThrow();
  const language = (site.language ?? 'en') as Language;
  const owners = await tx
    .selectFrom('users')
    .select('email')
    .where('role', '=', 'owner')
    .where('deactivated_at', 'is', null)
    .where('helper_until', 'is', null)
    .orderBy('email')
    .execute();
  const queue = (to: string, template: string, data: object) =>
    tx
      .insertInto('outbound_emails')
      .values({ org_id: orgId, to_address: to, template, language, data: JSON.stringify(data) })
      .execute();
  /** The row that makes this email once; false when another run already made it. */
  const claim = async (kind: Due['kind'], key: string) =>
    (await tx
      .insertInto('staff_email_runs')
      .values({ org_id: orgId, kind, key })
      .onConflict((oc) => oc.doNothing())
      .returning('key')
      .executeTakeFirst()) !== undefined;

  const failed = items.filter((i) => i.kind === 'alert_failed');
  if (failed.length) {
    const claimed: string[] = [];
    for (const f of failed) if (await claim('alert_failed', f.key)) claimed.push(f.key);
    if (claimed.length && owners.length) {
      const rows = await tx
        .selectFrom('outbound_emails as e')
        .leftJoin('hosts as h', (j) =>
          j.onRef('h.email', '=', 'e.to_address').on('h.active', '=', true),
        )
        .select(['e.to_address', 'h.name', sql<string | null>`e.data ->> 'hostName'`.as('was')])
        .where('e.id', 'in', claimed)
        .orderBy('e.to_address')
        .execute();
      const hosts = [...new Map(rows.map((r) => [r.to_address, r])).values()].map((r) => ({
        name: r.name ?? r.was ?? r.to_address,
        email: r.to_address,
      }));
      const data = {
        organizationName: site.name,
        hosts,
        link: new URL('/app/setup#hosts', publicUrl).toString(),
      };
      for (const o of owners) await queue(o.email, 'host_alert_failed', data);
      counts.alertFailed += owners.length;
    }
  }

  for (const item of items) {
    if (item.kind === 'weekly') {
      if (!(await claim('weekly', item.key))) continue;
      if (site.weekly_summary === false || !owners.length) continue;
      const window = weekWindow(item.key, item.timezone);
      const n = await tx
        .selectNoFrom((eb) => [
          eb
            .selectFrom('visits')
            .select((v) => v.fn.countAll<string>().as('n'))
            .where('signed_in_at', '>=', window.from)
            .where('signed_in_at', '<', window.to)
            .as('sign_ins'),
          eb
            .selectFrom('outbound_emails')
            .select((v) => v.fn.countAll<string>().as('n'))
            .where('template', 'in', HOST_ALERT_TEMPLATES)
            .where('created_at', '>=', window.from)
            .where('created_at', '<', window.to)
            .where('sent_at', 'is not', null)
            .as('sent'),
          eb
            .selectFrom('outbound_emails')
            .select((v) => v.fn.countAll<string>().as('n'))
            .where('template', 'in', HOST_ALERT_TEMPLATES)
            .where('created_at', '>=', window.from)
            .where('created_at', '<', window.to)
            .where('failed_at', 'is not', null)
            .as('failed'),
        ])
        .executeTakeFirstOrThrow();
      const data = {
        organizationName: site.name,
        weekOf: dayLabel(window.firstDay, language, { month: 'long', day: 'numeric' }),
        // The week's records seals (decision 0082): a copy kept outside Entrisa.
        seals: await sealsForWeek(tx, orgId, window.firstDay.toISOString().slice(0, 10)),
        signIns: Number(n.sign_ins ?? 0),
        alertsSent: Number(n.sent ?? 0),
        alertsFailed: Number(n.failed ?? 0),
        link: new URL('/app/setup#emails', publicUrl).toString(),
      };
      for (const o of owners) await queue(o.email, 'weekly_summary', data);
      counts.weekly += owners.length;
    } else if (item.kind === 'daily') {
      if (!(await claim('daily', item.key))) continue;
      const to = site.daily_log_to;
      if (!to) continue;
      const window = dayWindow(item.key, item.timezone);
      const visits = await dailyVisits(tx, window, item.timezone, language);
      // A day nobody signed in sends nothing (Setup says so).
      if (!visits.length) continue;
      await queue(to, 'daily_log', {
        organizationName: site.name,
        day: dayLabel(window.firstDay, language, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        }),
        visits,
      });
      counts.daily += 1;
    }
  }
  return counts;
}

/** The seven days before the Monday named by `key`, from midnight to midnight in the site's zone. */
function weekWindow(key: string, timezone: string) {
  const monday = new Date(`${key}T00:00:00Z`);
  const first = new Date(monday.getTime() - 7 * 86_400_000);
  return {
    firstDay: first,
    from: localMidnight(first, timezone),
    to: localMidnight(monday, timezone),
  };
}

/** The day before `key`, midnight to midnight in the site's zone. */
function dayWindow(key: string, timezone: string) {
  const today = new Date(`${key}T00:00:00Z`);
  const yesterday = new Date(today.getTime() - 86_400_000);
  return {
    firstDay: yesterday,
    from: localMidnight(yesterday, timezone),
    to: localMidnight(today, timezone),
  };
}

/** The instant a calendar day (given as UTC midnight) starts in a time zone. */
function localMidnight(day: Date, timezone: string): Date {
  // The zone's offset at that moment, read back from Intl; corrected once
  // more for a day whose offset changes overnight.
  const offsetAt = (at: Date) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(at);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    return asUtc - at.getTime();
  };
  let guess = new Date(day.getTime() - offsetAt(day));
  guess = new Date(day.getTime() - offsetAt(guess));
  return guess;
}

const dayLabel = (day: Date, language: Language, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' }).format(day);

/** The day's visits as the log lists them. Not visits.answers: never selected. */
async function dailyVisits(
  tx: TenantTx,
  window: { from: Date; to: Date },
  timezone: string,
  language: Language,
) {
  const rows = await tx
    .selectFrom('visits as v')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .select([
      'v.signed_in_at',
      'v.signed_out_at',
      'v.signed_out_method',
      'v.host_name',
      'p.first_name',
      'p.last_name',
      'p.company',
      't.name as type_name',
      'l.name as location_name',
    ])
    .where('v.signed_in_at', '>=', window.from)
    .where('v.signed_in_at', '<', window.to)
    .orderBy('v.signed_in_at')
    .orderBy('v.id')
    .execute();
  const locations = new Set(rows.map((r) => r.location_name));
  const time = new Intl.DateTimeFormat(language, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  });
  return rows.map((r) => ({
    in: time.format(r.signed_in_at),
    out: r.signed_out_at ? time.format(r.signed_out_at) : null,
    outMethod: r.signed_out_method as 'self' | 'host' | 'replaced' | 'auto' | null,
    name: `${r.first_name} ${r.last_name}`,
    company: r.company,
    type: localize(r.type_name as LocalizedText, language),
    host: r.host_name,
    // The location only where the day had more than one.
    location: locations.size > 1 ? r.location_name : null,
  }));
}
