// The price went from $39 / $390 to $49 / $490 (decision 0067). A site that
// subscribed earlier keeps its price, and its Billing page says so: the amount
// comes from its own subscription (priceCents), never from today's PRICES. A
// new owner choosing a plan sees PRICES. The browser suite's server has
// billing off, so billing is stubbed as billing-checkout-language.spec.ts does.
import type { Route } from '@playwright/test';
import { LEGACY_PRICES, PRICES } from '@app/shared/plans';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';

const DAY = 86_400_000;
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
const subscribed = (
  plan: 'monthly' | 'yearly',
  priceCents: number,
  status: 'active' | 'trialing' = 'active',
) => ({
  ...newSite,
  status,
  plan,
  priceCents,
  trialEnd: status === 'trialing' ? new Date(Date.now() + 5 * DAY).toISOString() : null,
  currentPeriodEnd: new Date(Date.now() + 200 * DAY).toISOString(),
  qrActive: true,
  trialAvailable: false,
});

test.beforeEach(async ({ page }) => {
  await useLanguage(page, 'en');
});

test('a site that subscribed at $390 a year still sees $390, never the new price', async ({
  page,
}, testInfo) => {
  await signUpSite(page, 'grandfathered-yearly');
  await page.route('**/api/billing', (route: Route) =>
    route.fulfill({ json: subscribed('yearly', LEGACY_PRICES.yearly * 100) }),
  );
  await page.goto('/app/billing');
  await expect(page.getByText('$390 per location per year')).toBeVisible();
  await expect(page.getByText(`$${String(PRICES.yearly)}`)).toHaveCount(0);
  await screenIsSound(page);
  await page.screenshot({ path: testInfo.outputPath('billing-grandfathered-yearly.png') });
});

test('a site on a $39 monthly trial sees $39 as its plan and its first charge', async ({
  page,
}, testInfo) => {
  await signUpSite(page, 'grandfathered-monthly');
  await page.route('**/api/billing', (route: Route) =>
    route.fulfill({ json: subscribed('monthly', LEGACY_PRICES.monthly * 100, 'trialing') }),
  );
  await page.goto('/app/billing');
  await expect(page.getByText('$39 per location per month')).toBeVisible();
  await expect(page.getByText(/Your payment method is charged \$39 on /)).toBeVisible();
  await expect(page.getByText(`$${String(PRICES.monthly)}`)).toHaveCount(0);
  await screenIsSound(page);
  await page.screenshot({ path: testInfo.outputPath('billing-grandfathered-monthly.png') });
});

test('a site that subscribed at today’s price sees $490 a year', async ({ page }) => {
  await signUpSite(page, 'current-yearly');
  await page.route('**/api/billing', (route: Route) =>
    route.fulfill({ json: subscribed('yearly', PRICES.yearly * 100) }),
  );
  await page.goto('/app/billing');
  await expect(page.getByText('$490 per location per year')).toBeVisible();
});

test('a new owner choosing a plan sees $49 a month and $490 a year', async ({ page }, testInfo) => {
  await signUpSite(page, 'new-owner-price');
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: newSite }));
  await page.goto('/app/billing');
  await expect(page.getByText('$49 per location per month')).toBeVisible();
  await expect(page.getByText('$490 per location per year')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start free trial, $49 a month' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start free trial, $490 a year' })).toBeVisible();
  await screenIsSound(page);
  await page.screenshot({ path: testInfo.outputPath('billing-new-owner.png') });
});
