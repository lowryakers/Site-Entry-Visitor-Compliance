// The one place that knows about Stripe. Everything else works with these
// plain shapes, so the domain code and the tests never touch Stripe itself.
import type { Language, Plan, SubscriptionStatus } from '@app/shared';
import Stripe from 'stripe';
import { chargeSentence } from './checkout-text.ts';

export interface SubscriptionSnapshot {
  orgId: string;
  customerId: string;
  subscriptionId: string;
  status: SubscriptionStatus;
  plan: Plan | null;
  quantity: number;
  trialEnd: Date | null;
  currentPeriodEnd: Date | null;
  /**
   * Whether the subscription is set to end rather than renew: Stripe's
   * cancel_at_period_end, or a cancel_at date (how a trial cancelled in the
   * portal comes through, decision 0037).
   */
  cancelAtPeriodEnd: boolean;
  /** When Stripe will end the subscription, if a cancellation is scheduled. */
  cancelAt: Date | null;
}

export interface BillingEvent {
  id: string;
  type: string;
  created: Date;
  /** Present for subscription events this product acts on. */
  subscription: SubscriptionSnapshot | null;
}

export interface CheckoutInput {
  orgId: string;
  email: string;
  plan: Plan;
  quantity: number;
  withTrial: boolean;
  successUrl: string;
  cancelUrl: string;
  /** The app's language: Stripe's page and the charge line follow it (decision 0042). */
  language: Language;
}

/** The Checkout session Stripe is asked for: kept apart so a test can read it. */
export function checkoutSessionParams(
  input: CheckoutInput,
  options: { prices: Record<Plan, string>; trialDays: number },
): Stripe.Checkout.SessionCreateParams {
  return {
    mode: 'subscription',
    line_items: [{ price: options.prices[input.plan], quantity: input.quantity }],
    payment_method_collection: 'always',
    customer_email: input.email,
    client_reference_id: input.orgId,
    metadata: { orgId: input.orgId },
    subscription_data: {
      metadata: { orgId: input.orgId },
      ...(input.withTrial ? { trial_period_days: options.trialDays } : {}),
    },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    locale: input.language,
    // Above the Subscribe button, only when a trial comes first: the card is
    // charged automatically after it, and how to cancel (decision 0042).
    ...(input.withTrial
      ? {
          custom_text: {
            submit: { message: chargeSentence(input.language, input.plan, options.trialDays) },
          },
        }
      : {}),
  };
}

export interface PortalInput {
  customerId: string;
  returnUrl: string;
  /** A portal configuration (bpc_…) to use instead of the account's default.
   * The plain "manage" portal uses one without Stripe's own Cancel; the cancel
   * flow never sets it, so it keeps the default, where cancelling is on. */
  configuration?: string;
  flow?: {
    type: 'cancel';
    subscriptionId: string;
    returnUrl: string;
    /** A coupon Stripe's cancel page offers before cancelling (decision 0038). */
    retentionCoupon?: string;
  };
}

/** The portal session Stripe is asked for: kept apart so a test can read it. */
export function portalSessionParams(input: PortalInput): Stripe.BillingPortal.SessionCreateParams {
  return {
    customer: input.customerId,
    return_url: input.returnUrl,
    ...(input.configuration ? { configuration: input.configuration } : {}),
    ...(input.flow
      ? {
          flow_data: {
            type: 'subscription_cancel',
            subscription_cancel: {
              subscription: input.flow.subscriptionId,
              ...(input.flow.retentionCoupon
                ? {
                    retention: {
                      type: 'coupon_offer' as const,
                      coupon_offer: { coupon: input.flow.retentionCoupon },
                    },
                  }
                : {}),
            },
            after_completion: {
              type: 'redirect',
              redirect: { return_url: input.flow.returnUrl },
            },
          },
        }
      : {}),
  };
}

/**
 * What takes a scheduled cancellation off a subscription ("Keep my plan",
 * decision 0041): cancel_at_period_end back to false, and cancel_at cleared
 * (Stripe's empty value) where a cancelled trial set it (decision 0037). Null
 * when nothing is scheduled, so nothing is written.
 */
