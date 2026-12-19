// The one place that knows about Stripe. Everything else works with these
// plain shapes, so the domain code and the tests never touch Stripe itself.
import type { Language, Plan, SubscriptionStatus } from '@app/shared';
import Stripe from 'stripe';
import { manageConfigurationResolver } from './portal-config.ts';
import { chargeSentence } from './checkout-text.ts';
import { priceResolver, type CurrentPrices, type PricesClient } from './prices.ts';
import type { CouponFacts } from './retention.ts';
import { discountWith, type DiscountFacts } from './discounts.ts';
import {
  cancelNowWith,
  paidInvoicesFrom,
  paidPaymentsFrom,
  refundWith,
  type GuaranteeRefundInput,
  type PaidInvoice,
  type PaidPayment,
} from './guarantee-stripe.ts';
import {
  cardFingerprintWith,
  creditBalanceWith,
  reverseCreditWith,
  unusedCreditWith,
  type BalanceTransaction,
  type BalanceTransactionInput,
} from './referral-stripe.ts';

export interface SubscriptionSnapshot {
  orgId: string;
  customerId: string;
  subscriptionId: string;
  status: SubscriptionStatus;
  /** From the price's billing interval ('month', 'year'); null for a price with none. */
  plan: Plan | null;
  /**
   * What the subscription is charged per location, in cents (Stripe's
   * unit_amount). A site that subscribed at an earlier price keeps it
   * (decision 0067). Null when Stripe gave none: the stored amount stays.
   */
  unitAmountCents: number | null;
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
  /** Whether the event lists a discount: its facts are read from Stripe (decision 0104). */
  hasDiscount: boolean;
}

export interface BillingEvent {
  id: string;
  type: string;
  created: Date;
  /** Present for subscription events this product acts on. */
  subscription: SubscriptionSnapshot | null;
  /** Present for invoice.paid on a site's subscription (referral credits, decision 0098). */
  invoice?: PaidInvoiceEvent | null;
}

