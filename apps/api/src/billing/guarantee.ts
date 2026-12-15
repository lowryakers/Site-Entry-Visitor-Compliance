// The 60-day full refund (decision 0080): an owner asks from Billing, and
// everything the organization has paid is refunded at once and the
// subscription ends. All of it is decided here, from Stripe and the
// organization's own rows: the browser sends no amount and no date.
//
// Safe to repeat: attempts for one organization take turns (an advisory lock
// held for the whole attempt), each step is written down as it happens in
// guarantee_refund_events (rows added, never edited), each Stripe refund has
// its own idempotency key, and what to refund is worked out again from
// Stripe's own record of what is already refunded. A second request after a
// finished one answers with the first one's result and asks Stripe nothing.
import type { GuaranteeRefunded, GuaranteeState, Language } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { REFUND_DAYS } from '@app/shared/plans';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { EXPORT_WINDOW_DAYS } from './billing.ts';
import {
  UnrefundablePaymentError,
  type PaidInvoice,
  type PaidPayment,
} from './guarantee-stripe.ts';
import type { BillingProvider } from './provider.ts';

/** Days after the first paid charge in which the full refund can be asked for. */
export const GUARANTEE_DAYS = REFUND_DAYS;
const DAY = 86_400_000;

/** The last moment the refund can be asked for: the first paid charge plus 60 days, in UTC. */
export const refundDeadline = (firstPaidAt: Date) =>
  new Date(firstPaidAt.getTime() + GUARANTEE_DAYS * DAY);

/** Each Stripe refund's idempotency key: one per invoice (a second payment of one invoice gets -2). */
export const refundKey = (orgId: string, payment: Pick<PaidPayment, 'invoiceId' | 'index'>) =>
  `entrisa-guarantee-${orgId}-${payment.invoiceId}${payment.index > 0 ? `-${String(payment.index + 1)}` : ''}`;

/** What is left to refund of one payment. */
const remaining = (p: PaidPayment) => Math.max(0, p.amountPaidCents - p.refundedCents);

export const AUDIT = {
  requested: 'billing.guarantee_refund.requested',
  issued: 'billing.guarantee_refund.issued',
  failed: 'billing.guarantee_refund.failed',
  completed: 'billing.guarantee_refund.completed',
} as const;

interface Ledger {
  requested: boolean;
  completed: { amountCents: number; at: Date } | null;
  /** Stripe refund ids already written down. */
  recorded: Set<string>;
  /** endedAt: when the plan ended (the webhook's record), if it has. */
  subscription: { id: string; status: string; endedAt: Date | null } | null;
  subscriptionIds: string[];
  timeZone: string;
}

async function ledgerOf(tx: TenantTx): Promise<Ledger> {
  const events = await tx
    .selectFrom('guarantee_refund_events')
    .select(['kind', 'stripe_refund_id', 'amount_cents', 'created_at'])
    .execute();
  const completed = events.find((e) => e.kind === 'completed');
  const sub = await tx
    .selectFrom('subscriptions')
    .select(['stripe_subscription_id', 'status', 'ended_at'])
    .executeTakeFirst();
  // Every subscription the organization has had: a site that cancelled and
  // subscribed again has paid on more than one, and "first paid charge" and
  // "everything paid" cover them all. The webhook writes each one it applies
  // to the audit log.
  const earlier = await tx
    .selectFrom('audit_log')
    .select('subject_id')
    .distinct()
    .where('subject_type', '=', 'subscription')
    .where('action', '=', 'billing.subscription_changed')
    .where('subject_id', 'is not', null)
    .execute();
  // The site's time zone, for the dates shown: its first location's.
  const location = await tx
    .selectFrom('locations')
    .select('timezone')
    .orderBy('created_at')
    .orderBy('id')
    .executeTakeFirst();
  return {
    requested: events.some((e) => e.kind === 'requested'),
    completed: completed
      ? { amountCents: completed.amount_cents ?? 0, at: completed.created_at }
      : null,
    recorded: new Set(
      events.filter((e) => e.kind === 'refunded').flatMap((e) => e.stripe_refund_id ?? []),
    ),
    subscription: sub
      ? { id: sub.stripe_subscription_id, status: sub.status, endedAt: sub.ended_at }
      : null,
    subscriptionIds: [
      ...new Set([
        ...(sub ? [sub.stripe_subscription_id] : []),
        ...earlier.flatMap((e) => e.subject_id ?? []),
      ]),
    ],
    timeZone: location?.timezone ?? 'UTC',
  };
}

/**
 * How long records stay downloadable: 30 days after the plan ends (decision
 * 0021). A plan that has already ended keeps its own date; otherwise it ends
 * now, with the refund.
 */