export function resumeParams(sub: {
  cancel_at_period_end: boolean;
  cancel_at: number | null;
}): Stripe.SubscriptionUpdateParams | null {
  const params: Stripe.SubscriptionUpdateParams = {
    ...(sub.cancel_at_period_end ? { cancel_at_period_end: false } : {}),
    ...(sub.cancel_at !== null ? { cancel_at: '' as const } : {}),
  };
  return Object.keys(params).length > 0 ? params : null;
}

export interface BillingProvider {
  /** Returns the URL of a hosted checkout page. */
  createCheckout(input: CheckoutInput): Promise<string>;
  /**
   * Returns the URL of the hosted page where a customer manages card, plan and
   * cancellation. With a cancel flow, the page opens straight on cancelling that
   * subscription and sends the customer to the flow's return URL when done.
   */
  createPortal(input: PortalInput): Promise<string>;
  /**
   * Whether the subscription already carries a discount (read only). A failed
   * read answers true, so no coupon is offered and cancelling still works.
   */
  subscriptionHasDiscount(subscriptionId: string): Promise<boolean>;
  /** Takes a scheduled cancellation off the subscription; does nothing if none is scheduled. */
  resumeSubscription(subscriptionId: string): Promise<void>;
  /** Verifies the signature and reads the event. Throws when the signature does not match. */
  parseWebhook(rawBody: string, signature: string | undefined): BillingEvent;
}

export class WebhookSignatureError extends Error {
  override name = 'WebhookSignatureError';
}

export interface StripeOptions {
  secretKey: string;
  webhookSecret: string;
  prices: Record<Plan, string>;
  trialDays: number;
}

const SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
]);

const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

export function stripeProvider(options: StripeOptions): BillingProvider {
  const stripe = new Stripe(options.secretKey);
  const planOf = (priceId: string | undefined): Plan | null =>
    priceId === options.prices.monthly
      ? 'monthly'
      : priceId === options.prices.yearly
        ? 'yearly'
        : null;

  return {
    async createCheckout(input) {
      const session = await stripe.checkout.sessions.create(
        checkoutSessionParams(input, { prices: options.prices, trialDays: options.trialDays }),
      );
      if (!session.url) throw new Error('Stripe returned no checkout URL');
      return session.url;
    },

    async createPortal(input) {
      const session = await stripe.billingPortal.sessions.create(portalSessionParams(input));
      return session.url;
    },

    async subscriptionHasDiscount(subscriptionId) {
      try {
        const sub = await stripe.subscriptions.retrieve(subscriptionId);
        return sub.discounts.length > 0;
      } catch {
        return true;
      }
    },

    async resumeSubscription(subscriptionId) {
      const sub = await stripe.subscriptions.retrieve(subscriptionId);
      const params = resumeParams(sub);
      if (params) await stripe.subscriptions.update(subscriptionId, params);
    },

    parseWebhook(rawBody, signature) {
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(rawBody, signature ?? '', options.webhookSecret);
      } catch (err) {
        throw new WebhookSignatureError((err as Error).message);
      }
      const base = { id: event.id, type: event.type, created: new Date(event.created * 1000) };
      if (!SUBSCRIPTION_EVENTS.has(event.type)) return { ...base, subscription: null };
      const sub = event.data.object as Stripe.Subscription;
      const orgId = sub.metadata.orgId;
      if (!orgId) return { ...base, subscription: null };
      const item = sub.items.data[0];
      return {
        ...base,
        subscription: {
          orgId,
          customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
          subscriptionId: sub.id,
          status: sub.status as SubscriptionStatus,
          plan: planOf(item?.price.id),
          quantity: item?.quantity ?? 1,
          trialEnd: toDate(sub.trial_end),
          currentPeriodEnd: toDate(item?.current_period_end),
          cancelAtPeriodEnd: sub.cancel_at_period_end || sub.cancel_at !== null,
          cancelAt: toDate(sub.cancel_at),
        },
      };
    },
  };
}
