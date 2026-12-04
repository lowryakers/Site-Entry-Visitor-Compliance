import { expect, test } from '@playwright/test';
import { expectAccessible, expectNoHorizontalScroll, trackPageErrors } from './support.ts';

test('the app opens cleanly, accessibly and without sideways scrolling', async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  expect(errors).toEqual([]);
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