/** invoice.paid, as referral credits read it (decision 0098). */
export interface PaidInvoiceEvent {
  orgId: string;
  invoiceId: string;
  subscriptionId: string;
  customerId: string;
  /** Stripe's amount_paid: 0 for the trial's invoice and one paid wholly by credit. */
  amountPaidCents: number;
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
  options: { prices: CurrentPrices; trialDays: number },
): Stripe.Checkout.SessionCreateParams {
  return {
    mode: 'subscription',
    line_items: [{ price: options.prices[input.plan].id, quantity: input.quantity }],
    payment_method_collection: 'always',
    // Stripe's "Add promotion code" field, on monthly Checkout only: pilot and
    // deal codes Lowry makes in Stripe (decision 0104). A coupon cannot be
    // limited to one of the two prices (they share a product), and a months-long
    // code would take a whole yearly invoice, so yearly takes no code.
    ...(input.plan === 'monthly' ? { allow_promotion_codes: true } : {}),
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
    // Stripe's Managed Payments refuses custom_text (the charge line below).
    // Live has it off by default; test mode has it on, so it is turned off per
    // session. Harmless where it is already off.
    managed_payments: { enabled: false },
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
   * The plain "manage" portal uses one without Stripe's own Cancel. Ignored
   * with a cancel flow, which always keeps the default, where cancelling is on. */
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
    ...(input.configuration && !input.flow ? { configuration: input.configuration } : {}),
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

/** "Keep my plan" on a subscription Stripe has already ended. */
export class PlanEndedError extends Error {
  override name = 'PlanEndedError';
}

const ENDED: ReadonlySet<string> = new Set(['canceled', 'incomplete_expired']);

const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

/**
 * Takes a scheduled cancellation off: reads the subscription, refuses one that
 * has ended, and writes only when something is scheduled. True when Stripe
 * changed something.
 */
export async function resumeWith(
  subscriptions: {
    retrieve(id: string): PromiseLike<{
      status: string;
      cancel_at_period_end: boolean;
      cancel_at: number | null;
    }>;
    update(id: string, params: Stripe.SubscriptionUpdateParams): PromiseLike<unknown>;
  },
  subscriptionId: string,
): Promise<boolean> {
  const sub = await subscriptions.retrieve(subscriptionId);
  if (ENDED.has(sub.status)) throw new PlanEndedError('This plan has ended.');
  const params = resumeParams(sub);
  if (!params) return false;
  await subscriptions.update(subscriptionId, params);
  return true;
}

/**
 * What a live subscription looks like in Stripe now, and what Stripe would add
 * to its next invoice for the rest of the period at a new quantity (decision
 * 0095). Read only: nothing is changed.
 */
export interface QuantityPreview {
  status: SubscriptionStatus;
  plan: Plan | null;
  /** Per location, as charged on the subscription (an earlier price stays, decision 0067). */
  unitAmountCents: number | null;
  /** The quantity Stripe has now. */
  quantity: number;
  /** The sum of the preview's proration lines, in cents: Stripe's figure, never ours. */
  prorationCents: number;
  trialEnd: Date | null;
  currentPeriodEnd: Date | null;
  /** When the plan ends, if it is set to: cancel_at, or the period's end with cancel_at_period_end. */
  endsAt: Date | null;
}

export interface QuantityInput {
  subscriptionId: string;
  /** The site's number of locations. */
  quantity: number;
  /** Stripe's idempotency key: a retry of the same add never changes the plan twice. */
  idempotencyKey: string;
}

/**
 * The only change to a subscription's items the app makes (decision 0095): the
 * quantity of its one existing item, with Stripe's default prorations. Never a
 * price, so what a site pays per location stays as it is (decision 0067).
 */
export function quantityParams(itemId: string, quantity: number): Stripe.SubscriptionUpdateParams {
  return { items: [{ id: itemId, quantity }], proration_behavior: 'create_prorations' };
}

interface SubscriptionItemShape {
  id: string;
  quantity?: number | undefined;
  current_period_end?: number;
  price: { unit_amount: number | null; recurring: { interval: string } | null };
}
interface SubscriptionShape {
  id: string;
  status: string;
  customer: string | { id: string };
  trial_end: number | null;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  items: { data: SubscriptionItemShape[] };
}

/** The one item a site's subscription is charged by. Any other shape is refused, never guessed at. */
function onlyItem(sub: SubscriptionShape): SubscriptionItemShape {
  const [item, ...more] = sub.items.data;
  if (!item || more.length > 0)
    throw new Error(`subscription ${sub.id} has ${String(sub.items.data.length)} items, not 1`);
  return item;
}

/**
 * Sets the subscription's quantity to the site's number of locations. Refuses
 * one that has ended; writes nothing when Stripe already has that quantity.
 * True when Stripe changed something.
 */
export async function setQuantityWith(
  subscriptions: {
    retrieve(id: string): PromiseLike<SubscriptionShape>;
    update(
      id: string,
      params: Stripe.SubscriptionUpdateParams,
      options: { idempotencyKey: string },
    ): PromiseLike<unknown>;
  },
  input: QuantityInput,
): Promise<boolean> {
  const sub = await subscriptions.retrieve(input.subscriptionId);
  if (ENDED.has(sub.status)) throw new PlanEndedError('This plan has ended.');
  const item = onlyItem(sub);
  if (item.quantity === input.quantity) return false;
  const params = quantityParams(item.id, input.quantity);
  await subscriptions.update(input.subscriptionId, params, {
    idempotencyKey: input.idempotencyKey,
  });
  return true;
}

interface PreviewLine {
  amount: number;
  parent?: {
    subscription_item_details?: { proration: boolean } | null;
    invoice_item_details?: { proration: boolean } | null;
  } | null;
}

/** The sum of an invoice preview's proration lines, in cents. */
export function prorationOf(lines: readonly PreviewLine[]): number {
  return lines
    .filter(
      (l) =>
        l.parent?.subscription_item_details?.proration === true ||
        l.parent?.invoice_item_details?.proration === true,
    )
    .reduce((sum, l) => sum + l.amount, 0);
}

/** Asks Stripe for its invoice preview of the subscription at a new quantity (read only). */
export async function previewQuantityWith(
  stripe: {
    subscriptions: { retrieve(id: string): PromiseLike<SubscriptionShape> };
    invoices: {
      createPreview(
        params: Stripe.InvoiceCreatePreviewParams,
      ): PromiseLike<{ lines: { data: PreviewLine[]; has_more: boolean } }>;
    };
  },
  subscriptionId: string,
  quantity: number,
): Promise<QuantityPreview> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  if (ENDED.has(sub.status)) throw new PlanEndedError('This plan has ended.');
  const item = onlyItem(sub);
  const invoice = await stripe.invoices.createPreview({
    customer: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    subscription: sub.id,
    subscription_details: {
      items: [{ id: item.id, quantity }],
      proration_behavior: 'create_prorations',
    },
  });
  // A preview has a handful of lines; more than a page would mean a shape this
  // product never makes, so it is refused rather than half counted.
  if (invoice.lines.has_more) throw new Error(`preview for ${sub.id} has more than one page`);
  const periodEnd = toDate(item.current_period_end);
  return {
    status: sub.status as SubscriptionStatus,
    plan: planOfPrice(item.price),
    unitAmountCents: item.price.unit_amount,
    quantity: item.quantity ?? 1,
    prorationCents: prorationOf(invoice.lines.data),
    trialEnd: sub.status === 'trialing' ? toDate(sub.trial_end) : null,
    currentPeriodEnd: periodEnd,
    endsAt: toDate(sub.cancel_at) ?? (sub.cancel_at_period_end ? periodEnd : null),
  };
}

export interface BillingProvider {
  /**
   * Returns the URL of a hosted checkout page. Throws when the plan's price
   * cannot be found or is not exactly PRICES (decision 0067): the route then
   * answers 502 billing_unavailable and nothing is created.
   */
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
  /**
   * The subscription's promotion code or coupon, for Billing (decision 0104),
   * or null when it has none. Read only; throws when Stripe cannot be read.
   */
  subscriptionDiscount(subscriptionId: string): Promise<DiscountFacts | null>;
  /**
   * Takes a scheduled cancellation off the subscription. True when Stripe
   * changed something; false when nothing was scheduled. Throws PlanEndedError
   * when the subscription has already ended.
   */
  resumeSubscription(subscriptionId: string): Promise<boolean>;
  /**
   * The "manage" portal configuration, without Stripe's own Cancel (decision
   * 0041), found or created by the app. Null: the account's default.
   */
  manageConfigurationId(): Promise<string | null>;
  /**
   * Whether both current prices can be charged (decision 0067). Never throws;
   * a problem is logged at error level.
   */
  checkPrices(): Promise<boolean>;
  /**
   * A coupon's facts by id (read only; decision 0038), or null when Stripe has
   * no coupon by that id. Throws on any other failure.
   */
  couponFacts(id: string): Promise<CouponFacts | null>;
  /**
   * The 60-day refund (decision 0080), read only: every paid invoice with money
   * on it across these subscriptions, oldest first. The trial's zero invoice
   * is left out.
   */
  paidInvoices(subscriptionIds: readonly string[]): Promise<PaidInvoice[]>;
  /** Each invoice's paid payments and what has been refunded of each (read only). */
  paidPayments(orgId: string, invoiceIds: readonly string[]): Promise<PaidPayment[]>;
  /** One refund, under the given idempotency key. */
  refundPayment(input: GuaranteeRefundInput): Promise<{ refundId: string; amountCents: number }>;
  /** Ends the subscription now, without proration; one already ended is left alone. */
  cancelSubscriptionNow(subscriptionId: string): Promise<void>;
  /**
   * Stripe's own figures for the subscription at a new quantity (decision
   * 0095), from its invoice preview. Read only. Throws PlanEndedError when the
   * subscription has ended.
   */
  previewQuantity(subscriptionId: string, quantity: number): Promise<QuantityPreview>;
  /**
   * Sets the subscription's quantity (the number of locations), prorated by
   * Stripe, under the given idempotency key. True when Stripe changed
   * something. Throws PlanEndedError when the subscription has ended.
   */
  setQuantity(input: QuantityInput): Promise<boolean>;
  // ── Referral credits (decision 0098) ──────────────────────────────────────
  /**
   * Adds a free month to the customer's balance: a negative balance
   * transaction under the given key. A retry, even days later, finds the
   * earlier one by its metadata and makes no second.
   */
  creditCustomerBalance(input: BalanceTransactionInput): Promise<BalanceTransaction>;
  /** Takes unused referral credit back: a positive balance transaction, under its own key. */
  reverseCustomerCredit(input: BalanceTransactionInput): Promise<BalanceTransaction>;
  /** Credit left on the customer's balance, in cents (read only). */
  unusedCredit(customerId: string): Promise<number>;
  /** The card fingerprint of the subscription's payment method, or null (read only). */
  readCardFingerprint(subscriptionId: string): Promise<string | null>;
  /** Verifies the signature and reads the event. Throws when the signature does not match. */
  parseWebhook(rawBody: string, signature: string | undefined): BillingEvent;
}

export class WebhookSignatureError extends Error {
  override name = 'WebhookSignatureError';
}

export interface StripeOptions {
  secretKey: string;
  webhookSecret: string;
  trialDays: number;
  /** STRIPE_PORTAL_CONFIGURATION_MANAGE: an optional override of the manage configuration. */
  manageConfigurationOverride?: string | null;
  /** Where a failure to find or create the manage configuration, or a bad price, is reported (error level). */
  logError: (message: string) => void;
  /** Stands in for Stripe's prices in tests; the real client otherwise. */
  pricesClient?: PricesClient;
}

/**
 * The plan a subscription is on, from its price's billing interval: never from
 * a price id, so a subscription on an earlier price (decision 0067) is read
 * the same as one on today's. A price with no recurring interval has no plan.
 */
export function planOfPrice(
  price: { recurring: { interval: string } | null } | undefined,
): Plan | null {
  const interval = price?.recurring?.interval;
  return interval === 'month' ? 'monthly' : interval === 'year' ? 'yearly' : null;
}

const SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
]);

