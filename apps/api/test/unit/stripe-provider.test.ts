// The Stripe adapter itself: how a subscription event is read, and what the
// portal is asked for. Signed with Stripe's own test signer, offline.
import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { portalSessionParams, resumeParams, stripeProvider } from '../../src/billing/provider.ts';

const SECRET = 'whsec_test_cancel_at';
const provider = stripeProvider({
  secretKey: 'sk_test_offline',
  webhookSecret: SECRET,
  prices: { monthly: 'price_monthly', yearly: 'price_yearly' },
  trialDays: 14,
  logError: () => undefined,
});
const signer = new Stripe('sk_test_offline');

const TRIAL_END = 1_797_984_000; // Dec 23, 2026
const subscriptionEvent = (sub: { cancel_at: number | null; cancel_at_period_end: boolean }) => {
  const payload = JSON.stringify({
    id: 'evt_cancel_at',
    object: 'event',
    type: 'customer.subscription.updated',
    created: 1_796_860_800,
    data: {
      object: {
        id: 'sub_123',
        object: 'subscription',
        customer: 'cus_123',
        status: 'trialing',
        metadata: { orgId: '00000000-0000-4000-8000-000000000001' },
        trial_end: TRIAL_END,
        canceled_at: sub.cancel_at ? 1_796_860_800 : null,
        cancellation_details: { reason: sub.cancel_at ? 'cancellation_requested' : null },
        items: {
          data: [{ price: { id: 'price_monthly' }, quantity: 1, current_period_end: TRIAL_END }],
        },
        ...sub,
      },
    },
  });
  return provider.parseWebhook(
    payload,
    signer.webhooks.generateTestHeaderString({ payload, secret: SECRET }),
  );
};

describe('reading a subscription event', () => {
  it('reads a trial cancelled in the portal (cancel_at set, cancel_at_period_end false) as set to end on cancel_at', () => {
    const event = subscriptionEvent({ cancel_at: TRIAL_END, cancel_at_period_end: false });
    expect(event.subscription).toMatchObject({
      status: 'trialing',
      cancelAtPeriodEnd: true,
      cancelAt: new Date(TRIAL_END * 1000),
    });
  });

  it('still reads cancel_at_period_end on its own', () => {
    const event = subscriptionEvent({ cancel_at: null, cancel_at_period_end: true });
    expect(event.subscription).toMatchObject({ cancelAtPeriodEnd: true, cancelAt: null });
  });

  it('reads a subscription with no cancellation as renewing', () => {
    const event = subscriptionEvent({ cancel_at: null, cancel_at_period_end: false });
    expect(event.subscription).toMatchObject({ cancelAtPeriodEnd: false, cancelAt: null });
  });
});

describe('the portal', () => {
  it('a cancel flow asks Stripe to open on cancelling the subscription and redirect back to Billing', () => {
    expect(
      portalSessionParams({
        customerId: 'cus_123',
        returnUrl: 'https://app.example/app/billing',
        flow: {
          type: 'cancel',
          subscriptionId: 'sub_123',
          returnUrl: 'https://app.example/app/billing?cancelled=1',
        },
      }),
    ).toEqual({
      customer: 'cus_123',
      return_url: 'https://app.example/app/billing',
      flow_data: {
        type: 'subscription_cancel',
        subscription_cancel: { subscription: 'sub_123' },
        after_completion: {
          type: 'redirect',
          redirect: { return_url: 'https://app.example/app/billing?cancelled=1' },
        },
      },
    });
  });

  it('portal params shape: a retention coupon rides on the cancel flow, and only when set', () => {
    const flow = {
      type: 'cancel' as const,
      subscriptionId: 'sub_123',
      returnUrl: 'https://app.example/app/billing?cancelled=1',
    };
    const withCoupon = portalSessionParams({
      customerId: 'cus_123',
      returnUrl: 'https://app.example/app/billing',
      flow: { ...flow, retentionCoupon: 'coupon_50' },
    });
    expect(withCoupon.flow_data?.subscription_cancel?.retention).toEqual({
      type: 'coupon_offer',
      coupon_offer: { coupon: 'coupon_50' },
    });
    expect(withCoupon.flow_data?.after_completion).toEqual({
      type: 'redirect',
      redirect: { return_url: 'https://app.example/app/billing?cancelled=1' },
    });
    const without = portalSessionParams({
      customerId: 'cus_123',
      returnUrl: 'https://app.example/app/billing',
      flow,
    });
    expect(without.flow_data?.subscription_cancel).toEqual({ subscription: 'sub_123' });
    expect(without.flow_data?.subscription_cancel).not.toHaveProperty('retention');
  });

  it('the manage button opens the portal with no flow, and comes back to Billing', () => {
    expect(
      portalSessionParams({ customerId: 'cus_123', returnUrl: 'https://app.example/app/billing' }),
    ).toEqual({ customer: 'cus_123', return_url: 'https://app.example/app/billing' });
  });
});

describe('"Keep my plan"', () => {
  it('turns cancel_at_period_end off when only it is set', () => {
    expect(resumeParams({ cancel_at_period_end: true, cancel_at: null })).toEqual({
      cancel_at_period_end: false,
    });
  });

  it('clears cancel_at with Stripe’s empty value when only it is set (a cancelled trial)', () => {
    expect(resumeParams({ cancel_at_period_end: false, cancel_at: 1_797_984_000 })).toEqual({
      cancel_at: '',
    });
  });

  it('does both when both are set', () => {
    expect(resumeParams({ cancel_at_period_end: true, cancel_at: 1_797_984_000 })).toEqual({
      cancel_at_period_end: false,
      cancel_at: '',
    });
  });

  it('writes nothing when nothing is scheduled', () => {
    expect(resumeParams({ cancel_at_period_end: false, cancel_at: null })).toBeNull();
  });
});

describe('the manage portal configuration', () => {
  it('is sent with the plain portal when set, and left out when not', () => {
    expect(
      portalSessionParams({
        customerId: 'cus_123',
        returnUrl: 'https://app.example/app/billing?returned=portal',
        configuration: 'bpc_manage',
      }),
    ).toEqual({
      customer: 'cus_123',
      return_url: 'https://app.example/app/billing?returned=portal',
      configuration: 'bpc_manage',
    });
    expect(
      portalSessionParams({ customerId: 'cus_123', returnUrl: 'https://app.example/app/billing' }),
    ).not.toHaveProperty('configuration');
  });
});