const recordsUntil = (ledger: Pick<Ledger, 'subscription'>, endsAt: Date) =>
  new Date((ledger.subscription?.endedAt ?? endsAt).getTime() + EXPORT_WINDOW_DAYS * DAY);

/** Whether the window is open: at or before the deadline, to the millisecond. */
const inWindow = (invoices: readonly PaidInvoice[], now: Date) => {
  const first = invoices[0];
  return first !== undefined && now.getTime() <= refundDeadline(first.paidAt).getTime();
};

/** What Billing shows the owner: the refund line and its amount, or nothing. */
export async function guaranteeState(
  db: Database,
  provider: BillingProvider,
  orgId: string,
  now: Date,
): Promise<GuaranteeState> {
  const ledger = await withTenant(db, orgId, ledgerOf);
  if (ledger.completed || !ledger.subscription) return { state: 'none' };
  const invoices = await provider.paidInvoices(ledger.subscriptionIds);
  const first = invoices[0];
  if (!first) return { state: 'none' };
  // A request made inside the window that did not finish can always be finished.
  if (!ledger.requested && !inWindow(invoices, now)) return { state: 'none' };
  const payments = await provider.paidPayments(
    orgId,
    invoices.map((i) => i.invoiceId),
  );
  const amountCents = payments.reduce(
    (sum, p) => sum + remaining(p) + p.guaranteeRefunds.reduce((s, r) => s + r.amountCents, 0),
    0,
  );
  if (amountCents <= 0) return { state: 'none' };
  return {
    state: 'eligible',
    refundBy: refundDeadline(first.paidAt).toISOString(),
    amountCents,
    recordsUntil: recordsUntil(ledger, now).toISOString(),
    timeZone: ledger.timeZone,
  };
}

/** A Stripe error's code (or type), never its message: messages can carry key fragments. */
const errorCode = (err: unknown): string => {
  const e = err as { code?: unknown; type?: unknown };
  const code = typeof e.code === 'string' ? e.code : typeof e.type === 'string' ? e.type : 'error';
  return code.slice(0, 100);
};

export interface RefundActor {
  orgId: string;
  userId: string;
  /** The owner's email is written in this language. */
  language: Language;
}

/**
 * Refunds everything the organization has paid and ends its subscription now.
 * Throws 400 when there is nothing to refund or the 60 days have passed (and
 * no earlier request is waiting to be finished). A Stripe failure is written
 * down and thrown; asking again carries on where it stopped.
 */
export async function requestGuaranteeRefund(
  db: Database,
  provider: BillingProvider,
  actor: RefundActor,
  now: Date,
): Promise<GuaranteeRefunded> {
  // One connection for the whole attempt, holding a lock other attempts for
  // this organization wait on. Each step below commits on its own, so what
  // happened in Stripe is written down even if a later step fails.
  return db.connection().execute(async (conn) => {
    const key = `guarantee:${actor.orgId}`;
    await sql`SELECT pg_advisory_lock(hashtextextended(${key}, 0))`.execute(conn);
    try {
      return await refundHoldingLock(conn, provider, actor, now);
    } finally {
      await sql`SELECT pg_advisory_unlock(hashtextextended(${key}, 0))`.execute(conn);
    }
  });
}

