// The lead follow-up job (decision 0023): plans touches from what has
// happened, sends what is due through the right channel, and records every
// send, skip and stop in the append-only events record.
import { sql, type Selectable } from 'kysely';
import type { Database } from '../db/database.ts';
import type { GrowthLeads, GrowthTouches } from '../db/schema.gen.ts';
import { suppressionHash } from './capture.ts';
import {
  channelOf,
  NO_SIGNALS,
  planTouches,
  shouldSend,
  type LeadFacts,
  type Signals,
  type TouchKey,
} from './rules.ts';
import type { LeadsSettings } from './settings.ts';
import { DAY_MS } from './time.ts';

export type LeadRow = Selectable<GrowthLeads>;
export type TouchRow = Selectable<GrowthTouches>;

/** Sends one touch to one lead. Says whether anything really left the server. */
export interface LeadSender {
  send(lead: LeadRow, key: TouchKey): Promise<{ dryRun: boolean }>;
}

export interface LeadJobDeps {
  db: Database;
  settings: LeadsSettings;
  sender: LeadSender;
  log: { info: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void };

  now?: () => Date;
  /**
   * Work only on these leads (by id or address). For tests that share one
   * database, and for previews; the running job leaves it unset.
   */
  only?: LeadScope;
}

export interface LeadScope {
  leadIds?: readonly string[];
  emails?: readonly string[];
}

/** The SQL condition for a scope over a lead id column; true when unscoped. */
const inScope = (
  scope: LeadScope | undefined,
  column: 'growth.leads.id' | 'growth.touches.lead_id',
) => {
  if (!scope) return sql<boolean>`true`;
  const ids = [...(scope.leadIds ?? [])];
  const emails = [...(scope.emails ?? [])];
  const ref = sql.ref(column);
  return sql<boolean>`(${ref} = ANY(${ids}::uuid[]) OR ${ref} IN (SELECT id FROM growth.leads WHERE email = ANY(${emails}::text[])))`;
};

type StopReason = 'replied' | 'paid' | 'unsubscribed' | 'bounced' | 'complaint' | 'manual';

const MAX_ATTEMPTS = 5;
/** A claim older than this was lost (a crash mid-send) and is tried again. */
const CLAIM_TIMEOUT_MS = 10 * 60_000;

export async function recordEvent(
  db: Database,
  event: {
    leadId: string;
    type:
      | 'lead_created'
      | 'email_sent'
      | 'email_skipped'
      | 'sms_sent'
      | 'sms_skipped'
      | 'unsubscribed'
      | 'replied'
      | 'stopped'
      | 'send_failed';
    at: Date;
    touch?: TouchKey;
    channel?: 'email' | 'sms';
    meta?: Record<string, unknown>;
    dryRun?: boolean;
  },
): Promise<void> {
  await db
    .insertInto('growth.lead_events')
    .values({
      lead_id: event.leadId,
      type: event.type,
      at: event.at,
      touch: event.touch ?? null,
      channel: event.channel ?? null,
      meta: JSON.stringify(event.meta ?? {}),
      dry_run: event.dryRun ?? false,
    })
    .execute();
}

/**
 * Stops every follow-up for a lead: pending touches and any already claimed
 * by a sender are cancelled, so a send in flight is dropped when it checks.
 */
export async function stopLead(
  db: Database,
  leadId: string,
  reason: StopReason,
  now: Date,
): Promise<boolean> {
  return db.transaction().execute(async (tx) => {
    const stopped = await tx
      .updateTable('growth.leads')
      .set({ status: 'stopped', stop_reason: reason })
      .where('id', '=', leadId)
      .where('status', '=', 'active')
      .returning('id')
      .executeTakeFirst();
    const canceled = await tx
      .updateTable('growth.touches')
      .set({ status: 'canceled', skip_reason: reason })
      .where('lead_id', '=', leadId)
      .where('status', 'in', ['pending', 'claimed'])
      .returning('key')
      .execute();
    if (stopped || canceled.length)
      await recordEvent(tx, {
        leadId,
        type: 'stopped',
        at: now,
        meta: { reason, canceled: canceled.map((c) => c.key) },
      });
    return stopped !== undefined;
  });
}

