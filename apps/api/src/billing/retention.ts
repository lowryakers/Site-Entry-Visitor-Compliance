// Which retention coupon, if any, Stripe's cancel page offers for the reason an
// owner gave (decision 0038). Pure: the caller gathers the facts.
import type { Plan, SubscriptionStatus } from '@app/shared';
import type { RetentionReason } from '@app/shared/retention';

export interface RetentionCoupons {
  /** $19.50 off for three months, for "it costs too much". */
  fifty: string | null;
  /** $39 off the next invoice, for "not using it enough" and "only part of the year". */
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
  // $39-off-once coupon would come off a $390 yearly invoice, and the
  // three-month coupon would run out before a yearly plan's next invoice.
  if (input.plan !== 'monthly') return null;
  // past_due is a card problem, not a price problem.
  if (input.status !== 'trialing' && input.status !== 'active') return null;
  // A discount already on the subscription (given in Stripe by hand, say) is not stacked.
  if (input.hasDiscount) return null;
  // One coupon offer per site in any 12 months, counted when shown.
  if (input.shownInLast12Months) return null;
  return coupon;
}
