// TEMPORARY DIAGNOSTIC: hold /api/packs back so its render lands at every point
// around the first fills, and see whether Company name keeps its value.
import { expect, test } from '@playwright/test';
import { CATALOG, PACKS } from './packs.ts';
const m = CATALOG.en;
const pack = PACKS.find((p) => p.id === 'starter');
for (let delay = 0; delay <= 400; delay += 5)
  test(`packs +${String(delay)}ms`, async ({ page }) => {
    await page.route('**/api/packs', async (route) => {
      const res = await route.fetch();
      await new Promise((r) => setTimeout(r, delay));
      await route.fulfill({ response: res });
    });
    await page.addInitScript(() => {
      localStorage.setItem('language', 'en');
    });
    await page.goto('/signup');
    await page.getByLabel(m['signup.company']).fill('Site X');
    await page.getByLabel(m['signup.location']).fill('Plant 1');
    await page.getByRole('radio', { name: pack?.name.en ?? '' }).check();
    await page.getByLabel(m['signup.name']).fill('Sam Lee');
    await page.getByLabel(m['signup.email']).fill('a@example.com');
    const fields = page.locator('input[type=text], input[type=email]');
    const values = await fields.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    console.log(`delay ${String(delay)}: ${JSON.stringify(values)}`);
    await expect(page.getByLabel(m['signup.company'])).toHaveValue('Site X');
  });
