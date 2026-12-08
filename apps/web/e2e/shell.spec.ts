import { expect, test } from './test.ts';
import { staffEn } from '../src/i18n/staff-en.ts';
import { staffEs } from '../src/i18n/staff-es.ts';
import { expectAccessible, expectNoHorizontalScroll, trackPageErrors } from './support.ts';

test('the public pages open cleanly, accessibly and without sideways scrolling', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  for (const path of ['/', '/terms', '/privacy', '/dpa']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  }
  expect(errors).toEqual([]);
});

test('the front page leads a site owner to a free trial, and shows the price and refund terms', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByText('$39', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Refund & Cancellation' })).toBeVisible();
  await page.getByRole('link', { name: 'Start free trial' }).first().click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole('heading', { name: staffEn['signup.title'] })).toBeVisible();
});

test('a visitor can switch to Spanish, and the choice is remembered', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Español' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { name: staffEs['login.title'] })).toBeVisible();
  await expectAccessible(page);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
});

test('a phone set to Spanish opens in Spanish', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'es-MX' });
  const page = await context.newPage();
  // The app follows the phone's language; the public site is English for now (decision 0020).
  await page.goto('http://localhost:4173/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await context.close();
});
