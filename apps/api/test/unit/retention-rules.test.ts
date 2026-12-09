// Which coupon Stripe's cancel page offers (decision 0038), as a table.
import { RETENTION_REASONS } from '@app/shared/retention';
import { describe, expect, it } from 'vitest';
import { couponFor, type RetentionCoupons } from '../../src/billing/retention.ts';

const coupons: RetentionCoupons = { fifty: 'fifty', freeMonth: 'free' };
const base = {
  plan: 'monthly' as const,
  status: 'active' as const,
  hasDiscount: false,
  shownInLast12Months: false,
  coupons,
};

describe('couponFor', () => {
  it.each([
    ['too_expensive', 'fifty'],
    ['not_using', 'free'],
    ['temporary', 'free'],
    ['missing_feature', null],
    ['switching', null],
    ['other', null],
  ] as const)('%s on an active monthly plan -> %s', (reason, expected) => {
    expect(couponFor({ ...base, reason })).toBe(expected);
  });

  it('never offers a coupon on a yearly plan (a 100%-off-once coupon would zero a $390 invoice)', () => {
    for (const reason of RETENTION_REASONS)
      for (const status of ['active', 'trialing'] as const)
        expect(couponFor({ ...base, reason, status, plan: 'yearly' })).toBeNull();
  });

  it('offers on a trialing monthly plan, but not past_due or with no plan', () => {
    expect(couponFor({ ...base, reason: 'not_using', status: 'trialing' })).toBe('free');
    expect(couponFor({ ...base, reason: 'not_using', status: 'past_due' })).toBeNull();
    expect(couponFor({ ...base, reason: 'not_using', plan: null })).toBeNull();
  });

  it('skips the coupon over an existing discount, or one shown in the last 12 months', () => {
    expect(couponFor({ ...base, reason: 'too_expensive', hasDiscount: true })).toBeNull();
    expect(couponFor({ ...base, reason: 'too_expensive', shownInLast12Months: true })).toBeNull();
  });

  it('skips the coupon whose setting is missing', () => {
    const half = { fifty: 'fifty', freeMonth: null };
    expect(couponFor({ ...base, reason: 'too_expensive', coupons: half })).toBe('fifty');
    expect(couponFor({ ...base, reason: 'not_using', coupons: half })).toBeNull();
    const none = { fifty: null, freeMonth: null };
    for (const reason of RETENTION_REASONS)
      expect(couponFor({ ...base, reason, coupons: none })).toBeNull();
  });
});
