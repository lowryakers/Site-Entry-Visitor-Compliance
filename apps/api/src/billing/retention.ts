// Which retention coupon, if any, Stripe's cancel page offers for the reason an
// owner gave (decision 0038). Pure: the caller gathers the facts.
import type { Plan, SubscriptionStatus } from '@app/shared';
import type { RetentionReason } from '@app/shared/retention';

/**
 * The two retention coupons (decision 0038, percentages since 2026-12-14):
 * 50% off for three months, and 100% off one invoice (a month free). As
 * percentages they fit every monthly price: $49, and $39 for a site that kept
 * its earlier price (decision 0067). They live in Stripe under these ids, in
 * test and live; the app only reads them.
 */
export const RETENTION_COUPONS = {
  fifty: { id: 'entrisa_retention_50_3mo', percentOff: 50, duration: 'repeating', months: 3 },
  freeMonth: { id: 'entrisa_retention_1mo_free', percentOff: 100, duration: 'once', months: null },
} as const;

/** What the app needs to know about a coupon in Stripe; null when Stripe has none by that id. */
export interface CouponFacts {
  valid: boolean;
  percentOff: number | null;
  duration: string;
  months: number | null;
}

/**
 * Looks up both coupons once (at start-up) and keeps only those Stripe has,
 * valid and exactly as described above. Any other answer hides that offer (it
 * fails closed) and logs one error naming the coupon and why. Cancelling
 * always still works.
 */
export async function checkRetentionCoupons(
  lookUp: (id: string) => Promise<CouponFacts | null>,
  logError: (message: string) => void,
): Promise<RetentionCoupons> {
  const checked: RetentionCoupons = { ...NO_COUPONS };
  for (const key of ['fifty', 'freeMonth'] as const) {
    const want = RETENTION_COUPONS[key];
    let problem: string | null;
    try {
      const got = await lookUp(want.id);
      problem = !got
        ? 'not found'
        : !got.valid
          ? 'no longer valid'
          : got.percentOff !== want.percentOff ||
              got.duration !== want.duration ||
              got.months !== want.months
            ? `not ${String(want.percentOff)}% off ${want.duration === 'once' ? 'once' : `for ${String(want.months)} months`}`
            : null;
    } catch (err) {
      problem = `could not be read (${(err as Error).message.slice(0, 200)})`;
    }
    if (problem) logError(`Stripe retention coupon ${want.id}: ${problem}; that offer is not made`);
    else checked[key] = want.id;
  }
  return checked;
}

export interface RetentionCoupons {
  /** 50% off for three months, for "it costs too much". */
  fifty: string | null;
  /** One month free (100% off the next invoice), for "not using it enough" and "only part of the year". */
  freeMonth: string | null;
}

export const NO_COUPONS: RetentionCoupons = { fifty: null, freeMonth: null };

export function couponFor(input: {
  reason: RetentionReason;
  plan: Plan | null;
  status: SubscriptionStatus | null;
  hasDiscount: boolean;
  shownInLast12Months: boolean;
  coupons: RetentionCoupons;
}): string | null {
  const coupon =
    input.reason === 'too_expensive'
      ? input.coupons.fifty
      : input.reason === 'not_using' || input.reason === 'temporary'
        ? input.coupons.freeMonth
        : null;
  if (!coupon) return null;
  // Monthly plans only, a trial on the monthly plan included. Never yearly: the
  // month-free coupon would take a whole yearly invoice, and the three-month
  // coupon would take half of one.
  if (input.plan !== 'monthly') return null;
  // past_due is a card problem, not a price problem.
  if (input.status !== 'trialing' && input.status !== 'active') return null;
  // A discount already on the subscription (given in Stripe by hand, say) is not stacked.
  if (input.hasDiscount) return null;
  // One coupon offer per site in any 12 months, counted when shown.
  if (input.shownInLast12Months) return null;
  return coupon;
}
