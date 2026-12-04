// The published plans, with no validation library, so the web app can show
// them. Decision 0010: one price per location, everything included.
export const PLANS = ['monthly', 'yearly'] as const;
export type PlanName = (typeof PLANS)[number];

/** Display prices in US dollars, per location. Stripe's price ids decide the actual charge. */
export const PRICES: Record<PlanName, number> = { monthly: 39, yearly: 390 };
export const TRIAL_DAYS = 14;
