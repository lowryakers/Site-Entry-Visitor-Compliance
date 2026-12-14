// Cancel with no trap (decision 0069). From Billing, cancelling takes three
// taps: "Cancel plan", "Skip and cancel", and Stripe's own confirm (the billing
// double stands in for Stripe; it is never called). A reason is optional, and
// one picked still brings the offer that fits it (decision 0038). The screen
// says first that nothing more is charged and until when records can be
// downloaded, and offers every record to download now through the visit log's
// own export routes.
import { mkdirSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { RETENTION_REASONS, type RetentionReason } from '@app/shared/retention';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { CANCEL_TITLE, cancelOn } from './billing-double.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
const DAY = 86_400_000;
/** Kept for review by CI on every device, iPhone included (the e2e-screenshots artifacts). */
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

/** The offer Stripe's cancel page shows for each reason (decision 0038), by coupon id. */
const OFFER: Record<RetentionReason, string | null> = {
  too_expensive: 'entrisa_retention_50_3mo',
  not_using: 'entrisa_retention_1mo_free',
  temporary: 'entrisa_retention_1mo_free',
  missing_feature: null,
  switching: null,
  other: null,
};

/** The history the cancel page lists, in place of the server's answer. */
async function historyIs(page: Page, ranges: { from: string; to: string }[]) {
  await page.route('**/api/staff/exports/history', (route: Route) =>
    route.fulfill({ json: { ranges } }),
  );
}

/** A calendar day on this device, as the visit log's export uses. */
const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA').format(new Date(ms));

/** The date the page shows, as it formats it (dateStyle medium). */
const shown = (language: string, ms: number) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(ms));

test('three taps from Billing to Stripe’s confirm, with no reason given', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-three-taps');
  const { sent } = await cancelOn(page);
  await page.goto('/app/billing');
  await expect(page.getByRole('heading', { name: m['billing.title'] })).toBeVisible();

  const taps = [
    () => page.getByRole('link', { name: m['billing.cancel'] }).click(),
    () => page.getByRole('button', { name: m['cancel.skip'] }).click(),
    () => page.getByRole('button', { name: 'Cancel plan', exact: true }).click(),
  ];
  let count = 0;
  for (const tap of taps) {
    await tap();
    count += 1;
    if (count === 2) {
      // Straight to Stripe's cancel page, with no offer: none was asked for.
      await expect(page.getByRole('heading', { name: CANCEL_TITLE })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Special offer' })).toHaveCount(0);
    }
  }
  expect(count).toBe(3);
  expect(sent).toEqual([{}]);
  // Back on Billing, cancelled: confirmed, and the plan's end shown.
  await expect(page).toHaveURL(/\/app\/billing$/);
  await expect(page.getByText(m['billing.cancelled'], { exact: true })).toBeVisible();
});

