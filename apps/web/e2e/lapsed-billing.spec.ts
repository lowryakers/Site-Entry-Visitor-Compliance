// A lapsed site is never told to start a trial: only a site's first
// subscription has one. Its owner is asked to choose a plan, on the banner and
// on the QR screen. The browser suite's server has billing off, so the API's
// answer is the one a real lapsed site gives, set in flight.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import { TRIAL_DAYS } from '@app/shared/plans';

const lapsed = (status: 'unpaid' | 'canceled') => ({
  enabled: true,
  status,
  plan: 'monthly',
  trialEnd: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  qrActive: false,
  trialAvailable: false,
  deletesOn: status === 'canceled' ? new Date(Date.now() + 20 * 86_400_000).toISOString() : null,
});

const m = CATALOG.en;

for (const status of ['unpaid', 'canceled'] as const) {
  test(`${status}: asked to choose a plan, never to start a trial`, async ({ page }) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `lapsed-${status}`);
    await page.route('**/api/billing', (route) => route.fulfill({ json: lapsed(status) }));

    for (const path of ['/app', '/app/qr']) {
      await page.goto(path);
      const choose = page.getByRole('link', { name: m['billing.lapsedAction'], exact: true });
      await expect(choose.first()).toBeVisible();
      await expect(choose.first()).toHaveAttribute('href', /\/billing$/);
      await expect(page.getByText(m['billing.qrOffAction'])).toHaveCount(0);
      await expect(page.getByText(m['billing.qrOff'])).toHaveCount(0);
      // An unpaid site is told its QR code is off; a canceled one when its records go.
      if (status === 'unpaid')
        await expect(page.getByText(m['billing.lapsed']).first()).toBeVisible();
      await screenIsSound(page);
    }

    // The getting-started panel too: nothing on On site offers a trial.
    await page.goto('/app');
    await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
    for (const text of [
      m['start.trialAction'],
      m['start.trial'].replace('{days}', String(TRIAL_DAYS)),
      m['billing.qrOffAction'],
      'Start free trial',
      'Start your free',
    ])
      await expect(page.getByText(text, { exact: false }), text).toHaveCount(0);
    await expect(page.getByText(m['billing.lapsed']).first()).toBeVisible();
  });
}

test('the QR screen does not repeat the lapsed banner above its own notice', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'lapsed-qr');
  await page.route('**/api/billing', (route) => route.fulfill({ json: lapsed('unpaid') }));
  await page.goto('/app/qr');
  await expect(page.getByText(m['billing.lapsed'])).toHaveCount(1);
  await expect(
    page.getByRole('link', { name: m['billing.lapsedAction'], exact: true }),
  ).toHaveCount(1);
});
