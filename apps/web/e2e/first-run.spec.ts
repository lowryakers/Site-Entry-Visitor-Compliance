// The first screens a new site and its first visitor meet, in the states the
// browser suite's own server (billing off) never produces: the API's answers
// are stood in for, exactly as the real API gives them.
import { PRICES } from '@app/shared/plans';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

/** The shared button tones (app.css, decision 0129). */
const FILLED = /\bbtn-primary\b/;
const FILLED_START = /\bbtn-cta\b/;
const OUTLINED = /\bbtn-secondary\b/;

const m = CATALOG.en;

const billing = (qrActive: boolean) => ({
  enabled: true,
  status: qrActive ? 'trialing' : null,
  plan: qrActive ? 'monthly' : null,
  trialEnd: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  qrActive,
  trialAvailable: !qrActive,
  deletesOn: null,
});

test('the checklist starts with the trial, and only the next step is the filled button', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `firstrun-${info.project.name}`);
  await page.route('**/api/billing', (route) => route.fulfill({ json: billing(false) }));
  await page.goto('/app');
  const steps = page
    .getByRole('list')
    .filter({ hasText: m['start.posterAction'] })
    .getByRole('listitem');
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText(m['start.trial'].replace('{days}', '14'));
  await expect(steps.nth(0)).toContainText('Step 1 of 3');
  await expect(steps.nth(1)).toContainText(m['start.poster']);
  await expect(steps.nth(2)).toContainText(m['start.test'].slice(0, 20));
  // One filled button: the trial's, the screen's one orange "start" action
  // (decision 0129). The poster waits, outlined.
  const trial = page.getByRole('button', { name: m['start.trialAction'] });
  const poster = page.getByRole('link', { name: m['start.posterAction'] });
  await expect(trial).toHaveClass(FILLED_START);
  await expect(poster).toHaveClass(OUTLINED);
  await expect(poster).not.toHaveClass(FILLED);
  await screenIsSound(page);

  // Trial started: step 1 is checked off, and the poster becomes the filled button.
  await page.unroute('**/api/billing');
  await page.route('**/api/billing', (route) => route.fulfill({ json: billing(true) }));
  await page.reload();
  await expect(steps.nth(0)).toContainText('Step 1 of 3, done');
  await expect(trial).toHaveCount(0);
  await expect(poster).toHaveClass(FILLED);
  await expect(page.locator('.btn-cta')).toHaveCount(0);
});

test('a visitor scanning before the trial starts is told plainly, with no pointless retry', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await page.route('**/api/entry/e2e_starter_entry_token', (route) =>
    route.fulfill({
      status: 403,
      json: {
        error: { code: 'site_inactive', message: 'Sign-in is not active for this site right now.' },
      },
    }),
  );
  await page.goto('/e/e2e_starter_entry_token');
  await expect(page.getByRole('heading', { name: m['entry.inactive'] })).toBeVisible();
  await expect(page.getByRole('button', { name: m['common.retry'] })).toHaveCount(0);
  await screenIsSound(page);
});

test('billing says what each button starts, and a failed checkout says so in plain words', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `billing-${info.project.name}`);
  await page.route('**/api/billing', (route) => route.fulfill({ json: billing(false) }));
  await page.route('**/api/billing/checkout', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'unauthorized', message: 'Sign in required' } },
    }),
  );
  await page.goto('/app/billing');
  const monthly = page.getByRole('button', {
    name: `Start free trial, $${String(PRICES.monthly)} a month`,
  });
  await expect(monthly).toBeVisible();
  await expect(
    page.getByRole('button', { name: `Start free trial, $${String(PRICES.yearly)} a year` }),
  ).toBeVisible();
  await expect(page.getByText(m['billing.cardOnStripe'])).toBeVisible();
  await monthly.click();
  await expect(
    page.getByText(m['billing.checkoutFailed'].replace('{email}', 'hello@entrisa.com')),
  ).toBeVisible();
  await expect(page.getByText('Sign in required')).toHaveCount(0);
  await screenIsSound(page);
});
