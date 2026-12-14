// Starting the free trial sends the app's language with the plan, so Stripe's
// Checkout page and its charge line match it (decision 0042). The browser
// suite's server has billing off, so billing and checkout are stubbed; Stripe
// is never called.
import type { Route } from '@playwright/test';
import { PRICES } from '@app/shared/plans';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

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

for (const language of ['en', 'es'] as const) {
  test(`${language}: "Start free trial" sends the plan and the language`, async ({ page }) => {
    const l = CATALOG[language];
    await useLanguage(page, 'en');
    await signUpSite(page, `checkout-${language}`);
    await useLanguage(page, language);
    await page.route('**/api/billing', (route: Route) => route.fulfill({ json: newSite }));
    const bodies: unknown[] = [];
    await page.route('**/api/billing/checkout', (route: Route) => {
      bodies.push(route.request().postDataJSON());
      // Stand in for Stripe's page: somewhere on our own site.
      return route.fulfill({ json: { url: new URL('/app/visits', page.url()).toString() } });
    });
    await page.goto('/app/billing');
    await page
      .getByRole('button', {
        name: l['billing.startMonthly'].replace('{price}', String(PRICES.monthly)),
      })
      .click();
    await expect(page).toHaveURL(/\/app\/visits$/);
    expect(bodies).toEqual([{ plan: 'monthly', language }]);
  });
}
