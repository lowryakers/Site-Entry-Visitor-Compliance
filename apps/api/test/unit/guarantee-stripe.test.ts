// The Stripe side of the 60-day refund (decision 0070), against a stand-in
// shaped like the SDK's list and create calls: invoices with money on them,
// their payments through the invoice payments list, what is already refunded,
// and the refund Stripe is asked for.
import { describe, expect, it } from 'vitest';
import {
  GUARANTEE_METADATA,
  paidInvoicesFrom,
  paidPaymentsFrom,
  refundParams,
  refundWith,
  UnrefundablePaymentError,
  type GuaranteeStripe,
} from '../../src/billing/guarantee-stripe.ts';

async function* items<T>(list: T[]): AsyncGenerator<T> {
  for (const item of list) {
    await Promise.resolve();
    yield item;
  }
}

const invoice = (id: string, cents: number, paidAt: number | null) => ({
  id,
  amount_paid: cents,
  status_transitions: {
    paid_at: paidAt,
    finalized_at: null,
    marked_uncollectible_at: null,
    voided_at: null,
  },
});

describe('paidInvoicesFrom', () => {
  it('lists paid invoices per subscription, skips zero ones, and sorts oldest first', async () => {
    const asked: unknown[] = [];
    const stripe: Pick<GuaranteeStripe, 'invoices'> = {
      invoices: {
        list: (params) => {
          asked.push(params);
          return params.subscription === 'sub_a'
            ? items([invoice('in_3', 4900, 3_000), invoice('in_trial', 0, 1_000)])
            : items([invoice('in_2', 3900, 2_000)]);
        },
      },
    };
    const found = await paidInvoicesFrom(stripe, ['sub_a', 'sub_b', 'sub_a']);
    expect(found).toEqual([
      { invoiceId: 'in_2', paidAt: new Date(2_000_000), amountPaidCents: 3900 },
      { invoiceId: 'in_3', paidAt: new Date(3_000_000), amountPaidCents: 4900 },
    ]);
    expect(asked).toEqual([
      { subscription: 'sub_a', status: 'paid', limit: 100 },
      { subscription: 'sub_b', status: 'paid', limit: 100 },
    ]);
  });

  it('refuses a paid invoice with no paid time rather than guessing the window', async () => {
    const stripe: Pick<GuaranteeStripe, 'invoices'> = {
      invoices: { list: () => items([invoice('in_x', 4900, null)]) },
    };
    await expect(paidInvoicesFrom(stripe, ['sub_a'])).rejects.toThrow(/no paid time/);
  });
});

describe('paidPaymentsFrom', () => {
  const refunds = {
    pi_1: [
      { id: 're_dash', amount: 1000, status: 'succeeded', metadata: {} },
      { id: 're_failed', amount: 4900, status: 'failed', metadata: {} },
      {
        id: 're_ours',
        amount: 500,
        status: 'pending',
        metadata: { [GUARANTEE_METADATA]: 'org-1', invoice: 'in_1' },
      },
      // Another organization's metadata never counts as ours.
      {
        id: 're_other',
        amount: 100,
        status: 'succeeded',
        metadata: { [GUARANTEE_METADATA]: 'org-2', invoice: 'in_1' },
      },
    ],
    ch_2: [],
  } as Record<
    string,
    { id: string; amount: number; status: string; metadata: Record<string, string> }[]
  >;
  const stripe = (payments: Record<string, object[]>, asked: unknown[] = []) =>
    ({
      invoicePayments: {
        list: (params: { invoice?: string }) => {
          asked.push(params);
          return items(payments[params.invoice ?? ''] ?? []);
        },
      },
      refunds: {
        list: (params: { payment_intent?: string; charge?: string }) => {
          asked.push(params);
          return items(refunds[params.payment_intent ?? params.charge ?? ''] ?? []);
        },
        create: () => Promise.reject(new Error('not here')),
      },
    }) as unknown as Pick<GuaranteeStripe, 'invoicePayments' | 'refunds'>;

  it('reads each invoice’s payments from the invoice payments list, with what is refunded', async () => {
    const asked: unknown[] = [];
    const found = await paidPaymentsFrom(
      stripe(
        {
          in_1: [
            {
              amount_paid: 4900,
              status: 'paid',
              payment: { type: 'payment_intent', payment_intent: 'pi_1' },
            },
          ],
          in_2: [
            {
              amount_paid: 0,
              status: 'paid',
              payment: { type: 'payment_intent', payment_intent: 'pi_0' },
            },
            {
              amount_paid: 3900,
              status: 'paid',
              payment: { type: 'charge', charge: { id: 'ch_2' } },
            },
          ],
        },
        asked,
      ),
      'org-1',
      ['in_1', 'in_2'],
    );
    expect(found).toEqual([
      {
        invoiceId: 'in_1',
        index: 0,
        target: { paymentIntent: 'pi_1' },
        amountPaidCents: 4900,
        // Succeeded and pending count; failed does not.
        refundedCents: 1000 + 500 + 100,
        guaranteeRefunds: [{ refundId: 're_ours', amountCents: 500 }],
      },
      {
        invoiceId: 'in_2',
        index: 0,
        target: { charge: 'ch_2' },
        amountPaidCents: 3900,
        refundedCents: 0,
        guaranteeRefunds: [],
      },
    ]);
    expect(asked).toContainEqual({ invoice: 'in_1', status: 'paid', limit: 100 });
    expect(asked).toContainEqual({ payment_intent: 'pi_1', limit: 100 });
    expect(asked).toContainEqual({ charge: 'ch_2', limit: 100 });
  });

  it('refuses a payment the Refunds API cannot refund', async () => {
    await expect(
      paidPaymentsFrom(
        stripe({
          in_1: [
            {
              amount_paid: 4900,
              status: 'paid',
              payment: { type: 'payment_record', payment_record: 'prec_1' },
            },
          ],
        }),
        'org-1',
        ['in_1'],
      ),
    ).rejects.toBeInstanceOf(UnrefundablePaymentError);
  });
});

describe('the refund Stripe is asked for', () => {
  it('names the payment, the amount, the reason and our metadata, under the idempotency key', async () => {
    const input = {
      orgId: 'org-1',
      invoiceId: 'in_1',
      target: { paymentIntent: 'pi_1' },
      amountCents: 3400,
      idempotencyKey: 'entrisa-guarantee-org-1-in_1',
    };
    expect(refundParams(input)).toEqual({
      payment_intent: 'pi_1',
      amount: 3400,
      reason: 'requested_by_customer',
      metadata: { [GUARANTEE_METADATA]: 'org-1', invoice: 'in_1' },
    });
    expect(refundParams({ ...input, target: { charge: 'ch_1' } })).toMatchObject({
      charge: 'ch_1',
    });
    const created: unknown[] = [];
    const result = await refundWith(
      {
        refunds: {
          list: () => items([]),
          create: (params, options) => {
            created.push({ params, options });
            return Promise.resolve({ id: 're_1', amount: 3400 });
          },
        },
      },
      input,
    );
    expect(result).toEqual({ refundId: 're_1', amountCents: 3400 });
    expect(created).toEqual([
      { params: refundParams(input), options: { idempotencyKey: 'entrisa-guarantee-org-1-in_1' } },
    ]);
  });
});
