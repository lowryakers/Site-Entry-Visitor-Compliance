// Subscription state, checkout, and applying Stripe's webhook events.
import type { BillingState, Language, Plan, SubscriptionStatus } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { EXPORT_WINDOW_DAYS, REASONS_WITH_NOTE, type RetentionReason } from '@app/shared/retention';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest } from '../http/http-error.ts';
import { discountColumns, discountState, type DiscountFacts } from './discounts.ts';
import { PlanEndedError, type BillingEvent, type BillingProvider } from './provider.ts';
import { couponFor, type RetentionCoupons } from './retention.ts';

/**
 * Statuses in which visitors can sign in. past_due is included on purpose: while
 * Stripe retries a failed card, nobody is locked out at the gate.
 */
const LIVE: ReadonlySet<SubscriptionStatus> = new Set(['trialing', 'active', 'past_due']);

export const isLive = (status: SubscriptionStatus | null) => status !== null && LIVE.has(status);

export async function billingState(tx: TenantTx, enabled: boolean): Promise<BillingState> {
  const sub = await tx
    .selectFrom('subscriptions')
    .select([
      'status',
      'plan',
      'unit_amount_cents',
      'trial_end',
      'current_period_end',
      'cancel_at_period_end',
      'cancel_at',
      'ended_at',
      'discount_name',
      'discount_percent_off',
      'discount_amount_off_cents',
      'discount_duration',
      'discount_ends_at',
    ])
    .executeTakeFirst();
  const status = (sub?.status ?? null) as SubscriptionStatus | null;
  return {
    enabled,
    status,
    plan: (sub?.plan ?? null) as Plan | null,
    // The site's own price: an earlier price stays (decision 0067).
    priceCents: sub?.unit_amount_cents ?? null,
    trialEnd: sub?.trial_end?.toISOString() ?? null,
    currentPeriodEnd: sub?.current_period_end?.toISOString() ?? null,
    cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
    cancelAt: sub?.cancel_at?.toISOString() ?? null,
    // A promotion code or coupon (decision 0104), only while the plan runs.
    discount: sub && isLive(status) ? discountState(sub, new Date()) : null,
    qrActive: !enabled || isLive(status),
    trialAvailable: !sub,
    // The site's data is deleted 30 days after the subscription ends (decision 0021).
    deletesOn: sub?.ended_at
      ? new Date(sub.ended_at.getTime() + EXPORT_WINDOW_DAYS * 86_400_000).toISOString()
      : null,
  };
}

export async function startCheckout(
  tx: TenantTx,
  provider: BillingProvider,
  input: { orgId: string; userId: string; plan: Plan; language: Language; publicUrl: string },
): Promise<string> {
  // The demo site (decision 0049) has no staff, and is never billed.
  const org = await tx.selectFrom('organizations').select('is_demo').executeTakeFirst();
  if (org?.is_demo) throw badRequest('The demo site is not billed.');
  const sub = await tx.selectFrom('subscriptions').select('status').executeTakeFirst();
  if (sub && isLive(sub.status as SubscriptionStatus)) {
    throw badRequest('This site already has a subscription. Use “Manage billing” to change it.');
  }
  const user = await tx
    .selectFrom('users')
    .select('email')
    .where('id', '=', input.userId)
    .executeTakeFirstOrThrow();
  const locations = await tx
    .selectFrom('locations')
    .select(sql<number>`count(*)::int`.as('n'))
    .executeTakeFirstOrThrow();
  return provider.createCheckout({
    orgId: input.orgId,
    email: user.email,
    plan: input.plan,
    language: input.language,
    quantity: Math.max(1, locations.n),
    // One free trial per site: a site that has had a subscription pays from the start.
    withTrial: !sub,
    successUrl: new URL('/app/billing?started=1', input.publicUrl).toString(),
    cancelUrl: new URL('/app/billing', input.publicUrl).toString(),
  });
}

