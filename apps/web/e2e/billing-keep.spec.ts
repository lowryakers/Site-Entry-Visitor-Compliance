// "Keep my plan" and coming back from Stripe's plain portal (decision 0041). A
// plan set to end is kept from Billing, without Stripe's portal; "Cancel plan"
// shows only while nothing is scheduled; back from the portal, one notice says
// where the plan stands. The browser suite's server has billing off, so
// billing and the resume route are stubbed.
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const DAY = 86_400_000;
const end = new Date(Date.now() + 14 * DAY).toISOString();
const plan = (ending: boolean) => ({
  enabled: true,
  status: 'trialing',
  plan: 'monthly',
  trialEnd: end,
  currentPeriodEnd: end,
  cancelAtPeriodEnd: ending,
  cancelAt: ending ? end : null,
  qrActive: true,
  trialAvailable: false,
  deletesOn: null,
});

/** Answers /api/billing with each state in turn (the last one repeats). */
async function billingSequence(page: Page, states: object[]) {
  const reads = { count: 0 };
  await page.unroute('**/api/billing');
  await page.route('**/api/billing', (route: Route) => {
    const state = states[Math.min(reads.count, states.length - 1)];
    reads.count += 1;
    return route.fulfill({ json: state });
  });
  return reads;
}

const WIDTHS = [390, 1280];
const m = CATALOG.en;

for (const language of ['en', 'es'] as const) {
  const l = CATALOG[language];
  test(`${language}: a plan set to end is kept from Billing, without Stripe’s portal`, async ({
    page,
  }, testInfo) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `keep-${language}`);
    await useLanguage(page, language);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await billingSequence(page, [plan(true)]);
      let resumed = 0;
      await page.unroute('**/api/billing/resume');
      await page.route('**/api/billing/resume', async (route) => {
        resumed += 1;
        // Stripe's webhook lands: billing now shows nothing scheduled.
        await billingSequence(page, [plan(false)]);
        return route.fulfill({ json: { resumed: true } });
      });
      await page.goto('/app/billing');
      const keep = page.getByRole('button', { name: l['billing.keep'] });
      await expect(keep).toBeVisible();
      expect((await keep.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(page.getByRole('link', { name: l['billing.cancel'] })).toHaveCount(0);
      await expect(page.getByRole('button', { name: l['billing.manage'] })).toBeVisible();
      await screenIsSound(page);
      await page.screenshot({ path: testInfo.outputPath(`keep-${language}-${String(width)}.png`) });
      await keep.click();
      await expect(page.getByRole('status').filter({ hasText: l['billing.kept'] })).toBeVisible();
      expect(resumed).toBe(1);
      // Kept: nothing scheduled, so "Cancel plan" is back and "Keep my plan" is gone.
      await expect(page.getByRole('link', { name: l['billing.cancel'] })).toBeVisible();
      await expect(keep).toHaveCount(0);
    }
  });
}

test('a running plan offers "Cancel plan" (the reason step), not "Keep my plan"', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'keep-running');
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await billingSequence(page, [plan(false)]);
    await page.goto('/app/billing');
    await expect(page.getByRole('button', { name: m['billing.keep'] })).toHaveCount(0);
    await page.getByRole('link', { name: m['billing.cancel'] }).click();
    await expect(page).toHaveURL(/\/app\/billing\/cancel$/);
  }
});

test('a failed "Keep my plan" says so, with the support email', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'keep-fails');
  await billingSequence(page, [plan(true)]);
  await page.route('**/api/billing/resume', (route) =>
    route.fulfill({ status: 502, json: { error: { code: 'upstream', message: 'down' } } }),
  );
  await page.goto('/app/billing');
  await page.getByRole('button', { name: m['billing.keep'] }).click();
  await expect(page.getByRole('alert')).toContainText('hello@entrisa.com');
  await expect(page.getByRole('button', { name: m['billing.keep'] })).toBeEnabled();
});

for (const [state, ending] of [
  ['set to end', true],
  ['active', false],
] as const) {
  test(`back from the portal with a plan ${state}: one notice, and the address is cleaned`, async ({
    page,
  }, testInfo) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `portal-${ending ? 'ending' : 'active'}`);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await billingSequence(page, [plan(ending)]);
      await page.goto('/app/billing?returned=portal');
      const notice = ending
        ? (m['billing.endsNoCharge'].split('{date}')[0] ?? '')
        : m['billing.active'];
      await expect(page.getByRole('status').filter({ hasText: notice })).toBeVisible();
      await expect.poll(() => new URL(page.url()).search).toBe('');
      await screenIsSound(page);
      await page.screenshot({
        path: testInfo.outputPath(`returned-${ending ? 'ending' : 'active'}-${String(width)}.png`),
      });
    }
  });
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: the manage button no longer invites cancelling there`, async ({ page }) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `manage-${language}`);
    await useLanguage(page, language);
    await billingSequence(page, [plan(false)]);
    await page.goto('/app/billing');
    await expect(
      page.getByRole('button', {
        name:
          language === 'en'
            ? 'Manage payment method, invoices and plan'
            : 'Administrar método de pago, facturas y plan',
      }),
    ).toBeVisible();
  });
}
