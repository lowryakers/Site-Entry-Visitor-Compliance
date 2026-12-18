// Give a month, get a month (decision 0097): the rules that need no database or
// Stripe, and reading Stripe's invoice.paid.
import { normalizeReferralCode, referralLink, REFERRAL_CODE_ALPHABET } from '@app/shared/referrals';
import { describe, expect, it } from 'vitest';
import Stripe from 'stripe';
import { INVOICE_PAID, paidInvoiceOf, stripeProvider } from '../../src/billing/provider.ts';
import {
  domainOf,
  FREE_EMAIL_DOMAINS,
  freeMonthCents,
  mailbox,
  newReferralCode,
  retryDelayMs,
  shareACompanyDomain,
  shareAnAddress,
} from '../../src/billing/referral-rules.ts';

describe('the code', () => {
  it('has no look-alikes', () => {
    for (const c of '0O1IL') expect(REFERRAL_CODE_ALPHABET).not.toContain(c);
    expect(REFERRAL_CODE_ALPHABET).toHaveLength(31);
  });

  it('is 8 characters from the alphabet, and differs each time', () => {
    const codes = new Set(Array.from({ length: 500 }, newReferralCode));
    expect(codes.size).toBe(500);
    for (const code of codes) expect(normalizeReferralCode(code)).toBe(code);
  });

  it('reads a code as typed, and nothing else', () => {
    expect(normalizeReferralCode(' abcd2345 ')).toBe('ABCD2345');
    expect(normalizeReferralCode('ABCD234')).toBeNull();
    expect(normalizeReferralCode('ABCD23450')).toBeNull();
    expect(normalizeReferralCode('ABCD2O45')).toBeNull();
    expect(normalizeReferralCode(null)).toBeNull();
    expect(normalizeReferralCode(undefined)).toBeNull();
  });

  it('makes the link https://<app origin>/signup?ref=<CODE>', () => {
    expect(referralLink('https://app.entrisa.com', 'ABCD2345')).toBe(
      'https://app.entrisa.com/signup?ref=ABCD2345',
    );
    expect(referralLink('https://app.entrisa.com/', 'ABCD2345')).toBe(
      'https://app.entrisa.com/signup?ref=ABCD2345',
    );
  });
});

describe('the amount: one month for one location', () => {
  it('monthly: the unit amount, an earlier price included', () => {
    expect(freeMonthCents('monthly', 4_900)).toBe(4_900);
    expect(freeMonthCents('monthly', 3_900)).toBe(3_900);
  });
  it('yearly: the unit amount / 12, to the nearest cent', () => {
    expect(freeMonthCents('yearly', 49_000)).toBe(4_083);
    expect(freeMonthCents('yearly', 49_010)).toBe(4_084);
  });
  it('no price, no amount', () => {
    expect(freeMonthCents(null, 4_900)).toBeNull();
    expect(freeMonthCents('monthly', null)).toBeNull();
    expect(freeMonthCents('monthly', 0)).toBeNull();
  });
});

