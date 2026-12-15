// The published plans, with no validation library, so the web app can show
// them. Decision 0010: one price per location, everything included; decision
// 0067: $49 a month or $490 a year.
export const PLANS = ['monthly', 'yearly'] as const;
export type PlanName = (typeof PLANS)[number];

/**
 * Prices in US dollars, per location, for every new checkout. Stripe charges
 * the price found under PRICE_LOOKUP_KEYS, and checkout refuses to start unless
 * its amount is exactly this (decision 0067).
 */
export const PRICES: Record<PlanName, number> = { monthly: 49, yearly: 490 };

/**
 * The earlier prices. A site that subscribed at them keeps them (decision
 * 0067); its Billing page shows the amount stored with its subscription, never
 * this. Used only to explain the migration's backfill and in tests.
 */
export const LEGACY_PRICES: Record<PlanName, number> = { monthly: 39, yearly: 390 };

/** The lookup keys of the Stripe prices new checkouts use (decision 0067). */
export const PRICE_LOOKUP_KEYS: Record<PlanName, string> = {
  monthly: 'entrisa_location_monthly',
  yearly: 'entrisa_location_yearly',
};

export const TRIAL_DAYS = 14;

/**
 * Days after the first paid charge in which a full refund can be asked for
 * (decision 0080, Terms section 4). The server's window and the pricing clock
 * both read this.
 */
export const REFUND_DAYS = 60;

/**
 * The price a site's Billing page shows for a plan, in dollars: the amount its
 * own subscription is charged when known (an earlier price stays, decision
 * 0067), otherwise the published price of the plan being chosen.
 */
export function planPrice(plan: PlanName, priceCents: number | null | undefined): number {
  return priceCents != null && priceCents > 0 ? priceCents / 100 : PRICES[plan];
}