export async function portalUrl(
  tx: TenantTx,
  provider: BillingProvider,
  publicUrl: string,
): Promise<string> {
  const sub = await tx.selectFrom('subscriptions').select('stripe_customer_id').executeTakeFirst();
  if (!sub) throw badRequest('There is no subscription to manage yet.');
  // Without Stripe's own Cancel (decision 0041); null when it cannot be had.
  const configuration = await provider.manageConfigurationId();
  return provider.createPortal({
    customerId: sub.stripe_customer_id,
    // Stripe's "Return to Entrisa" link: Billing then says where the plan stands.
    returnUrl: new URL('/app/billing?returned=portal', publicUrl).toString(),
    ...(configuration ? { configuration } : {}),
  });
}

/**
 * "Keep my plan": takes a scheduled cancellation off the site's subscription in
 * Stripe (decision 0041). Only for a live plan that is set to end. The local row
 * is not written here: Stripe's webhook updates it, and Billing reads it again.
 */
export async function resumePlan(
  tx: TenantTx,
  provider: BillingProvider,
  actor: { orgId: string; userId: string },
): Promise<void> {
  const sub = await tx
    .selectFrom('subscriptions')
    .select(['stripe_subscription_id', 'status', 'cancel_at_period_end'])
    .executeTakeFirst();
  if (!sub || !isLive(sub.status as SubscriptionStatus))
    throw badRequest('There is no plan to keep.');
  if (!sub.cancel_at_period_end) throw badRequest('This plan is not set to end.');
  let changed: boolean;
  try {
    changed = await provider.resumeSubscription(sub.stripe_subscription_id);
  } catch (err) {
    if (err instanceof PlanEndedError) throw badRequest('This plan has ended.');
    throw err;
  }
  // Recorded only when Stripe changed something: a repeat click writes nothing.
  if (!changed) return;
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'billing.resumed',
      subject_type: 'subscription',
      subject_id: sub.stripe_subscription_id,
    })
    .execute();
}

/** What cancelling needs to know about the request and who sent it. */
export interface CancelContext {
  orgId: string;
  userId: string;
  /** None when the owner chose "Skip and cancel" (decision 0069). */
  reason?: RetentionReason | undefined;
  note?: string | undefined;
  coupons: RetentionCoupons;
  log: { warn: (data: object, message: string) => void };
}

/**
 * Opens Stripe's portal straight on cancelling the site's subscription, and
 * brings the owner back to Billing when they are done. Only while the
 * subscription is live and not already set to end. Saves the owner's reason,
 * and asks Stripe's cancel page to offer the coupon that fits it, if any
 * (decision 0038). Cancelling always works: if Stripe refuses the coupon, the
 * page is asked for again without it. With no reason ("Skip and cancel",
 * decision 0069) there is no offer and no retention row; the audit log still
 * records that cancelling started.
 */
