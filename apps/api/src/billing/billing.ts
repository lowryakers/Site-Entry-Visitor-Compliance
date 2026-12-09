// Subscription state, checkout, and applying Stripe's webhook events.
import type { BillingState, Plan, SubscriptionStatus } from '@app/shared';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest } from '../http/http-error.ts';
import type { BillingEvent, BillingProvider } from './provider.ts';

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
      'trial_end',
      'current_period_end',
      'cancel_at_period_end',
      'cancel_at',
      'ended_at',
    ])
    .executeTakeFirst();
  const status = (sub?.status ?? null) as SubscriptionStatus | null;
  return {
    enabled,
    status,
    plan: (sub?.plan ?? null) as Plan | null,
    trialEnd: sub?.trial_end?.toISOString() ?? null,
    currentPeriodEnd: sub?.current_period_end?.toISOString() ?? null,
    cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
    cancelAt: sub?.cancel_at?.toISOString() ?? null,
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
  input: { orgId: string; userId: string; plan: Plan; publicUrl: string },
): Promise<string> {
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
  return provider.createPortal({
    customerId: sub.stripe_customer_id,
    returnUrl: new URL('/app/billing', publicUrl).toString(),
  });
}

/**
 * Opens Stripe's portal straight on cancelling the site's subscription, and
 * brings the owner back to Billing when they are done. Only while the
 * subscription is live and not already set to end.
 */
export async function cancelPortalUrl(
  tx: TenantTx,
  provider: BillingProvider,
  publicUrl: string,
): Promise<string> {
  const sub = await tx
    .selectFrom('subscriptions')
    .select(['stripe_customer_id', 'stripe_subscription_id', 'status', 'cancel_at_period_end'])
    .executeTakeFirst();
  if (!sub || !isLive(sub.status as SubscriptionStatus))
    throw badRequest('There is no plan to cancel.');
  if (sub.cancel_at_period_end) throw badRequest('This plan is already set to end.');
  return provider.createPortal({
    customerId: sub.stripe_customer_id,
    returnUrl: new URL('/app/billing', publicUrl).toString(),
    flow: {
      type: 'cancel',
      subscriptionId: sub.stripe_subscription_id,
      returnUrl: new URL('/app/billing?cancelled=1', publicUrl).toString(),
    },
  });
}

/**
 * Applies one verified webhook event. Idempotent (an event already recorded is
 * skipped) and order-safe (an event older than the stored state is ignored).
 */
const ENDED = new Set(['canceled', 'incomplete_expired']);
/** Days a cancelled site can still sign in and export before its data is deleted. */
export const EXPORT_WINDOW_DAYS = 30;

export async function applyBillingEvent(
  db: Database,
  event: BillingEvent,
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
      quantity: snapshot.quantity,
      trial_end: snapshot.trialEnd,
      current_period_end: snapshot.currentPeriodEnd,
      cancel_at_period_end: snapshot.cancelAtPeriodEnd,
      cancel_at: snapshot.cancelAt,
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
