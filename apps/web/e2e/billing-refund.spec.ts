// The 60-day full refund (decision 0080): the line and button on Billing while
// the refund can be had, the confirm screen, and the done screen, in English
// and Spanish, on a phone and a desk. The browser suite's server has billing
// off, so billing and the refund routes are stubbed with what the API answers.
import { mkdirSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

// Saved where CI uploads them, one set per device (apps/web/.e2e/screenshots/).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const DAY = 86_400_000;
const renews = new Date(Date.now() + 20 * DAY).toISOString();
const active = {
  enabled: true,
  status: 'active',
  plan: 'monthly',
  priceCents: 4900,
  trialEnd: null,
  currentPeriodEnd: renews,
  cancelAtPeriodEnd: false,
  cancelAt: null,
  qrActive: true,
  trialAvailable: false,
  deletesOn: null,
};
// Feb 12 and Mar 14 at noon UTC: the same day in Denver.
const offer = {
  state: 'eligible',
  refundBy: '2027-02-12T12:00:00.000Z',
  amountCents: 14700,
  recordsUntil: '2027-03-14T12:00:00.000Z',
  timeZone: 'America/Denver',
};
const refunded = {
  amountCents: 14700,
  refundedAt: '2027-02-12T12:00:00.000Z',
  recordsUntil: '2027-03-14T12:00:00.000Z',
  timeZone: 'America/Denver',
};
const DATES = {
  en: { by: 'Feb 12, 2027', until: 'Mar 14, 2027' },
  es: { by: '12 feb 2027', until: '14 mar 2027' },
} as const;
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);

async function stub(page: Page, guarantee: object = offer) {
  const seen = { guarantee: 0, refunds: [] as unknown[] };
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: active }));
  await page.route('**/api/billing/guarantee', (route: Route) => {
    seen.guarantee += 1;
    return route.fulfill({ json: guarantee });
  });
  await page.route('**/api/billing/guarantee/refund', (route: Route) => {
    seen.refunds.push(route.request().postDataJSON());
    return route.fulfill({ json: refunded });
  });
  return seen;
}

const WIDTHS = [390, 1280];

for (const language of ['en', 'es'] as const) {
  const l = CATALOG[language];
  test(`${language}: Billing offers the full refund, the owner confirms, and sees it done`, async ({
    page,
  }, testInfo) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `refund-${language}`);
    await useLanguage(page, language);
    mkdirSync(SHOTS, { recursive: true });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const seen = await stub(page);
      await page.goto('/app/billing');
      await expect(
        page.getByText(fill(l['billing.refundLine'], { date: DATES[language].by })),
      ).toBeVisible();
      const ask = page.getByRole('link', { name: l['billing.refundButton'] });
      const box = await ask.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      await screenIsSound(page);
      await page.screenshot({
        path: new URL(
          `${testInfo.project.name}-refund-billing-${language}-${String(width)}.png`,
          SHOTS,
        ).pathname,
        fullPage: true,
      });

      await ask.click();
      await expect(page).toHaveURL(/\/app\/billing\/refund$/);
      await expect(
        page.getByRole('heading', { name: fill(l['refund.question'], { amount: '$147.00' }) }),
      ).toBeVisible();
      await expect(
        page.getByText(fill(l['refund.records'], { date: DATES[language].until })),
      ).toBeVisible();
      const confirm = page.getByRole('button', { name: l['refund.confirm'] });
      expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await screenIsSound(page);
      await page.screenshot({
        path: new URL(
          `${testInfo.project.name}-refund-confirm-${language}-${String(width)}.png`,
          SHOTS,
        ).pathname,
        fullPage: true,
      });

      await confirm.click();
      await expect(
        page.getByRole('heading', { name: fill(l['refund.done'], { amount: '$147.00' }) }),
      ).toBeVisible();
      await expect(page.getByText(l['refund.doneStatement'])).toBeVisible();
      await expect(
        page.getByText(fill(l['refund.doneRecords'], { date: DATES[language].until })),
      ).toBeVisible();
      // The browser sends the language for the owner's email, and nothing else.
      expect(seen.refunds).toEqual([{ language }]);
      await screenIsSound(page);
      await page.screenshot({
        path: new URL(
          `${testInfo.project.name}-refund-done-${language}-${String(width)}.png`,
          SHOTS,
        ).pathname,
        fullPage: true,
      });
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
}

test('after the window, Billing shows no refund line and the refund address goes back to Billing', async ({
  page,
}) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await signUpSite(page, 'refund-closed');
  await stub(page, { state: 'none' });
  await page.goto('/app/billing');
  await expect(page.getByRole('button', { name: m['billing.manage'] })).toBeVisible();
  await expect(page.getByRole('link', { name: m['billing.refundButton'] })).toHaveCount(0);
  await page.goto('/app/billing/refund');
  await expect(page).toHaveURL(/\/app\/billing$/);
});

test('a trial is never offered the refund, and Billing does not ask', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refund-trial');
  const seen = await stub(page);
  await page.unroute('**/api/billing');
  await page.route('**/api/billing', (route: Route) =>
    route.fulfill({
      json: { ...active, status: 'trialing', trialEnd: renews },
    }),
  );
  await page.goto('/app/billing');
  await expect(page.getByRole('button', { name: CATALOG.en['billing.manage'] })).toBeVisible();
  await expect(page.getByRole('link', { name: CATALOG.en['billing.refundButton'] })).toHaveCount(0);
  expect(seen.guarantee).toBe(0);
});

test('a refund that fails says so, with the support email, and can be tried again', async ({
  page,
}) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await signUpSite(page, 'refund-fails');
  await stub(page);
  await page.unroute('**/api/billing/guarantee/refund');
  await page.route('**/api/billing/guarantee/refund', (route) =>
    route.fulfill({ status: 502, json: { error: { code: 'billing_unavailable', message: 'x' } } }),
  );
  await page.goto('/app/billing/refund');
  await page.getByRole('button', { name: m['refund.confirm'] }).click();
  await expect(page.getByRole('alert')).toContainText('hello@entrisa.com');
  await expect(page.getByRole('button', { name: m['refund.confirm'] })).toBeEnabled();
});