export async function cancelPortalUrl(
  tx: TenantTx,
  provider: BillingProvider,
  publicUrl: string,
  ctx: CancelContext,
): Promise<{ url: string; feedbackQueued: boolean }> {
  // One coupon offer per site in any 12 months (decision 0038), even when two
  // tabs cancel at once: attempts from one site take turns, so each sees the
  // row the one before it saved. Released when this transaction ends.
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'retention:' + ctx.orgId}, 0))`.execute(
    tx,
  );
  const sub = await tx
    .selectFrom('subscriptions')
    .select([
      'stripe_customer_id',
      'stripe_subscription_id',
      'status',
      'plan',
      'cancel_at_period_end',
    ])
    .executeTakeFirst();
  if (!sub || !isLive(sub.status as SubscriptionStatus))
    throw badRequest('There is no plan to cancel.');
  if (sub.cancel_at_period_end) throw badRequest('This plan is already set to end.');
  const status = sub.status as SubscriptionStatus;
  const plan = (sub.plan ?? null) as Plan | null;

  const shown = await tx
    .selectFrom('retention_events')
    .select('id')
    .where('coupon', 'is not', null)
    .where('created_at', '>', sql<Date>`now() - interval '12 months'`)
    .executeTakeFirst();
  const reason = ctx.reason;
  const facts = reason && {
    reason,
    plan,
    status,
    shownInLast12Months: shown !== undefined,
    coupons: ctx.coupons,
  };
  // Stripe is read only when a coupon could be offered at all.
  let coupon = facts ? couponFor({ ...facts, hasDiscount: false }) : null;
  if (facts && coupon) {
    const hasDiscount = await provider
      .subscriptionHasDiscount(sub.stripe_subscription_id)
      .catch(() => true);
    coupon = couponFor({ ...facts, hasDiscount });
  }

  const portal = (retentionCoupon: string | null) =>
    provider.createPortal({
      customerId: sub.stripe_customer_id,
      returnUrl: new URL('/app/billing', publicUrl).toString(),
      flow: {
        type: 'cancel',
        subscriptionId: sub.stripe_subscription_id,
        returnUrl: new URL('/app/billing?cancelled=1', publicUrl).toString(),
        ...(retentionCoupon ? { retentionCoupon } : {}),
      },
    });
  let url: string;
  try {
    url = await portal(coupon);
  } catch (err) {
    if (!coupon) throw err;
    // An unknown or retired coupon: cancel without the offer. The reason and
    // Stripe's message only; never keys, customer ids or the response body.
    ctx.log.warn(
      { reason, error: (err as Error).message.slice(0, 200) },
      'retention coupon refused; cancelling without it',
    );
    coupon = null;
    url = await portal(null);
  }

  const note =
    reason && REASONS_WITH_NOTE.includes(reason) && ctx.note && ctx.note.trim() !== ''
      ? ctx.note.trim()
      : null;
  if (reason)
    await tx
      .insertInto('retention_events')
      .values({
        org_id: ctx.orgId,
        reason,
        note,
        plan,
        trialing: status === 'trialing',
        coupon,
      })
      .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: ctx.orgId,
      actor_type: 'user',
      actor_id: ctx.userId,
      action: 'billing.cancel_started',
      subject_type: 'subscription',
      subject_id: sub.stripe_subscription_id,
      // No free text in the audit log.
      data: JSON.stringify({ reason: reason ?? null, couponOffered: coupon !== null }),
    })
    .execute();

  // What's missing, or where they're going: to the company's inbox, so it can be answered.
  if (note) {
    const owner = await tx
      .selectFrom('users')
      .select(['name', 'email'])
      .where('id', '=', ctx.userId)
      .executeTakeFirstOrThrow();
    const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
    await tx
      .insertInto('outbound_emails')
      .values({
        org_id: ctx.orgId,
        to_address: COMPANY.email,
        template: 'cancel_feedback',
        language: 'en',
        data: JSON.stringify({
          organizationName: org.name,
          ownerName: owner.name,
          ownerEmail: owner.email,
          plan,
          reason,
          text: note,
        }),
      })
      .execute();
  }
  return { url, feedbackQueued: note !== null };
}

/**
 * Applies one verified webhook event. Idempotent (an event already recorded is
 * skipped) and order-safe (an event older than the stored state is ignored).
 */
const ENDED = new Set(['canceled', 'incomplete_expired']);
/** Days a cancelled site can still sign in and export before its data is deleted. */
export { EXPORT_WINDOW_DAYS };

export async function applyBillingEvent(
  db: Database,
  event: BillingEvent,
  /** The subscription's discount as Stripe reports it (decision 0104); null when it has none. */
  discount: DiscountFacts | null = null,
): Promise<'applied' | 'duplicate' | 'stale' | 'ignored'> {
  const snapshot = event.subscription;
  if (!snapshot) return 'ignored';
  return withTenant(db, snapshot.orgId, async (tx) => {
    // A site that no longer exists (or a test subscription made outside the
    // app): acknowledged, so Stripe does not retry it for days.
    if (!(await tx.selectFrom('organizations').select('id').executeTakeFirst())) return 'ignored';
    const recorded = await tx
      .insertInto('billing_events')
      .values({ org_id: snapshot.orgId, stripe_event_id: event.id, type: event.type })
      .onConflict((oc) => oc.column('stripe_event_id').doNothing())
      .returning('stripe_event_id')
      .executeTakeFirst();
    if (!recorded) return 'duplicate';

    // Another subscription's bad news (an old trial ending, a duplicate checkout
    // going unpaid or paused) must not switch off the one the site runs on. An
    // event for a different subscription that is not live is ignored when the
    // stored one is live, or when it is an ending and the stored one has not
    // ended. A new live subscription still replaces the stored one, and events
    // for the stored subscription itself apply as always. The event stays
    // recorded in billing_events.
    const current = await tx
      .selectFrom('subscriptions')
      .select(['stripe_subscription_id', 'status'])
      .executeTakeFirst();
    const currentStatus = (current?.status ?? null) as SubscriptionStatus | null;
    if (
      current &&
      current.stripe_subscription_id !== snapshot.subscriptionId &&
      !isLive(snapshot.status) &&
      (isLive(currentStatus) || (!ENDED.has(current.status) && ENDED.has(snapshot.status)))
    ) {
      await tx
        .insertInto('audit_log')
        .values({
          org_id: snapshot.orgId,
          actor_type: 'system',
          action: 'billing.ended_event_ignored',
          subject_type: 'subscription',
          subject_id: snapshot.subscriptionId,
          data: JSON.stringify({
            event: event.type,
            status: snapshot.status,
            reason: ENDED.has(snapshot.status)
              ? 'ignored ended event for other subscription'
              : 'ignored non-live event for other subscription',
            stored: current.status,
            current: current.stripe_subscription_id,
          }),
        })
        .execute();
      return 'stale';
    }

    const values = {
      org_id: snapshot.orgId,
      stripe_customer_id: snapshot.customerId,
      stripe_subscription_id: snapshot.subscriptionId,
      status: snapshot.status,
      plan: snapshot.plan,
      unit_amount_cents: snapshot.unitAmountCents,
      quantity: snapshot.quantity,
      trial_end: snapshot.trialEnd,
      current_period_end: snapshot.currentPeriodEnd,
      cancel_at_period_end: snapshot.cancelAtPeriodEnd,
      cancel_at: snapshot.cancelAt,
      // Under the same last_event_at guard as the rest: an older event never revives one.
      ...discountColumns(discount),
      last_event_at: event.created,
      updated_at: new Date(),
      // When it ended, for the 30-day export window (decision 0021); cleared if it is live again.
      ended_at: ENDED.has(snapshot.status) ? event.created : null,
    };
    const written = await tx
      .insertInto('subscriptions')
      .values(values)
      .onConflict((oc) =>
        oc
          .column('org_id')
          .doUpdateSet({
            ...values,
            // When Stripe gives no amount, the stored one stays (decision 0067).
            unit_amount_cents: sql`coalesce(${snapshot.unitAmountCents}::int, subscriptions.unit_amount_cents)`,
            // The first ending stands: a later "still canceled" event does not restart the window.
            ended_at: ENDED.has(snapshot.status)
              ? sql`coalesce(subscriptions.ended_at, ${event.created})`
              : null,
          })
          .where('subscriptions.last_event_at', '<=', event.created),
      )
      .returning('org_id')
      .executeTakeFirst();
    if (!written) return 'stale';
    await tx
      .insertInto('audit_log')
      .values({
        org_id: snapshot.orgId,
        actor_type: 'system',
        action: 'billing.subscription_changed',
        subject_type: 'subscription',
        subject_id: snapshot.subscriptionId,
        data: JSON.stringify({ event: event.type, status: snapshot.status, plan: snapshot.plan }),
      })
      .execute();
    return 'applied';
  });
}
