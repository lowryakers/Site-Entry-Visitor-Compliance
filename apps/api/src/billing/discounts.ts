// The discount on a site's subscription (decision 0104): a Stripe promotion
// code or coupon that Lowry made, entered at Checkout. Entrisa never applies,
// changes or removes one; it only reads what Stripe reports and shows it on
// Billing. No money is worked out here: the percent or amount is Stripe's.
import type { Discount } from '@app/shared';
import type Stripe from 'stripe';

export type DiscountDuration = 'forever' | 'once' | 'repeating';

/** What Billing needs to know about a discount, as Stripe reports it. */
export interface DiscountFacts {
  /** The coupon's name, or else the promotion code the customer entered. */
  name: string | null;
  percentOff: number | null;
  /** In cents (US dollars, like the prices). */
  amountOffCents: number | null;
  duration: DiscountDuration;
  /** When Stripe stops applying it (a repeating coupon); null for forever and once. */
  endsAt: Date | null;
}

const DURATIONS: ReadonlySet<string> = new Set(['forever', 'once', 'repeating']);

/**
 * The facts of the first discount Stripe lists on the subscription that comes
 * from a coupon with a percent or an amount off, or null when there is none.
 */
export function discountFacts(
  discounts: readonly (string | Stripe.Discount)[],
): DiscountFacts | null {
  for (const d of discounts) {
    if (typeof d === 'string') continue;
    const coupon = d.source.coupon;
    if (!coupon || typeof coupon === 'string' || !DURATIONS.has(coupon.duration)) continue;
    const percentOff = coupon.percent_off ?? null;
    const amountOffCents = percentOff === null ? (coupon.amount_off ?? null) : null;
    if (percentOff === null && amountOffCents === null) continue;
    const code =
      d.promotion_code && typeof d.promotion_code !== 'string' ? d.promotion_code.code : null;
    return {
      name: coupon.name?.trim() || code || null,
      percentOff,
      amountOffCents,
      duration: coupon.duration as DiscountDuration,
      endsAt: d.end ? new Date(d.end * 1000) : null,
    };
  }
  return null;
}

/** Reads the subscription's discount from Stripe (read only). Throws when Stripe cannot be read. */
export async function discountWith(
  subscriptions: {
    retrieve(
      id: string,
      params: Stripe.SubscriptionRetrieveParams,
    ): PromiseLike<{ discounts: (string | Stripe.Discount)[] }>;
  },
  subscriptionId: string,
): Promise<DiscountFacts | null> {
  const sub = await subscriptions.retrieve(subscriptionId, {
    expand: ['discounts.source.coupon', 'discounts.promotion_code'],
  });
  return discountFacts(sub.discounts);
}

/** The stored columns, as Billing reports them; null once the discount's end has passed. */
export function discountState(
  row: {
    discount_name: string | null;
    discount_percent_off: number | null;
    discount_amount_off_cents: number | null;
    discount_duration: string | null;
    discount_ends_at: Date | null;
  },
  now: Date,
): Discount | null {
  if (row.discount_duration === null || !DURATIONS.has(row.discount_duration)) return null;
  // Stripe's next event clears it; until then an ended discount is not shown.
  if (row.discount_ends_at && row.discount_ends_at.getTime() <= now.getTime()) return null;
  return {
    name: row.discount_name,
    percentOff: row.discount_percent_off,
    amountOffCents: row.discount_amount_off_cents,
    duration: row.discount_duration as DiscountDuration,
    endsAt: row.discount_ends_at?.toISOString() ?? null,
  };
}

/** The columns a webhook writes: all null when the subscription has no discount. */
export function discountColumns(facts: DiscountFacts | null) {
  return {
    discount_name: facts?.name ?? null,
    discount_percent_off: facts?.percentOff ?? null,
    discount_amount_off_cents: facts?.amountOffCents ?? null,
    discount_duration: facts?.duration ?? null,
    discount_ends_at: facts?.endsAt ?? null,
  };
}
