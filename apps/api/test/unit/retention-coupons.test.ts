// The retention coupons (decision 0038): 50% off for three months and one
// month free, by id, checked against Stripe once at start-up. A coupon Stripe
// does not have, or has differently, is never offered (fail closed), with one
// error naming it.
import { describe, expect, it } from 'vitest';
import {
  checkRetentionCoupons,
  RETENTION_COUPONS,
  type CouponFacts,
} from '../../src/billing/retention.ts';

const FIFTY: CouponFacts = { valid: true, percentOff: 50, duration: 'repeating', months: 3 };
const FREE_MONTH: CouponFacts = { valid: true, percentOff: 100, duration: 'once', months: null };
const stripeWith =
  (coupons: Record<string, CouponFacts | Error>) =>
  (id: string): Promise<CouponFacts | null> => {
    const c = coupons[id];
    return c instanceof Error ? Promise.reject(c) : Promise.resolve(c ?? null);
  };

describe('the retention coupons', () => {
  it('are the percentage coupons, by id', () => {
    expect(RETENTION_COUPONS.fifty.id).toBe('entrisa_retention_50_3mo');
    expect(RETENTION_COUPONS.freeMonth.id).toBe('entrisa_retention_1mo_free');
  });

  it('offers both when Stripe has both exactly as described', async () => {
    const errors: string[] = [];
    const coupons = await checkRetentionCoupons(
      stripeWith({ entrisa_retention_50_3mo: FIFTY, entrisa_retention_1mo_free: FREE_MONTH }),
      (m) => errors.push(m),
    );
    expect(coupons).toEqual({
      fifty: 'entrisa_retention_50_3mo',
      freeMonth: 'entrisa_retention_1mo_free',
    });
    expect(errors).toEqual([]);
  });

  it.each([
    ['missing', undefined, /not found/],
    ['no longer valid', { ...FIFTY, valid: false }, /no longer valid/],
    ['a fixed amount instead', { ...FIFTY, percentOff: null }, /not 50% off for 3 months/],
    ['for the wrong length', { ...FIFTY, months: 6 }, /not 50% off for 3 months/],
    ['unreadable', new Error('Stripe is unreachable'), /could not be read/],
  ] as const)('hides the 50%% offer when it is %s, logging one error', async (_, fifty, why) => {
    const errors: string[] = [];
    const coupons = await checkRetentionCoupons(
      stripeWith({
        ...(fifty ? { entrisa_retention_50_3mo: fifty } : {}),
        entrisa_retention_1mo_free: FREE_MONTH,
      }),
      (m) => errors.push(m),
    );
    expect(coupons).toEqual({ fifty: null, freeMonth: 'entrisa_retention_1mo_free' });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/entrisa_retention_50_3mo/);
    expect(errors[0]).toMatch(why);
  });

  it('hides the month-free offer when Stripe has it as anything but 100% off once', async () => {
    const errors: string[] = [];
    const coupons = await checkRetentionCoupons(
      stripeWith({
        entrisa_retention_50_3mo: FIFTY,
        entrisa_retention_1mo_free: { ...FREE_MONTH, duration: 'repeating', months: 1 },
      }),
      (m) => errors.push(m),
    );
    expect(coupons).toEqual({ fifty: 'entrisa_retention_50_3mo', freeMonth: null });
    expect(errors[0]).toMatch(/entrisa_retention_1mo_free: not 100% off once/);
  });
});