describe('addresses', () => {
  it('one mailbox however it is written: case, +tags, and Gmail dots', () => {
    expect(mailbox('Jane.Doe+plant@GMAIL.com')).toBe('janedoe@gmail.com');
    expect(mailbox('jane.doe@googlemail.com')).toBe('janedoe@gmail.com');
    expect(mailbox('jane.doe+x@acme.com')).toBe('jane.doe@acme.com');
    expect(shareAnAddress(['j.a.n.e.doe@gmail.com'], ['other@x.com', 'janedoe+2@gmail.com'])).toBe(
      true,
    );
    // Dots matter outside Gmail.
    expect(shareAnAddress(['jane.doe@acme.com'], ['janedoe@acme.com'])).toBe(false);
  });

  it('a company domain on both sides counts; a free provider never does', () => {
    expect(shareACompanyDomain(['a@Plant.com'], ['b@plant.com'])).toBe(true);
    expect(shareACompanyDomain(['a@gmail.com'], ['b@gmail.com'])).toBe(false);
    expect(shareACompanyDomain(['a@outlook.com'], ['b@plant.com'])).toBe(false);
    for (const d of ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com'])
      expect(FREE_EMAIL_DOMAINS.has(d)).toBe(true);
    for (const d of ['aol.com', 'live.com', 'msn.com', 'proton.me', 'protonmail.com'])
      expect(FREE_EMAIL_DOMAINS.has(d)).toBe(true);
    expect(domainOf('X@Y.COM')).toBe('y.com');
  });
});

describe('retries', () => {
  it('back off from 5 minutes, doubling, to at most a day', () => {
    expect(retryDelayMs(1)).toBe(5 * 60_000);
    expect(retryDelayMs(2)).toBe(10 * 60_000);
    expect(retryDelayMs(20)).toBe(24 * 60 * 60_000);
  });
});

describe("Stripe's invoice.paid", () => {
  const invoice = (over: object = {}) =>
    ({
      id: 'in_123',
      amount_paid: 4900,
      customer: 'cus_1',
      parent: {
        type: 'subscription_details',
        quote_details: null,
        subscription_details: { metadata: { orgId: 'org-1' }, subscription: 'sub_1' },
      },
      ...over,
    }) as unknown as Parameters<typeof paidInvoiceOf>[0];

  it('reads the site, subscription, customer and amount paid', () => {
    expect(paidInvoiceOf(invoice())).toEqual({
      orgId: 'org-1',
      invoiceId: 'in_123',
      subscriptionId: 'sub_1',
      customerId: 'cus_1',
      amountPaidCents: 4900,
    });
    expect(paidInvoiceOf(invoice({ amount_paid: 0 }))?.amountPaidCents).toBe(0);
  });

  it('is nothing for an invoice that is not a site subscription’s', () => {
    expect(paidInvoiceOf(invoice({ parent: null }))).toBeNull();
    expect(
      paidInvoiceOf(
        invoice({
          parent: { subscription_details: { metadata: {}, subscription: 'sub_1' } },
        }),
      ),
    ).toBeNull();
  });
});

describe('the webhook reads a signed invoice.paid, and subscription events as before', () => {
  const secret = 'whsec_test_referrals';
  const provider = stripeProvider({
    secretKey: 'sk_test_not_used',
    webhookSecret: secret,
    trialDays: 14,
    logError: () => undefined,
  });
  const signed = (event: object) => {
    const body = JSON.stringify(event);
    return {
      body,
      header: new Stripe('sk_test_not_used').webhooks.generateTestHeaderString({
        payload: body,
        secret,
      }),
    };
  };

  it('invoice.paid becomes the paid invoice, with no subscription snapshot', () => {
    const { body, header } = signed({
      id: 'evt_1',
      type: INVOICE_PAID,
      created: 1_800_000_000,
      data: {
        object: {
          id: 'in_9',
          object: 'invoice',
          amount_paid: 49_000,
          customer: 'cus_9',
          parent: {
            type: 'subscription_details',
            quote_details: null,
            subscription_details: { metadata: { orgId: 'org-9' }, subscription: 'sub_9' },
          },
        },
      },
    });
    expect(provider.parseWebhook(body, header)).toEqual({
      id: 'evt_1',
      type: 'invoice.paid',
      created: new Date(1_800_000_000_000),
      subscription: null,
      invoice: {
        orgId: 'org-9',
        invoiceId: 'in_9',
        subscriptionId: 'sub_9',
        customerId: 'cus_9',
        amountPaidCents: 49_000,
      },
    });
  });

  it('another invoice event is ignored', () => {
    const { body, header } = signed({
      id: 'evt_2',
      type: 'invoice.payment_succeeded',
      created: 1_800_000_000,
      data: { object: { id: 'in_9', object: 'invoice' } },
    });
    expect(provider.parseWebhook(body, header)).toMatchObject({
      subscription: null,
    });
    expect(provider.parseWebhook(body, header).invoice).toBeUndefined();
  });
});
