// A stand-in for Stripe: records what checkout and the portal were asked for,
// and treats a webhook as signed only when its signature is "valid".
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import type {
  BillingEvent,
  BillingProvider,
  CheckoutInput,
  PortalInput,
  QuantityInput,
  QuantityPreview,
  SubscriptionSnapshot,
} from '../../src/billing/provider.ts';
import type { Plan, SubscriptionStatus } from '@app/shared';
import { PlanEndedError, WebhookSignatureError } from '../../src/billing/provider.ts';
import type { CouponFacts } from '../../src/billing/retention.ts';
import type { DiscountFacts } from '../../src/billing/discounts.ts';
import {
  GUARANTEE_METADATA,
  type GuaranteeRefundInput,
  type PaidInvoice,
  type PaidPayment,
  type RefundTarget,
} from '../../src/billing/guarantee-stripe.ts';
import {
  REFERRAL_METADATA,
  type BalanceTransaction,
  type BalanceTransactionInput,
} from '../../src/billing/referral-stripe.ts';

/** A stand-in Stripe refund on a payment. */
export interface FakeRefund {
  id: string;
  amountCents: number;
  status: 'succeeded' | 'pending' | 'failed';
  metadata: Record<string, string>;
}
/** A stand-in paid invoice, with its payments (usually one). */
export interface FakeInvoice {
  id: string;
  paidAt: Date;
  amountPaidCents: number;
  payments: { target: RefundTarget; amountPaidCents: number; refunds: FakeRefund[] }[];
}

/** A stand-in subscription "in Stripe", for quantity changes (decision 0095). */
export interface FakeSubscription {
  status: SubscriptionStatus;
  plan: Plan;
  unitAmountCents: number;
  quantity: number;
  trialEnd: Date | null;
  currentPeriodEnd: Date | null;
  cancelAt: Date | null;
  cancelAtPeriodEnd: boolean;
}

export class FakeBilling implements BillingProvider {
  readonly checkouts: CheckoutInput[] = [];
  readonly portals: string[] = [];
  /** Every portal request as asked, cancel flow included. */
  readonly portalInputs: PortalInput[] = [];
  /** What subscriptionHasDiscount answers: true, false, or 'throw' (a failed read). */
  hasDiscount: boolean | 'throw' = false;
  /** Make a portal request carrying a retention coupon fail, as Stripe does for an unknown coupon. */
  rejectCoupons = false;
  /** How long createPortal takes to answer, as a slow Stripe would. */
  portalDelayMs = 0;
  readonly discountChecks: string[] = [];
  /** Every subscription "Keep my plan" asked Stripe to resume. */
  readonly resumes: string[] = [];

  createCheckout(input: CheckoutInput): Promise<string> {
    this.checkouts.push(input);
    return Promise.resolve(`https://checkout.example/session/${this.checkouts.length}`);
  }

