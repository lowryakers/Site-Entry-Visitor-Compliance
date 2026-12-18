// What referral credits (decision 0098) read and write in Stripe, kept apart so
// a test can drive it with a stand-in. Written against the API version the SDK
// pins (stripe 23.2.0, 2026-11-18.endive).
//
// A free month is a customer balance transaction, never a coupon: a negative
// amount is credit Stripe takes off the customer's next invoices, monthly or
// yearly alike, and it changes no subscription, quantity, trial or discount.
import type Stripe from 'stripe';

/** Metadata on every balance transaction this app makes for a referral: its key. */
export const REFERRAL_METADATA = 'entrisa_referral';

export interface BalanceTransactionInput {
  customerId: string;
  /** Always positive: how much credit to add (or, for a reversal, take back). */
  amountCents: number;
  /** Stripe's idempotency key, also written in the metadata so a later retry finds it. */
  idempotencyKey: string;
  metadata: Record<string, string>;
}

export interface BalanceTransaction {
  balanceTransactionId: string;
  /** Positive: the amount added (credit) or taken back (reversal). */
  amountCents: number;
  currency: string;
}

/** The parts of the Stripe client this file uses; the SDK's own objects fit. */
export interface ReferralStripe {
  customers: {
    retrieve(
      id: string,
      params?: Stripe.CustomerRetrieveParams,
    ): PromiseLike<
      Pick<Stripe.Customer, 'balance' | 'invoice_settings' | 'deleted'> | Stripe.DeletedCustomer
    >;
    createBalanceTransaction(
      id: string,
      params: Stripe.CustomerCreateBalanceTransactionParams,
      options: { idempotencyKey: string },
    ): PromiseLike<Pick<Stripe.CustomerBalanceTransaction, 'id' | 'amount' | 'currency'>>;
    listBalanceTransactions(
      id: string,
      params: Stripe.CustomerListBalanceTransactionsParams,
    ): AsyncIterable<
      Pick<Stripe.CustomerBalanceTransaction, 'id' | 'amount' | 'currency' | 'metadata'>
    >;
  };
  subscriptions: {
    retrieve(
      id: string,
      params?: Stripe.SubscriptionRetrieveParams,
    ): PromiseLike<{
      customer: string | { id: string };
      default_payment_method: string | Pick<Stripe.PaymentMethod, 'type' | 'card'> | null;
    }>;
  };
  paymentMethods: {
    retrieve(id: string): PromiseLike<Pick<Stripe.PaymentMethod, 'type' | 'card'>>;
  };
}

/** The currency of every Entrisa price (US$49 / US$490). */
const CURRENCY = 'usd';

/**
 * One balance transaction under its key. An earlier one with the same key in
 * its metadata is returned instead of making another: Stripe keeps an
 * idempotency key for 24 hours, the metadata for good, so a retry days later
 * still never credits twice.
 */
async function balanceTransactionWith(
  stripe: Pick<ReferralStripe, 'customers'>,
  input: BalanceTransactionInput,
  sign: -1 | 1,
  description: string,
): Promise<BalanceTransaction> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    throw new Error(`balance transaction of ${String(input.amountCents)} cents`);
  for await (const earlier of stripe.customers.listBalanceTransactions(input.customerId, {
    limit: 100,
  })) {
    if (earlier.metadata?.[REFERRAL_METADATA] === input.idempotencyKey)
      return {
        balanceTransactionId: earlier.id,
        amountCents: Math.abs(earlier.amount),
        currency: earlier.currency,
      };
  }
  const made = await stripe.customers.createBalanceTransaction(
    input.customerId,
    {
      amount: sign * input.amountCents,
      currency: CURRENCY,
      description,
      metadata: { ...input.metadata, [REFERRAL_METADATA]: input.idempotencyKey },
    },
    { idempotencyKey: input.idempotencyKey },
  );
  return {
    balanceTransactionId: made.id,
    amountCents: Math.abs(made.amount),
    currency: made.currency,
  };
}

/** A free month: a negative balance transaction (credit on the next invoices). */
export const creditBalanceWith = (
  stripe: Pick<ReferralStripe, 'customers'>,
  input: BalanceTransactionInput,
) => balanceTransactionWith(stripe, input, -1, 'Entrisa referral: one free month');

/** Takes unused referral credit back: a positive balance transaction. */
export const reverseCreditWith = (
  stripe: Pick<ReferralStripe, 'customers'>,
  input: BalanceTransactionInput,
) => balanceTransactionWith(stripe, input, 1, 'Entrisa referral: unused credit taken back');

/** Credit still on the customer, in cents (0 when it owes, or has none). */
export async function unusedCreditWith(
  stripe: Pick<ReferralStripe, 'customers'>,
  customerId: string,
): Promise<number> {
  const customer = await stripe.customers.retrieve(customerId);
  if (customer.deleted) return 0;
  return Math.max(0, -customer.balance);
}

const fingerprintOf = (pm: Pick<Stripe.PaymentMethod, 'type' | 'card'> | null) =>
  pm?.type === 'card' ? (pm.card?.fingerprint ?? null) : null;

/**
 * The card fingerprint Stripe keeps for the subscription's payment method (the
 * subscription's own, or the customer's default). A fingerprint is not a card
 * number. Null when there is none to read: no card, or another kind of method.
 */
export async function cardFingerprintWith(
  stripe: ReferralStripe,
  subscriptionId: string,
): Promise<string | null> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ['default_payment_method'],
  });
  let pm = sub.default_payment_method;
  if (pm === null) {
    const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
    const customer = await stripe.customers.retrieve(customerId, {
      expand: ['invoice_settings.default_payment_method'],
    });
    if (customer.deleted) return null;
    pm = customer.invoice_settings.default_payment_method;
  }
  if (typeof pm === 'string') pm = await stripe.paymentMethods.retrieve(pm);
  return fingerprintOf(pm);
}
