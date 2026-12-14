// A stand-in for Stripe: records what checkout and the portal were asked for,
// and treats a webhook as signed only when its signature is "valid".
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import type {
  BillingEvent,
  BillingProvider,
  CheckoutInput,
  PortalInput,
  SubscriptionSnapshot,
} from '../../src/billing/provider.ts';
import { PlanEndedError, WebhookSignatureError } from '../../src/billing/provider.ts';
import type { CouponFacts } from '../../src/billing/retention.ts';
import {
  GUARANTEE_METADATA,
  type GuaranteeRefundInput,
  type PaidInvoice,
  type PaidPayment,
  type RefundTarget,
} from '../../src/billing/guarantee-stripe.ts';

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

  // ── The 60-day refund (decision 0069) ─────────────────────────────────────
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

  parseWebhook(rawBody: string, signature: string | undefined): BillingEvent {
    if (signature !== 'valid') throw new WebhookSignatureError('bad signature');
    const parsed = JSON.parse(rawBody) as Omit<BillingEvent, 'created' | 'subscription'> & {
      created: string;
      subscription:
        | (Omit<
            SubscriptionSnapshot,
            'trialEnd' | 'currentPeriodEnd' | 'cancelAt' | 'unitAmountCents'
          > & {
            unitAmountCents?: number | null;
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
        trialEnd: parsed.subscription.trialEnd ? new Date(parsed.subscription.trialEnd) : null,
        currentPeriodEnd: parsed.subscription.currentPeriodEnd
          ? new Date(parsed.subscription.currentPeriodEnd)
          : null,
        cancelAt: parsed.subscription.cancelAt ? new Date(parsed.subscription.cancelAt) : null,
      },
    };
  }
}
