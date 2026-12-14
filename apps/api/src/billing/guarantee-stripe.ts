// What the 60-day refund (decision 0069) reads and writes in Stripe, kept apart
// so a test can drive it with a stand-in. Written against the API version the
// SDK pins (stripe 23.2.0, 2026-11-18.endive): an invoice's payments are read
// from the invoice payments list (InvoicePayment.payment), not from fields on
// the invoice itself.
import type Stripe from 'stripe';

/** A paid invoice with money on it. The trial's zero invoice is never one. */
export interface PaidInvoice {
  invoiceId: string;
  paidAt: Date;
  amountPaidCents: number;
}

/** What a refund is made against. */
export type RefundTarget = { paymentIntent: string } | { charge: string };

/** One payment of a paid invoice, and what has been refunded of it so far. */
export interface PaidPayment {
  invoiceId: string;
  /** Its place among the invoice's paid payments (almost always 0, the one payment). */
  index: number;
  target: RefundTarget;
  amountPaidCents: number;
  /** Refunded so far by anyone (the dashboard, a credit note, this app): pending ones count. */
  refundedCents: number;
  /** Refunds this app made under the guarantee, found by their metadata. */
  guaranteeRefunds: { refundId: string; amountCents: number }[];
}

export interface GuaranteeRefundInput {
  orgId: string;
  invoiceId: string;
  target: RefundTarget;
  amountCents: number;
  idempotencyKey: string;
}

/** A payment Stripe's Refunds API cannot refund (paid outside Stripe, say). */
export class UnrefundablePaymentError extends Error {
  override name = 'UnrefundablePaymentError';
  readonly code = 'unrefundable_payment';
}

/** Metadata on every guarantee refund, so a retry can find what an earlier attempt did. */
export const GUARANTEE_METADATA = 'entrisa_guarantee';

/** The parts of the Stripe client this file uses; the SDK's own objects fit. */
export interface GuaranteeStripe {
  invoices: {
    list(
      params: Stripe.InvoiceListParams,
    ): AsyncIterable<Pick<Stripe.Invoice, 'id' | 'amount_paid' | 'status_transitions'>>;
  };
  invoicePayments: {
    list(
      params: Stripe.InvoicePaymentListParams,
    ): AsyncIterable<Pick<Stripe.InvoicePayment, 'amount_paid' | 'status' | 'payment'>>;
  };
  refunds: {
    list(
      params: Stripe.RefundListParams,
    ): AsyncIterable<Pick<Stripe.Refund, 'id' | 'amount' | 'status' | 'metadata'>>;
    create(
      params: Stripe.RefundCreateParams,
      options: { idempotencyKey: string },
    ): PromiseLike<Pick<Stripe.Refund, 'id' | 'amount'>>;
  };
  subscriptions: {
    retrieve(id: string): PromiseLike<Pick<Stripe.Subscription, 'status'>>;
    cancel(
      id: string,
      params: Stripe.SubscriptionCancelParams,
    ): PromiseLike<Pick<Stripe.Subscription, 'status'>>;
  };
}

const idOf = (value: string | { id: string }) => (typeof value === 'string' ? value : value.id);

/** Refunds that took or may take money back: failed and canceled ones did not. */
const COUNTS: ReadonlySet<string> = new Set(['pending', 'requires_action', 'succeeded']);

/** Every paid invoice with money on it, across the given subscriptions. */
export async function paidInvoicesFrom(
  stripe: Pick<GuaranteeStripe, 'invoices'>,
  subscriptionIds: readonly string[],
): Promise<PaidInvoice[]> {
  const found: PaidInvoice[] = [];
  for (const subscription of new Set(subscriptionIds)) {
    for await (const invoice of stripe.invoices.list({
      subscription,
      status: 'paid',
      limit: 100,
    })) {
      // The trial's invoice, or one a 100% coupon paid: nothing to refund.
      if (invoice.amount_paid <= 0) continue;
      const paidAt = invoice.status_transitions.paid_at;
      if (paidAt === null) throw new Error(`Paid invoice ${invoice.id} has no paid time`);
      found.push({
        invoiceId: invoice.id,
        paidAt: new Date(paidAt * 1000),
        amountPaidCents: invoice.amount_paid,
      });
    }
  }
  return found.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
}

/** Each paid invoice's payments, with what has been refunded of each. */
export async function paidPaymentsFrom(
  stripe: Pick<GuaranteeStripe, 'invoicePayments' | 'refunds'>,
  orgId: string,
  invoiceIds: readonly string[],
): Promise<PaidPayment[]> {
  const found: PaidPayment[] = [];
  for (const invoiceId of invoiceIds) {
    let index = 0;
    for await (const payment of stripe.invoicePayments.list({
      invoice: invoiceId,
      status: 'paid',
      limit: 100,
    })) {
      const amountPaidCents = payment.amount_paid ?? 0;
      if (amountPaidCents <= 0) continue;
      const { type, payment_intent, charge } = payment.payment;
      const target: RefundTarget | null =
        type === 'payment_intent' && payment_intent
          ? { paymentIntent: idOf(payment_intent) }
          : type === 'charge' && charge
            ? { charge: idOf(charge) }
            : null;
      if (!target) throw new UnrefundablePaymentError(`Invoice ${invoiceId}: a ${type} payment`);
      let refundedCents = 0;
      const guaranteeRefunds: PaidPayment['guaranteeRefunds'] = [];
      const params: Stripe.RefundListParams =
        'paymentIntent' in target
          ? { payment_intent: target.paymentIntent, limit: 100 }
          : { charge: target.charge, limit: 100 };
      for await (const refund of stripe.refunds.list(params)) {
        if (!refund.status || !COUNTS.has(refund.status)) continue;
        refundedCents += refund.amount;
        if (
          refund.metadata?.[GUARANTEE_METADATA] === orgId &&
          refund.metadata.invoice === invoiceId
        )
          guaranteeRefunds.push({ refundId: refund.id, amountCents: refund.amount });
      }
      found.push({
        invoiceId,
        index: index++,
        target,
        amountPaidCents,
        refundedCents,
        guaranteeRefunds,
      });
    }
  }
  return found;
}

/** The refund Stripe is asked for: kept apart so a test can read it. */
export function refundParams(input: GuaranteeRefundInput): Stripe.RefundCreateParams {
  return {
    ...('paymentIntent' in input.target
      ? { payment_intent: input.target.paymentIntent }
      : { charge: input.target.charge }),
    amount: input.amountCents,
    reason: 'requested_by_customer',
    metadata: { [GUARANTEE_METADATA]: input.orgId, invoice: input.invoiceId },
  };
}

export async function refundWith(
  stripe: Pick<GuaranteeStripe, 'refunds'>,
  input: GuaranteeRefundInput,
): Promise<{ refundId: string; amountCents: number }> {
  const refund = await stripe.refunds.create(refundParams(input), {
    idempotencyKey: input.idempotencyKey,
  });
  return { refundId: refund.id, amountCents: refund.amount };
}

const ENDED: ReadonlySet<string> = new Set(['canceled', 'incomplete_expired']);

/**
 * Ends the subscription now: no proration, no final invoice. One that has
 * already ended is left alone. Stripe's customer.subscription.deleted webhook
 * then marks it ended here, which starts the 30-day export window.
 */
export async function cancelNowWith(
  stripe: Pick<GuaranteeStripe, 'subscriptions'>,
  subscriptionId: string,
): Promise<void> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  if (ENDED.has(sub.status)) return;
  await stripe.subscriptions.cancel(subscriptionId, { prorate: false, invoice_now: false });
}