test('a picked reason still reaches the offer that fits it; skipping never does', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-offer');
  const { sent } = await cancelOn(page);
  for (const reason of RETENTION_REASONS) {
    await page.goto('/app/billing/cancel');
    await page.getByRole('radio', { name: m[`cancel.reason.${reason}`] }).check();
    await page.getByRole('button', { name: m['cancel.continue'] }).click();
    await expect(page.getByRole('heading', { name: CANCEL_TITLE })).toBeVisible();
    const offer = page.getByRole('region', { name: 'Special offer' });
    if (OFFER[reason]) await expect(offer).toContainText(OFFER[reason]);
    else await expect(offer).toHaveCount(0);
    expect(sent.at(-1)?.reason).toBe(reason);
  }
  // A reason picked, then "Skip and cancel": skipping sends none, so no offer.
  await page.goto('/app/billing/cancel');
  await page.getByRole('radio', { name: m['cancel.reason.too_expensive'] }).check();
  await page.getByRole('button', { name: m['cancel.skip'] }).click();
  await expect(page.getByRole('heading', { name: CANCEL_TITLE })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Special offer' })).toHaveCount(0);
  expect(sent.at(-1)).toEqual({});
  // Continue with nothing picked works too, and sends no reason.
  await page.goto('/app/billing/cancel');
  await page.getByRole('button', { name: m['cancel.continue'] }).click();
  await expect(page.getByRole('heading', { name: CANCEL_TITLE })).toBeVisible();
  expect(sent.at(-1)).toEqual({});
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: what cancelling means, and everything to download, come first`, async ({
    page,
  }, testInfo) => {
    const l = CATALOG[language];
    await useLanguage(page, 'en');
    await signUpSite(page, `cancel-top-${language}`);
    await useLanguage(page, language);
    const { end } = await cancelOn(page);
    const today = Date.now();
    await historyIs(page, [{ from: localDay(today - 30 * DAY), to: localDay(today) }]);
    await page.goto('/app/billing/cancel');
    await expect(page.getByRole('heading', { name: l['cancel.title'] })).toBeFocused();

    // Nothing more is charged after the period's end; records stay 30 days past it.
    const ends = Date.parse(end);
    await expect(
      page.getByText(l['cancel.noCharge'].replace('{date}', shown(language, ends))),
    ).toBeVisible();
    await expect(
      page.getByText(
        l['cancel.recordsUntil']
          .replace('{date}', shown(language, ends + 30 * DAY))
          .replace('{days}', '30'),
      ),
    ).toBeVisible();

    // One packet and one spreadsheet, through the visit log's own export routes.
    const section = page.getByRole('region', { name: l['cancel.download.title'] });
    const pdf = section.getByRole('link', { name: l['export.pdf'] });
    const csv = section.getByRole('link', { name: l['export.csv'] });
    const query = `from=${localDay(today - 30 * DAY)}&to=${localDay(today)}&language=${language}`;
    await expect(pdf).toHaveAttribute('href', `/api/staff/exports/visits.pdf?${query}`);
    await expect(csv).toHaveAttribute('href', `/api/staff/exports/visits.csv?${query}`);

    // It all comes before the question, and the question says it is optional.
    const [notice, download, legend] = await Promise.all([
      page.getByText(l['cancel.noCharge'].split('{date}')[0] ?? '').boundingBox(),
      section.boundingBox(),
      page.getByText(l['cancel.legend']).boundingBox(),
    ]);
    expect(notice?.y ?? 0).toBeLessThan(download?.y ?? 0);
    expect(download?.y ?? 0).toBeLessThan(legend?.y ?? 0);

    // Every control a person taps is at least 44 by 44.
    for (const control of [
      ...(await page.locator('fieldset label').all()),
      page.getByRole('button', { name: l['cancel.skip'] }),
      page.getByRole('button', { name: l['cancel.continue'] }),
      page.getByRole('link', { name: l['cancel.keep'] }),
      pdf,
      csv,
    ]) {
      const box = await control.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await screenIsSound(page);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({
      path: new URL(`${testInfo.project.name}-cancel-${language}.png`, SHOTS).pathname,
      fullPage: true,
    });

    // A history longer than a year: a pair per year, each named by its dates.
    await page.unroute('**/api/staff/exports/history');
    const ranges = [
      { from: localDay(today - 364 * DAY), to: localDay(today) },
      { from: localDay(today - 500 * DAY), to: localDay(today - 365 * DAY) },
    ];
    await historyIs(page, ranges);
    await page.reload();
    await expect(section.getByText(l['cancel.download.years'])).toBeVisible();
    await expect(section.getByRole('link')).toHaveCount(4);
    const pdfName = l['export.pdf'].replace(/[()]/g, '\\$&');
    for (const r of ranges) {
      const pair = section.locator(`a[href*="from=${r.from}&to=${r.to}&"]`);
      await expect(pair).toHaveCount(2);
      await expect(pair.first()).toHaveAccessibleName(new RegExp(`^${pdfName}, `));
    }
    await screenIsSound(page);
    await page.screenshot({
      path: new URL(`${testInfo.project.name}-cancel-years-${language}.png`, SHOTS).pathname,
      fullPage: true,
    });
  });
}

test('the download is the real export: a new site has nothing yet, and a range downloads', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-download');
  await cancelOn(page);
  // The server's own answer for a site with no visits.
  await page.goto('/app/billing/cancel');
  const section = page.getByRole('region', { name: m['cancel.download.title'] });
  await expect(section.getByText(m['cancel.download.none'])).toBeVisible();
  // A range, downloaded through the visit log's export route as it is.
  const today = localDay(Date.now());
  await historyIs(page, [{ from: today, to: today }]);
  await page.reload();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    section.getByRole('link', { name: m['export.pdf'] }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`visits-${today}-to-${today}.pdf`);
});