/**
 * The invoice event referral credits listen for (decision 0098). invoice.paid
 * rather than invoice.payment_succeeded: it also fires for an invoice marked
 * paid without a charge, which amount_paid then shows as 0. The webhook
 * endpoint (test and live) must be subscribed to it.
 */
export const INVOICE_PAID = 'invoice.paid';

/** A paid invoice of a site's subscription, read from the subscription's metadata snapshot. */
export function paidInvoiceOf(
  invoice: Pick<Stripe.Invoice, 'id' | 'amount_paid' | 'customer' | 'parent'>,
): PaidInvoiceEvent | null {
  const details = invoice.parent?.subscription_details;
  const orgId = details?.metadata?.orgId;
  if (!details || !orgId || !invoice.id || !invoice.customer) return null;
  return {
    orgId,
    invoiceId: invoice.id,
    subscriptionId:
      typeof details.subscription === 'string' ? details.subscription : details.subscription.id,
    customerId: typeof invoice.customer === 'string' ? invoice.customer : invoice.customer.id,
    amountPaidCents: invoice.amount_paid,
  };
}

export function stripeProvider(options: StripeOptions): BillingProvider {
  const stripe = new Stripe(options.secretKey);
  const prices = priceResolver(options.pricesClient ?? stripe.prices, {
    logError: options.logError,
  });
  const manageConfigurationId = manageConfigurationResolver(stripe.billingPortal.configurations, {
    override: options.manageConfigurationOverride ?? null,
    logError: options.logError,
    currentPrices: () => prices.current(),
  });

  return {
    async createCheckout(input) {
      // Throws before anything is created when the price is missing or wrong.
      const current = await prices.current();
      const session = await stripe.checkout.sessions.create(
        checkoutSessionParams(input, { prices: current, trialDays: options.trialDays }),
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

    subscriptionDiscount(subscriptionId) {
      return discountWith(stripe.subscriptions, subscriptionId);
    },

    resumeSubscription(subscriptionId) {
      return resumeWith(stripe.subscriptions, subscriptionId);
    },

    manageConfigurationId,

    async checkPrices() {
      try {
        await prices.current();
        return true;
      } catch {
        return false;
      }
    },

    async couponFacts(id) {
      try {
        const c = await stripe.coupons.retrieve(id);
        return {
          valid: c.valid,
          percentOff: c.percent_off,
          duration: c.duration,
          months: c.duration_in_months,
        };
      } catch (err) {
        if ((err as { code?: string }).code === 'resource_missing') return null;
        throw err;
      }
    },

    paidInvoices(subscriptionIds) {
      return paidInvoicesFrom(stripe, subscriptionIds);
    },

    paidPayments(orgId, invoiceIds) {
      return paidPaymentsFrom(stripe, orgId, invoiceIds);
    },

    refundPayment(input) {
      return refundWith(stripe, input);
    },

    cancelSubscriptionNow(subscriptionId) {
      return cancelNowWith(stripe, subscriptionId);
    },

    previewQuantity(subscriptionId, quantity) {
      return previewQuantityWith(stripe, subscriptionId, quantity);
    },

    setQuantity(input) {
      return setQuantityWith(stripe.subscriptions, input);
    },

    creditCustomerBalance(input) {
      return creditBalanceWith(stripe, input);
    },

    reverseCustomerCredit(input) {
      return reverseCreditWith(stripe, input);
    },

    unusedCredit(customerId) {
      return unusedCreditWith(stripe, customerId);
    },

    readCardFingerprint(subscriptionId) {
      return cardFingerprintWith(stripe, subscriptionId);
    },

    parseWebhook(rawBody, signature) {
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(rawBody, signature ?? '', options.webhookSecret);
      } catch (err) {
        throw new WebhookSignatureError((err as Error).message);
      }
      const base = { id: event.id, type: event.type, created: new Date(event.created * 1000) };
      if (event.type === INVOICE_PAID)
        return { ...base, subscription: null, invoice: paidInvoiceOf(event.data.object) };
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
          plan: planOfPrice(item?.price),
          unitAmountCents: item?.price.unit_amount ?? null,
          quantity: item?.quantity ?? 1,
          trialEnd: toDate(sub.trial_end),
          currentPeriodEnd: toDate(item?.current_period_end),
          cancelAtPeriodEnd: sub.cancel_at_period_end || sub.cancel_at !== null,
          cancelAt: toDate(sub.cancel_at),
          // Ids only in an event; an event without the field has none.
          hasDiscount: ((sub.discounts as unknown[] | undefined) ?? []).length > 0,
        },
      };
    },
  };
}