async function refundHoldingLock(
  conn: Database,
  provider: BillingProvider,
  actor: RefundActor,
  now: Date,
): Promise<GuaranteeRefunded> {
  const { orgId, userId } = actor;
  const tenant = <T>(work: (tx: TenantTx) => Promise<T>) => withTenant(conn, orgId, work);
  const ledger = await tenant(ledgerOf);
  // Done before: the same answer, and Stripe is not asked anything.
  if (ledger.completed)
    return {
      amountCents: ledger.completed.amountCents,
      refundedAt: ledger.completed.at.toISOString(),
      recordsUntil: recordsUntil(ledger, ledger.completed.at).toISOString(),
      timeZone: ledger.timeZone,
    };
  const sub = ledger.subscription;
  if (!sub) throw badRequest('There is no paid plan to refund.');

  const audit = (tx: TenantTx, action: string, data: object) =>
    tx
      .insertInto('audit_log')
      .values({
        org_id: orgId,
        actor_type: 'user',
        actor_id: userId,
        action,
        subject_type: 'subscription',
        subject_id: sub.id,
        data: JSON.stringify(data),
      })
      .execute();
  const failed = async (
    step: 'read' | 'refund' | 'cancel',
    err: unknown,
    invoiceId?: string,
  ): Promise<never> => {
    const code = err instanceof UnrefundablePaymentError ? err.code : errorCode(err);
    await tenant(async (tx) => {
      await tx
        .insertInto('guarantee_refund_events')
        .values({
          org_id: orgId,
          kind: 'failed',
          invoice_id: invoiceId ?? null,
          error_code: `${step}:${code}`.slice(0, 100),
        })
        .execute();
      await audit(tx, AUDIT.failed, { step, code, ...(invoiceId ? { invoiceId } : {}) });
    });
    if (err instanceof UnrefundablePaymentError)
      throw new HttpError(
        502,
        'billing_unavailable',
        `This payment cannot be refunded here. Email ${COMPANY.email} and we will refund it.`,
      );
    throw err;
  };

  const invoices = await provider.paidInvoices(ledger.subscriptionIds);
  if (invoices.length === 0) throw badRequest('There is no paid charge to refund.');
  if (!ledger.requested && !inWindow(invoices, now))
    throw badRequest(
      `The ${String(GUARANTEE_DAYS)} days for a full refund have passed. Email ${COMPANY.email} if you think this is a mistake.`,
    );
  let payments: PaidPayment[];
  try {
    payments = await provider.paidPayments(
      orgId,
      invoices.map((i) => i.invoiceId),
    );
  } catch (err) {
    if (!ledger.requested) throw err;
    return failed('read', err);
  }

  if (!ledger.requested) {
    const total = payments.reduce((s, p) => s + remaining(p), 0);
    if (total <= 0) throw badRequest('There is nothing left to refund.');
    await tenant(async (tx) => {
      await tx
        .insertInto('guarantee_refund_events')
        .values({ org_id: orgId, kind: 'requested', amount_cents: total })
        .execute();
      await audit(tx, AUDIT.requested, {
        amountCents: total,
        refundBy: refundDeadline(invoices[0]?.paidAt ?? now).toISOString(),
      });
    });
  }

  const issued = (invoiceId: string, refund: { refundId: string; amountCents: number }) =>
    tenant(async (tx) => {
      const row = await tx
        .insertInto('guarantee_refund_events')
        .values({
          org_id: orgId,
          kind: 'refunded',
          invoice_id: invoiceId,
          stripe_refund_id: refund.refundId,
          amount_cents: refund.amountCents,
        })
        .onConflict((oc) =>
          oc.column('stripe_refund_id').where('kind', '=', 'refunded').doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (row)
        await audit(tx, AUDIT.issued, {
          invoiceId,
          refundId: refund.refundId,
          amountCents: refund.amountCents,
        });
      ledger.recorded.add(refund.refundId);
    });

  for (const payment of payments) {
    // A refund an earlier attempt made in Stripe but did not get to write down.
    for (const earlier of payment.guaranteeRefunds)
      if (!ledger.recorded.has(earlier.refundId)) await issued(payment.invoiceId, earlier);
    const amountCents = remaining(payment);
    if (amountCents <= 0) continue;
    let refund: { refundId: string; amountCents: number };
    try {
      refund = await provider.refundPayment({
        orgId,
        invoiceId: payment.invoiceId,
        target: payment.target,
        amountCents,
        idempotencyKey: refundKey(orgId, payment),
      });
    } catch (err) {
      return failed('refund', err, payment.invoiceId);
    }
    await issued(payment.invoiceId, refund);
  }

  try {
    await provider.cancelSubscriptionNow(sub.id);
  } catch (err) {
    return failed('cancel', err);
  }

  return tenant(async (tx) => {
    const refunded = await tx
      .selectFrom('guarantee_refund_events')
      .select(sql<number>`coalesce(sum(amount_cents), 0)::int`.as('total'))
      .where('kind', '=', 'refunded')
      .executeTakeFirstOrThrow();
    const done = await tx
      .insertInto('guarantee_refund_events')
      .values({ org_id: orgId, kind: 'completed', amount_cents: refunded.total })
      .returning('created_at')
      .executeTakeFirstOrThrow();
    await audit(tx, AUDIT.completed, { amountCents: refunded.total });
    const owner = await tx
      .selectFrom('users')
      .select(['name', 'email'])
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
    const until = recordsUntil(ledger, done.created_at);
    // The amount and the dates; never card details.
    const data = {
      organizationName: org.name,
      amountCents: refunded.total,
      refundedAt: done.created_at.toISOString(),
      recordsUntil: until.toISOString(),
      timeZone: ledger.timeZone,
    };
    await tx
      .insertInto('outbound_emails')
      .values([
        {
          org_id: orgId,
          to_address: owner.email,
          template: 'guarantee_refunded',
          language: actor.language,
          data: JSON.stringify(data),
        },
        {
          org_id: orgId,
          to_address: COMPANY.email,
          template: 'guarantee_refund_notice',
          language: 'en',
          data: JSON.stringify({ ...data, ownerName: owner.name, ownerEmail: owner.email }),
        },
      ])
      .execute();
    return {
      amountCents: refunded.total,
      refundedAt: done.created_at.toISOString(),
      recordsUntil: until.toISOString(),
      timeZone: ledger.timeZone,
    };
  });
}
