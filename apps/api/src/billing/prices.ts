// Which Stripe prices new checkouts use (decision 0067). Each plan's price is
// found by its lookup key, never by an id in the environment, and is used only
// when Stripe's answer is exactly the published price: recurring, in US
// dollars, on the plan's interval, at PRICES[plan] * 100 cents. Anything else
// and checkout refuses to start, so a wrong price can never be charged.
//
// Subscriptions that already exist are never touched here: they keep whatever
// price they were created with, and the webhook reads their plan from the
// price's interval and their amount from the price itself.
import type { Plan } from '@app/shared';
import { PLANS, PRICE_LOOKUP_KEYS, PRICES } from '@app/shared/plans';
import type Stripe from 'stripe';

/** All this module may do with Stripe's prices: list. Never create, update or archive. */
export interface PricesClient {
  list(params: Stripe.PriceListParams): PromiseLike<{ data: Stripe.Price[] }>;
}

export interface CurrentPrice {
  id: string;
  product: string;
  unitAmountCents: number;
}

export type CurrentPrices = Record<Plan, CurrentPrice>;

/** No usable price for a plan: checkout answers 502 billing_unavailable. */
export class PriceUnavailableError extends Error {
  override name = 'PriceUnavailableError';
}

const INTERVAL: Record<Plan, Stripe.Price.Recurring.Interval> = {
  monthly: 'month',
  yearly: 'year',
};

/** How long an answer is used before Stripe is asked again. */
export const PRICE_CACHE_MS = 5 * 60_000;
/** At most one error line per this long, so a broken price does not flood the log. */
export const PRICE_LOG_EVERY_MS = 60_000;

/**
 * Why a price cannot be charged for a plan, or null when it can. The words
 * name the plan and the rule, never the price's id.
 */
export function priceProblem(plan: Plan, price: Stripe.Price | undefined): string | null {
  const key = PRICE_LOOKUP_KEYS[plan];
  if (!price) return `no active price has the lookup key ${key}`;
  if (!price.active) return `the ${plan} price is not active`;
  if (price.type !== 'recurring' || !price.recurring) return `the ${plan} price is not recurring`;
  if (price.currency !== 'usd') return `the ${plan} price is not in US dollars`;
  if (price.recurring.interval !== INTERVAL[plan] || price.recurring.interval_count !== 1)
    return `the ${plan} price is not billed every ${INTERVAL[plan]}`;
  const expected = PRICES[plan] * 100;
  if (price.unit_amount !== expected)
    return `the ${plan} price is ${String(price.unit_amount)} cents, not ${String(expected)} (PRICES)`;
  return null;
}

const productOf = (price: Stripe.Price) =>
  typeof price.product === 'string' ? price.product : price.product.id;

/** Reads Stripe's answer for both lookup keys; throws PriceUnavailableError on any problem. */
export function currentPricesFrom(data: Stripe.Price[]): CurrentPrices {
  const problems: string[] = [];
  const found: Partial<CurrentPrices> = {};
  for (const plan of PLANS) {
    const price = data.find((p) => p.lookup_key === PRICE_LOOKUP_KEYS[plan] && p.active);
    const problem = priceProblem(plan, price);
    if (problem || !price) problems.push(problem ?? `no ${plan} price`);
    else
      found[plan] = {
        id: price.id,
        product: productOf(price),
        unitAmountCents: price.unit_amount ?? 0,
      };
  }
  const { monthly, yearly } = found;
  if (problems.length > 0 || !monthly || !yearly)
    throw new PriceUnavailableError(problems.join('; '));
  if (monthly.product !== yearly.product)
    throw new PriceUnavailableError('the monthly and yearly prices are on different products');
  return { monthly, yearly };
}

export interface PriceResolverOptions {
  /** Error-level log; called at most once per PRICE_LOG_EVERY_MS. */
  logError: (message: string) => void;
  /** The clock, for tests. */
  now?: () => number;
}

export interface PriceResolver {
  /** Both current prices. Throws PriceUnavailableError when either cannot be charged. */
  current(): Promise<CurrentPrices>;
}

/**
 * Asks Stripe for the prices under both lookup keys, and remembers a good
 * answer for five minutes. When Stripe cannot be reached, the last good answer
 * is used (it was checked against PRICES); when Stripe answers with a price
 * that fails the check, or none, nothing is used and checkout refuses.
 * Concurrent callers share one request.
 */
export function priceResolver(prices: PricesClient, options: PriceResolverOptions): PriceResolver {
  const now = options.now ?? Date.now;
  let good: { prices: CurrentPrices; at: number } | null = null;
  let inFlight: Promise<CurrentPrices> | null = null;
  let lastLogAt = -Infinity;

  const report = (message: string) => {
    const t = now();
    if (t - lastLogAt < PRICE_LOG_EVERY_MS) return;
    lastLogAt = t;
    options.logError(`Stripe prices: ${message}; new checkouts are refused until this is fixed`);
  };

  const lookUp = async (): Promise<CurrentPrices> => {
    let data: Stripe.Price[];
    try {
      ({ data } = await prices.list({
        lookup_keys: PLANS.map((plan) => PRICE_LOOKUP_KEYS[plan]),
        active: true,
        limit: 10,
      }));
    } catch (err) {
      if (good) return good.prices;
      const message = `could not be read (${(err as Error).message.slice(0, 200)})`;
      report(message);
      throw new PriceUnavailableError(message);
    }
    try {
      const current = currentPricesFrom(data);
      good = { prices: current, at: now() };
      return current;
    } catch (err) {
      good = null;
      report((err as Error).message);
      throw err;
    }
  };

  return {
    current() {
      if (good && now() - good.at < PRICE_CACHE_MS) return Promise.resolve(good.prices);
      inFlight ??= lookUp().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}