  createPortal(input: PortalInput): Promise<string> {
    this.portals.push(input.customerId);
    this.portalInputs.push(input);
    if (this.rejectCoupons && input.flow?.retentionCoupon)
      return Promise.reject(new Error(`No such coupon: '${input.flow.retentionCoupon}'`));
    if (this.portalDelayMs > 0)
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve('https://billing.example/portal');
        }, this.portalDelayMs);
      });
    return Promise.resolve('https://billing.example/portal');
  }

  subscriptionHasDiscount(subscriptionId: string): Promise<boolean> {
    this.discountChecks.push(subscriptionId);
    if (this.hasDiscount === 'throw') return Promise.reject(new Error('Stripe is unreachable'));
    return Promise.resolve(this.hasDiscount);
  }

  /**
   * The discount "in Stripe" by subscription id (decision 0104), as the
   * webhook reads it when an event lists one; 'throw' is a failed read.
   */
  readonly discounts = new Map<string, DiscountFacts | 'throw'>();
  /** Every subscriptionDiscount call, in order. */
  readonly discountReads: string[] = [];

  subscriptionDiscount(subscriptionId: string): Promise<DiscountFacts | null> {
    this.discountReads.push(subscriptionId);
    const found = this.discounts.get(subscriptionId) ?? null;
    if (found === 'throw') return Promise.reject(new Error('Stripe is unreachable'));
    return Promise.resolve(found);
  }

  /** What resumeSubscription answers: true (Stripe changed something), false, or 'ended'. */
  resumeResult: boolean | 'ended' = true;

  resumeSubscription(subscriptionId: string): Promise<boolean> {
    if (this.resumeResult === 'ended')
      return Promise.reject(new PlanEndedError('This plan has ended.'));
    this.resumes.push(subscriptionId);
    return Promise.resolve(this.resumeResult);
  }

  /** The manage portal configuration (decision 0041); null stands for Stripe's default. */
  manageConfiguration: string | null = 'bpc_fake_manage';

  manageConfigurationId(): Promise<string | null> {
    return Promise.resolve(this.manageConfiguration);
  }

  /** Coupons Stripe "has", by id (decision 0038); anything else is not found. */
  coupons: Record<string, CouponFacts> = {};

  couponFacts(id: string): Promise<CouponFacts | null> {
    return Promise.resolve(this.coupons[id] ?? null);
  }

  /** What checkPrices answers (decision 0067). */
  pricesUsable = true;

  checkPrices(): Promise<boolean> {
    return Promise.resolve(this.pricesUsable);
  }

  // ── The 60-day refund (decision 0080) ─────────────────────────────────────
  /** Paid invoices "in Stripe", by subscription id. */
  readonly invoices = new Map<string, FakeInvoice[]>();
  /** Every guarantee call made to "Stripe", in order: read, refund or cancel. */
  readonly guaranteeCalls: string[] = [];
  readonly refundRequests: GuaranteeRefundInput[] = [];
  /** Subscriptions cancelled at once. */
  readonly cancelledNow: string[] = [];
  /** Refund calls Stripe refuses, by number (1-based) counted from the last failRefunds call. */
  private failing = new Set<number>();
  private failFrom = 0;
  failRefunds(calls: readonly number[]): void {
    this.failing = new Set(calls);
    this.failFrom = this.refundCount;
  }
  /** Whether cancelling fails. */
  failCancel = false;
  /** How long each refund takes, as a slow Stripe would. */
  refundDelayMs = 0;
  private refundCount = 0;
  private refundSeq = 0;
  private readonly byKey = new Map<string, { refundId: string; amountCents: number }>();

  /** Adds a paid invoice with one card payment; returns it for adjusting. */
  addInvoice(
    subscriptionId: string,
    invoice: { paidAt: Date; amountPaidCents: number; refunds?: FakeRefund[]; charge?: boolean },
  ): FakeInvoice {
    const id = `in_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const target: RefundTarget = invoice.charge
      ? { charge: `ch_${id.slice(3)}` }
      : { paymentIntent: `pi_${id.slice(3)}` };
    const made: FakeInvoice = {
      id,
      paidAt: invoice.paidAt,
      amountPaidCents: invoice.amountPaidCents,
      payments:
        invoice.amountPaidCents > 0
          ? [{ target, amountPaidCents: invoice.amountPaidCents, refunds: invoice.refunds ?? [] }]
          : [],
    };
    this.invoices.set(subscriptionId, [...(this.invoices.get(subscriptionId) ?? []), made]);
    return made;
  }

  private allInvoices(): FakeInvoice[] {
    return [...this.invoices.values()].flat();
  }

  paidInvoices(subscriptionIds: readonly string[]): Promise<PaidInvoice[]> {
    this.guaranteeCalls.push('paidInvoices');
    return Promise.resolve(
      [...new Set(subscriptionIds)]
        .flatMap((id) => this.invoices.get(id) ?? [])
        .filter((i) => i.amountPaidCents > 0)
        .map((i) => ({ invoiceId: i.id, paidAt: i.paidAt, amountPaidCents: i.amountPaidCents }))
        .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime()),
    );
  }

  paidPayments(orgId: string, invoiceIds: readonly string[]): Promise<PaidPayment[]> {
    this.guaranteeCalls.push('paidPayments');
    const all = this.allInvoices();
    return Promise.resolve(
      invoiceIds.flatMap((invoiceId) =>
        (all.find((i) => i.id === invoiceId)?.payments ?? []).map((p, index) => {
          const counted = p.refunds.filter((r) => r.status !== 'failed');
          return {
            invoiceId,
            index,
            target: p.target,
            amountPaidCents: p.amountPaidCents,
            refundedCents: counted.reduce((s, r) => s + r.amountCents, 0),
            guaranteeRefunds: counted
              .filter(
                (r) => r.metadata[GUARANTEE_METADATA] === orgId && r.metadata.invoice === invoiceId,
              )
              .map((r) => ({ refundId: r.id, amountCents: r.amountCents })),
          };
        }),
      ),
    );
  }

  async refundPayment(
    input: GuaranteeRefundInput,
  ): Promise<{ refundId: string; amountCents: number }> {
    this.guaranteeCalls.push('refund');
    this.refundRequests.push(input);
    this.refundCount += 1;
    if (this.refundDelayMs > 0)
      await new Promise((resolve) => setTimeout(resolve, this.refundDelayMs));
    if (this.failing.has(this.refundCount - this.failFrom))
      throw new Stripe.errors.StripeAPIError({
        message: 'An error occurred with our connection to Stripe.',
        code: 'api_connection_error',
        statusCode: 500,
      });
    // Stripe's idempotency: the same key answers with the same refund.
    const replay = this.byKey.get(input.idempotencyKey);
    if (replay) return replay;
    const payment = this.allInvoices()
      .find((i) => i.id === input.invoiceId)
      ?.payments.find((p) => JSON.stringify(p.target) === JSON.stringify(input.target));
    if (!payment) throw new Error(`no such payment on ${input.invoiceId}`);
    const left =
      payment.amountPaidCents -
      payment.refunds.filter((r) => r.status !== 'failed').reduce((s, r) => s + r.amountCents, 0);
    if (input.amountCents > left)
      throw new Error('refund larger than what is left (Stripe refuses)');
    const refund: FakeRefund = {
      id: `re_fake${String(++this.refundSeq)}x${randomUUID().slice(0, 8)}`,
      amountCents: input.amountCents,
      status: 'succeeded',
      metadata: { [GUARANTEE_METADATA]: input.orgId, invoice: input.invoiceId },
    };
    payment.refunds.push(refund);
    const result = { refundId: refund.id, amountCents: refund.amountCents };
    this.byKey.set(input.idempotencyKey, result);
    return result;
  }

  cancelSubscriptionNow(subscriptionId: string): Promise<void> {
    this.guaranteeCalls.push('cancel');
    if (this.failCancel)
      return Promise.reject(
        new Stripe.errors.StripeAPIError({ message: 'down', code: 'api_error', statusCode: 500 }),
      );
    this.cancelledNow.push(subscriptionId);
    return Promise.resolve();
  }

  // ── Adding a location (decision 0095) ─────────────────────────────────────
  /** Subscriptions "in Stripe", by id; a quantity call for any other id fails like Stripe's 404. */
  readonly subscriptions = new Map<string, FakeSubscription>();
  /** Every setQuantity call, in order, as asked. */
  readonly quantityCalls: QuantityInput[] = [];
  /** Every previewQuantity call, in order. */
  readonly previewCalls: { subscriptionId: string; quantity: number }[] = [];
  /**
   * How the next setQuantity calls fail, one entry per call: 'before' (Stripe
   * refused, nothing changed) or 'after' (Stripe changed it, then the answer
   * was lost). Empty: they succeed.
   */
  quantityFailures: ('before' | 'after')[] = [];
  /** What the preview's proration lines add up to, per location added, outside a trial. */
  prorationPerLocationCents = 2_417;
  private readonly quantityKeys = new Map<string, boolean>();

  addSubscription(id: string, sub: Partial<FakeSubscription> = {}): FakeSubscription {
    const made: FakeSubscription = {
      status: 'active',
      plan: 'monthly',
      unitAmountCents: 4_900,
      quantity: 1,
      trialEnd: null,
      currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000),
      cancelAt: null,
      cancelAtPeriodEnd: false,
      ...sub,
    };
    this.subscriptions.set(id, made);
    return made;
  }

  private liveSubscription(id: string): FakeSubscription {
    const sub = this.subscriptions.get(id);
    if (!sub)
      throw new Stripe.errors.StripeInvalidRequestError({
        message: `No such subscription: '${id}'`,
        code: 'resource_missing',
        statusCode: 404,
      });
    if (sub.status === 'canceled' || sub.status === 'incomplete_expired')
      throw new PlanEndedError('This plan has ended.');
    return sub;
  }

  previewQuantity(subscriptionId: string, quantity: number): Promise<QuantityPreview> {
    this.previewCalls.push({ subscriptionId, quantity });
    try {
      const sub = this.liveSubscription(subscriptionId);
      return Promise.resolve({
        status: sub.status,
        plan: sub.plan,
        unitAmountCents: sub.unitAmountCents,
        quantity: sub.quantity,
        // Stripe prorates a trial at $0.
        prorationCents:
          sub.status === 'trialing'
            ? 0
            : (quantity - sub.quantity) * this.prorationPerLocationCents,
        trialEnd: sub.status === 'trialing' ? sub.trialEnd : null,
        currentPeriodEnd: sub.currentPeriodEnd,
        endsAt: sub.cancelAt ?? (sub.cancelAtPeriodEnd ? sub.currentPeriodEnd : null),
      });
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  setQuantity(input: QuantityInput): Promise<boolean> {
    this.quantityCalls.push(input);
    const failure = this.quantityFailures.shift();
    const down = () =>
      new Stripe.errors.StripeAPIError({
        message: 'An error occurred with our connection to Stripe.',
        code: 'api_connection_error',
        statusCode: 500,
      });
    if (failure === 'before') return Promise.reject(down());
    // Stripe's idempotency: the same key answers as the first time, changing nothing.
    const replay = this.quantityKeys.get(input.idempotencyKey);
    if (replay !== undefined) return Promise.resolve(replay);
    try {
      const sub = this.liveSubscription(input.subscriptionId);
      const changed = sub.quantity !== input.quantity;
      sub.quantity = input.quantity;
      this.quantityKeys.set(input.idempotencyKey, changed);
      if (failure === 'after') return Promise.reject(down());
      return Promise.resolve(changed);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  // ── Referral credits (decision 0098) ──────────────────────────────────────
  /** Each customer's balance transactions "in Stripe", by customer id (negative: credit). */
  readonly balances = new Map<
    string,
    { id: string; amountCents: number; metadata: Record<string, string> }[]
  >();
  /** Every credit or reversal asked for, in order, as asked. */
  readonly balanceCalls: (BalanceTransactionInput & { sign: -1 | 1 })[] = [];
  /** How many of the next balance calls Stripe refuses (with code api_connection_error). */
  failBalanceCalls = 0;
  /** Card fingerprints by subscription id; missing: no card (a fingerprint cannot be read). */
  readonly fingerprints = new Map<string, string>();
  private balanceSeq = 0;

  /** Credit left on a customer, in cents. */
  creditLeft(customerId: string): number {
    const sum = (this.balances.get(customerId) ?? []).reduce((s, t) => s + t.amountCents, 0);
    return Math.max(0, -sum);
  }

  /** An invoice taking credit off the balance, as Stripe does at the next invoice. */
  useCredit(customerId: string, amountCents: number): void {
    const applied = Math.min(amountCents, this.creditLeft(customerId));
    if (applied > 0)
      this.balances.set(customerId, [
        ...(this.balances.get(customerId) ?? []),
        { id: `cbtxn_inv${String(++this.balanceSeq)}`, amountCents: applied, metadata: {} },
      ]);
  }

  private balanceTransaction(
    input: BalanceTransactionInput,
    sign: -1 | 1,
  ): Promise<BalanceTransaction> {
    this.balanceCalls.push({ ...input, sign });
    if (this.failBalanceCalls > 0) {
      this.failBalanceCalls -= 1;
      return Promise.reject(
        new Stripe.errors.StripeAPIError({
          message: 'An error occurred with our connection to Stripe. sk_test_secretbits',
          code: 'api_connection_error',
          statusCode: 500,
        }),
      );
    }
    const list = this.balances.get(input.customerId) ?? [];
    const earlier = list.find((t) => t.metadata[REFERRAL_METADATA] === input.idempotencyKey);
    if (earlier)
      return Promise.resolve({
        balanceTransactionId: earlier.id,
        amountCents: Math.abs(earlier.amountCents),
        currency: 'usd',
      });
    const made = {
      id: `cbtxn_fake${String(++this.balanceSeq)}`,
      amountCents: sign * input.amountCents,
      metadata: { ...input.metadata, [REFERRAL_METADATA]: input.idempotencyKey },
    };
    this.balances.set(input.customerId, [...list, made]);
    return Promise.resolve({
      balanceTransactionId: made.id,
      amountCents: input.amountCents,
      currency: 'usd',
    });
  }

  creditCustomerBalance(input: BalanceTransactionInput): Promise<BalanceTransaction> {
    return this.balanceTransaction(input, -1);
  }

  reverseCustomerCredit(input: BalanceTransactionInput): Promise<BalanceTransaction> {
    return this.balanceTransaction(input, 1);
  }

  unusedCredit(customerId: string): Promise<number> {
    return Promise.resolve(this.creditLeft(customerId));
  }

  readCardFingerprint(subscriptionId: string): Promise<string | null> {
    return Promise.resolve(this.fingerprints.get(subscriptionId) ?? null);
  }

  parseWebhook(rawBody: string, signature: string | undefined): BillingEvent {
    if (signature !== 'valid') throw new WebhookSignatureError('bad signature');
    const parsed = JSON.parse(rawBody) as Omit<BillingEvent, 'created' | 'subscription'> & {
      created: string;
      subscription:
        | (Omit<
            SubscriptionSnapshot,
            'trialEnd' | 'currentPeriodEnd' | 'cancelAt' | 'unitAmountCents' | 'hasDiscount'
          > & {
            unitAmountCents?: number | null;
            hasDiscount?: boolean;
            trialEnd: string | null;
            currentPeriodEnd: string | null;
            cancelAt?: string | null;
          })
        | null;
    };
    return {
      ...parsed,
      created: new Date(parsed.created),
      subscription: parsed.subscription && {
        ...parsed.subscription,
        unitAmountCents: parsed.subscription.unitAmountCents ?? null,
        hasDiscount: parsed.subscription.hasDiscount ?? false,
        trialEnd: parsed.subscription.trialEnd ? new Date(parsed.subscription.trialEnd) : null,
        currentPeriodEnd: parsed.subscription.currentPeriodEnd
          ? new Date(parsed.subscription.currentPeriodEnd)
          : null,
        cancelAt: parsed.subscription.cancelAt ? new Date(parsed.subscription.cancelAt) : null,
      },
    };
  }
}
