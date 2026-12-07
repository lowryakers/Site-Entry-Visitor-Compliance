import { expect, test } from './test.ts';
import { en } from '../src/i18n/en.ts';
import { expectAccessible, expectNoHorizontalScroll, trackPageErrors } from './support.ts';

test('the app opens cleanly, accessibly and without sideways scrolling', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: en['app.name'] })).toBeVisible();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  expect(errors).toEqual([]);
});

test('the front page leads a site owner to sign up or sign in', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: en['home.signup'] }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await page.goto('/');
  await page.getByRole('link', { name: en['home.login'] }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('a visitor can switch to Spanish, and the choice is remembered', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Español' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByText('Cumplimiento de visitantes')).toBeVisible();
  await expectAccessible(page);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
});

test('a phone set to Spanish opens in Spanish', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'es-MX' });
  const page = await context.newPage();
  await page.goto('http://localhost:4173/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await context.close();
});
