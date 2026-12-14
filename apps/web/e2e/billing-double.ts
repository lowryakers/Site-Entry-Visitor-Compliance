// Billing switched on, for a browser suite whose own server has it off: the
// same stand-in billing-checkout-language.spec.ts uses (the API's answers,
// stubbed in the page), plus a stand-in for Stripe's Checkout page. Stripe is
// never called.
//
// What reaches the Checkout stand-in is checked against what the server would
// ask Stripe for: the request body goes through the API's own
// checkoutSessionParams, so the price id and the trial are the real ones.
import type { Page, Route } from '@playwright/test';
import type { Language, Plan } from '@app/shared';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { CurrentPrices } from '../../api/src/billing/prices.ts';
import { checkoutSessionParams } from '../../api/src/billing/provider.ts';

/** Stand-in Stripe price ids, one per plan. */
export const PRICE_IDS: Record<Plan, string> = {
  monthly: 'price_e2e_monthly',
  yearly: 'price_e2e_yearly',
};
/** The stand-in prices as the price resolver answers them: at PRICES (decision 0067). */
const CURRENT: CurrentPrices = {
  monthly: { id: PRICE_IDS.monthly, product: 'prod_e2e', unitAmountCents: PRICES.monthly * 100 },
  yearly: { id: PRICE_IDS.yearly, product: 'prod_e2e', unitAmountCents: PRICES.yearly * 100 },
};

/** Where Stripe sends the owner back after Subscribe: the server's success address. */
const SUCCESS_PATH = '/app/billing?started=1';
const DOUBLE_PATH = '/__checkout-double';

/**
 * Stripe's Checkout for a new subscription with a trial, on a phone, as the
 * owner meets it: the email is filled in from the account, so what is left is
 * these fields and the Subscribe button. Each is one action (decision 0056).
 * Link, Apple Pay and Google Pay, if turned on in Stripe, make it one tap.
 */
export const CHECKOUT_FIELDS = [
  'Card number',
  'Expiration (MM / YY)',
  'CVC',
  'Cardholder name',
  'ZIP',
] as const;
/** Every field, then Subscribe. */
export const CHECKOUT_ACTIONS = CHECKOUT_FIELDS.length + 1;
export const CHECKOUT_TITLE = 'Checkout (test stand-in for Stripe)';

export interface CheckoutSeen {
  plan: Plan;
  language: Language;
  price: string | undefined;
  trialDays: number | undefined;
}

const newSite = {
  enabled: true,
  status: null,
  plan: null,
  priceCents: null,
  trialEnd: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  cancelAt: null,
  qrActive: false,
  trialAvailable: true,
  deletesOn: null,
};

const trialing = (plan: Plan) => ({
  ...newSite,
  status: 'trialing',
  plan,
  priceCents: PRICES[plan] * 100,
  trialEnd: new Date(Date.now() + TRIAL_DAYS * 86_400_000).toISOString(),
  qrActive: true,
  trialAvailable: false,
});

const page_ = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Checkout</title></head>
<body style="font-family: sans-serif; padding: 16px">
<h1>${CHECKOUT_TITLE}</h1>
<form action="${SUCCESS_PATH.split('?')[0]}" method="get" style="display: grid; gap: 12px">
<input type="hidden" name="started" value="1">
${CHECKOUT_FIELDS.map((f) => `<label>${f}<br><input required style="min-height: 44px; width: 100%"></label>`).join('\n')}
<button type="submit" style="min-height: 44px">Subscribe</button>
</form></body></html>`;

/**
 * Turns billing on for the page: a new site with its trial available, until
 * the owner subscribes on the Checkout stand-in. Stripe's webhook then lands
 * at once, or only when `webhook()` is called (`webhookLate`).
 */
export async function billingOn(page: Page, options: { webhookLate?: boolean } = {}) {
  const seen: CheckoutSeen[] = [];
  let state: object = newSite;
  let subscribedTo: Plan | null = null;
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: state }));
  await page.route('**/api/billing/checkout', (route: Route) => {
    const body = route.request().postDataJSON() as { plan: Plan; language: Language };
    const params = checkoutSessionParams(
      {
        orgId: '00000000-0000-4000-8000-000000000001',
        email: 'owner@example.com',
        plan: body.plan,
        quantity: 1,
        withTrial: true,
        successUrl: new URL(SUCCESS_PATH, route.request().url()).toString(),
        cancelUrl: new URL('/app/billing', route.request().url()).toString(),
        language: body.language,
      },
      { prices: CURRENT, trialDays: TRIAL_DAYS },
    );
    seen.push({
      plan: body.plan,
      language: body.language,
      price: params.line_items?.[0]?.price,
      trialDays: params.subscription_data?.trial_period_days,
    });
    subscribedTo = body.plan;
    return route.fulfill({ json: { url: new URL(DOUBLE_PATH, route.request().url()).toString() } });
  });
  await page.route(`**${DOUBLE_PATH}`, (route: Route) =>
    route.fulfill({ contentType: 'text/html', body: page_ }),
  );
  // Back from Subscribe: the webhook has landed by now, unless it is late.
  await page.route(
    (url) => url.pathname === '/app/billing' && url.searchParams.has('started'),
    (route: Route) => {
      if (subscribedTo && !options.webhookLate) state = trialing(subscribedTo);
      return route.continue();
    },
  );
  return {
    seen,
    /** Stripe's webhook lands: billing shows the trial. */
    webhook: () => {
      if (subscribedTo) state = trialing(subscribedTo);
    },
  };
}

/** Fills Stripe's Checkout stand-in, one action per field; returns Subscribe for the last one. */
export function checkoutSteps(page: Page): (() => Promise<unknown>)[] {
  return [
    ...CHECKOUT_FIELDS.map((f) => () => page.getByLabel(f).fill(f === 'CVC' ? '123' : '4242')),
    () => page.getByRole('button', { name: 'Subscribe' }).click(),
  ];
}