export async function loadSignals(
  db: Database,
  orgIds: readonly string[],
): Promise<Map<string, Signals>> {
  if (orgIds.length === 0) return new Map();
  const { rows } = await sql<{
    org_id: string;
    confirmed_at: Date | null;
    trial_started_at: Date | null;
    trial_end: Date | null;
    status: string | null;
    cancel_at_period_end: boolean;
    first_visitor_at: Date | null;
  }>`SELECT * FROM app.growth_lead_signals(${[...orgIds]}::uuid[])`.execute(db);
  return new Map(
    rows.map((r) => [
      r.org_id,
      {
        confirmedAt: r.confirmed_at,
        trialStartedAt: r.trial_started_at,
        trialEnd: r.trial_end,
        status: r.status,
        cancelAtPeriodEnd: r.cancel_at_period_end,
        firstVisitorAt: r.first_visitor_at,
      },
    ]),
  );
}

async function factsOf(db: Database, lead: LeadRow): Promise<LeadFacts> {
  const hashes = [
    { kind: 'email', hash: suppressionHash(lead.email) },
    ...(lead.phone_e164 ? [{ kind: 'phone', hash: suppressionHash(lead.phone_e164) }] : []),
  ];
  const suppressed = await db
    .selectFrom('growth.suppressions')
    .select('kind')
    .where((eb) =>
      eb.or(hashes.map((h) => eb.and([eb('kind', '=', h.kind), eb('hash', '=', h.hash)]))),
    )
    .execute();
  return {
    status: lead.status === 'stopped' ? 'stopped' : 'active',
    stopReason: lead.stop_reason,
    timezone: lead.timezone,
    createdAt: lead.created_at,
    emailSuppressed: suppressed.some((s) => s.kind === 'email'),
    phone: lead.phone_e164,
    smsConsentAt: lead.sms_consent_at,
    phoneSuppressed: suppressed.some((s) => s.kind === 'phone'),
  };
}

/**
 * Brings every active lead up to date with its site: deletes leads past the
 * retention period, stops those who pay, and schedules the follow-ups that
 * have become due to exist. Safe to run as often as you like.
 */
export async function refreshLeads(
  deps: LeadJobDeps,
): Promise<{ purged: number; paid: number; planned: number }> {
  const { db, settings } = deps;
  const now = (deps.now ?? (() => new Date()))();
  // Personal data goes after the retention period; the events record (no
  // address, name or number) and suppression hashes stay.
  const purged = await db
    .deleteFrom('growth.leads')
    .where('created_at', '<', new Date(now.getTime() - settings.retentionDays * DAY_MS))
    .where(inScope(deps.only, 'growth.leads.id'))
    .executeTakeFirst();

  const leads = await db
    .selectFrom('growth.leads')
    .selectAll()
    .where('status', '=', 'active')
    .where(inScope(deps.only, 'growth.leads.id'))
    .execute();
  const signals = await loadSignals(db, [...new Set(leads.map((l) => l.org_id))]);
  let paid = 0;
  let planned = 0;
  for (const lead of leads) {
    const s = signals.get(lead.org_id) ?? NO_SIGNALS;
    if (s.status === 'active') {
      if (await stopLead(db, lead.id, 'paid', now)) paid++;
      continue;
    }
    for (const touch of planTouches(await factsOf(db, lead), s, now)) {
      const inserted = await db
        .insertInto('growth.touches')
        .values({
          lead_id: lead.id,
          key: touch.key,
          channel: channelOf(touch.key),
          due_at: touch.dueAt,
          status: touch.tooLate ? 'skipped' : 'pending',
          skip_reason: touch.tooLate ? 'too_late' : null,
        })
        .onConflict((oc) => oc.columns(['lead_id', 'key']).doNothing())
        .returning('key')
        .executeTakeFirst();
      if (!inserted) continue;
      planned++;
      if (touch.tooLate)
        await recordEvent(db, {
          leadId: lead.id,
          type: 'email_skipped',
          at: now,
          touch: touch.key,
          channel: 'email',
          meta: { reason: 'too_late' },
        });
    }
  }
  return { purged: Number(purged.numDeletedRows), paid, planned };
}

/** Claims due touches; several instances never claim the same one. */
export async function claimDue(
  db: Database,
  now: Date,
  options: { limit?: number; only?: LeadScope } = {},
): Promise<TouchRow[]> {
  const limit = options.limit ?? 20;
  await db
    .updateTable('growth.touches')
    .set({ status: 'pending' })
    .where('status', '=', 'claimed')
    .where('claimed_at', '<', new Date(now.getTime() - CLAIM_TIMEOUT_MS))
    .where(inScope(options.only, 'growth.touches.lead_id'))
    .execute();
  const { rows } = await sql<TouchRow>`
    UPDATE growth.touches t
       SET status = 'claimed', claimed_at = ${now}, attempts = t.attempts + 1
     WHERE t.id IN (
       SELECT id FROM growth.touches
        WHERE status = 'pending' AND coalesce(next_attempt_at, due_at) <= ${now}
          AND ${inScope(options.only, 'growth.touches.lead_id')}
        ORDER BY due_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
    RETURNING t.*`.execute(db);
  return rows;
}

