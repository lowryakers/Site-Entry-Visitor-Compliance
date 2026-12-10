// A plan set to end (a trial cancelled in Stripe's portal arrives with
// cancel_at) says when it ends and that no charge comes, never "your card is
// charged". "Cancel plan" opens Stripe's cancel flow, and coming back with
// ?cancelled=1 confirms it and reads billing again until it shows (decision
// 0037). The browser suite's server has billing off, so billing is set in flight.
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const DAY = 86_400_000;
const trialEnd = new Date(Date.now() + 14 * DAY).toISOString();
const trial = (cancelling: boolean) => ({
  enabled: true,
  status: 'trialing',
  plan: 'monthly',
  trialEnd,
  currentPeriodEnd: trialEnd,
  cancelAtPeriodEnd: cancelling,
  cancelAt: cancelling ? trialEnd : null,
  qrActive: true,
  trialAvailable: false,
  deletesOn: null,
});

/** Answers /api/billing with each state in turn (the last one repeats), and counts the reads. */
async function billingSequence(page: Page, states: object[]) {
  const reads = { count: 0 };
  await page.route('**/api/billing', (route: Route) => {
    const state = states[Math.min(reads.count, states.length - 1)];
    reads.count += 1;
    return route.fulfill({ json: state });
  });
  return reads;
}

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];
  test(`${language}: a trial set to end says when, and that no charge comes`, async ({
    page,
  }, testInfo) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `cancel-at-${language}`);
    await useLanguage(page, language); // registered last, so it wins on the next page load
    await billingSequence(page, [trial(true)]);
    await page.goto('/app/billing');
    const [before, after] = m['billing.endsNoCharge'].split('{date}');
    await expect(page.getByText(before ?? '', { exact: false })).toBeVisible();
    await expect(page.getByText((after ?? '').trim(), { exact: false })).toBeVisible();
    // Never the first-charge line, and nothing left to cancel.
    const [charged] = m['billing.firstCharge'].split('$');
    await expect(page.getByText(charged ?? '', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('link', { name: m['billing.cancel'] })).toHaveCount(0);
    await expect(page.getByRole('button', { name: m['billing.manage'] })).toBeVisible();
    await screenIsSound(page);
    await page.screenshot({ path: testInfo.outputPath(`trial-ending-${language}.png`) });
  });
}

const m = CATALOG.en;

test('"Cancel plan" is a link to the reason step, under the manage button', async ({
  page,
}, testInfo) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-plan');
  await billingSequence(page, [trial(false)]);
  await page.goto('/app/billing');
  // A running trial that is not set to end still shows its first charge.
  await expect(page.getByText(m['billing.firstCharge'].split('$')[0] ?? '')).toBeVisible();
  const manage = page.getByRole('button', { name: m['billing.manage'] });
  const cancel = page.getByRole('link', { name: m['billing.cancel'] });
  await expect(cancel).toHaveAttribute('href', /\/billing\/cancel$/);
  const [manageBox, cancelBox] = [await manage.boundingBox(), await cancel.boundingBox()];
  expect(cancelBox?.y ?? 0).toBeGreaterThan((manageBox?.y ?? 0) + (manageBox?.height ?? 0));
  expect(cancelBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await screenIsSound(page);
  await page.screenshot({ path: testInfo.outputPath('cancel-plan-en.png') });
  await cancel.click();
  await expect(page).toHaveURL(/\/app\/billing\/cancel$/);
  await expect(page.getByRole('heading', { name: m['cancel.title'] })).toBeVisible();
});

const notice = (
  page: Page,
  key: 'billing.checking' | 'billing.cancelled' | 'billing.stillActive',
) => page.getByText(m[key], { exact: true });

test('back from cancelling: checking first, then confirmed once billing shows it', async ({
  page,
}, testInfo) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancelled-back');
  // The webhook lands a moment after Stripe sends the owner back.
  const reads = await billingSequence(page, [trial(false), trial(false), trial(true)]);
  await page.goto('/app/billing?cancelled=1');
  await expect(notice(page, 'billing.checking')).toBeVisible();
  await expect(notice(page, 'billing.cancelled')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(m['billing.endsNoCharge'].split('{date}')[0] ?? '')).toBeVisible();
  expect(reads.count).toBeGreaterThanOrEqual(3);
  await expect(page.getByRole('link', { name: m['billing.cancel'] })).toHaveCount(0);
  await screenIsSound(page);
  await page.screenshot({ path: testInfo.outputPath('cancelled-en.png') });
});

test('redeemed is not reported as cancelled', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'redeemed-back');
  // Stripe's "Redeem offer" also comes back with ?cancelled=1; billing never shows an end.
  await billingSequence(page, [trial(false)]);
  await page.goto('/app/billing?cancelled=1');
  await expect(notice(page, 'billing.checking')).toBeVisible();
  await expect(notice(page, 'billing.stillActive')).toBeVisible({ timeout: 15_000 });
  await expect(notice(page, 'billing.cancelled')).toHaveCount(0);
  await screenIsSound(page);
});

test('replaceState clears cancelled=1', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancelled-reload');
  await billingSequence(page, [trial(true)]);
  await page.goto('/app/billing?cancelled=1');
  await expect(notice(page, 'billing.cancelled')).toBeVisible();
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await page.reload();
  await expect(page.getByText(m['billing.endsNoCharge'].split('{date}')[0] ?? '')).toBeVisible();
  await expect(notice(page, 'billing.cancelled')).toHaveCount(0);
  await expect(notice(page, 'billing.checking')).toHaveCount(0);
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: canceled status hides the ends-on line`, async ({ page }) => {
    const l = CATALOG[language];
    await useLanguage(page, 'en');
    await signUpSite(page, `canceled-ends-${language}`);
    await useLanguage(page, language);
    await billingSequence(page, [
      { ...trial(true), status: 'canceled', qrActive: false, deletesOn: trialEnd },
    ]);
    await page.goto('/app/billing');
    await expect(page.getByText(l['billing.status.canceled']).first()).toBeVisible();
    await expect(
      page.getByText(l['billing.endsNoCharge'].split('{date}')[0] ?? '', { exact: false }),
    ).toHaveCount(0);
  });
}

test('billing is read again when the tab comes back', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'billing-focus');
  const reads = await billingSequence(page, [trial(false), trial(true)]);
  await page.goto('/app/billing');
  await expect(page.getByRole('link', { name: m['billing.cancel'] })).toBeVisible();
  const before = reads.count;
  // The page listens from an effect that runs just after it paints, so the
  // events are sent again on each poll rather than once (a slow browser can
  // show the link before the listener is there). Only these events re-read.
  await expect
    .poll(async () => {
      await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });
      return reads.count;
    })
    .toBeGreaterThan(before);
  await expect(page.getByText(m['billing.endsNoCharge'].split('{date}')[0] ?? '')).toBeVisible();
});