/** Decides, at send time, and sends or skips one claimed touch. */
export async function processTouch(deps: LeadJobDeps, touch: TouchRow): Promise<void> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const key = touch.key as TouchKey;
  const channel = channelOf(key);
  // Stopped meanwhile (unsubscribe, reply, payment): the claim was cancelled.
  const current = await db
    .selectFrom('growth.touches')
    .select('status')
    .where('id', '=', touch.id)
    .executeTakeFirst();
  if (current?.status !== 'claimed') return;
  const lead = await db
    .selectFrom('growth.leads')
    .selectAll()
    .where('id', '=', touch.lead_id)
    .executeTakeFirst();
  if (!lead) return;

  const signals = (await loadSignals(db, [lead.org_id])).get(lead.org_id) ?? NO_SIGNALS;
  const decision = shouldSend(await factsOf(db, lead), { key, dueAt: touch.due_at }, signals, now, {
    smsEnabled: deps.settings.smsEnabled,
  });
  const finish = (set: Partial<Omit<TouchRow, 'id'>>) =>
    db
      .updateTable('growth.touches')
      .set(set)
      .where('id', '=', touch.id)
      .where('status', '=', 'claimed')
      .execute();

  if (!decision.send) {
    if (decision.skip) {
      await finish({ status: 'skipped', skip_reason: decision.reason });
      await recordEvent(db, {
        leadId: lead.id,
        type: channel === 'email' ? 'email_skipped' : 'sms_skipped',
        at: now,
        touch: key,
        channel,
        meta: { reason: decision.reason },
      });
    } else {
      await finish({ status: 'pending', next_attempt_at: decision.until });
    }
    return;
  }

  try {
    const { dryRun } = await deps.sender.send(lead, key);
    await finish({ status: 'sent', sent_at: now });
    await recordEvent(db, {
      leadId: lead.id,
      type: channel === 'email' ? 'email_sent' : 'sms_sent',
      at: now,
      touch: key,
      channel,
      dryRun,
    });
  } catch (err) {
    const giveUp = touch.attempts >= MAX_ATTEMPTS;
    await finish(
      giveUp
        ? { status: 'skipped', skip_reason: 'failed' }
        : {
            status: 'pending',
            next_attempt_at: new Date(now.getTime() + 2 ** touch.attempts * 60_000),
          },
    );
    // The provider's message only: never the address or the body.
    const message = err instanceof Error ? err.message.slice(0, 200) : 'send failed';
    await recordEvent(db, {
      leadId: lead.id,
      type: 'send_failed',
      at: now,
      touch: key,
      channel,
      meta: { error: message, attempt: touch.attempts, gaveUp: giveUp },
    });
    deps.log.error({ leadId: lead.id, touch: key, attempt: touch.attempts }, 'lead send failed');
  }
}

export async function sendDueTouches(deps: LeadJobDeps): Promise<number> {
  const now = (deps.now ?? (() => new Date()))();
  const claimed = await claimDue(deps.db, now, deps.only ? { only: deps.only } : {});
  for (const touch of claimed) await processTouch(deps, touch);
  return claimed.length;
}

export interface LeadJobs {
  /** Send what is due now, rather than at the next tick (after a sign-up). */
  kick: () => void;
  stop: () => void;
}

/** The two timers: sending every minute, refreshing every five. */
export function startLeadJobs(deps: LeadJobDeps): LeadJobs {
  if (!deps.settings.enabled) return { kick: () => undefined, stop: () => undefined };
  const state = { running: false, again: false };
  const send = async () => {
    if (state.running) {
      state.again = true;
      return;
    }
    state.running = true;
    try {
      do {
        state.again = false;
        await sendDueTouches(deps);
      } while (state.again as boolean);
    } catch (err) {
      deps.log.error({ err }, 'lead follow-up send failed');
    } finally {
      state.running = false;
    }
  };
  const refresh = async () => {
    try {
      const r = await refreshLeads(deps);
      if (r.purged || r.paid || r.planned) deps.log.info(r, 'lead follow-up refreshed');
    } catch (err) {
      deps.log.error({ err }, 'lead follow-up refresh failed');
    }
  };
  const timers = [
    setInterval(() => void send(), 60_000),
    setInterval(() => void refresh(), 5 * 60_000),
  ];
  void refresh();
  return {
    kick: () => void send(),
    stop: () => {
      timers.forEach(clearInterval);
    },
  };
}
