// DIAGNOSTIC (claude/iphone-signup-repro only): the 2-second-late test, on iPhone.
import { expect, test } from './test.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

test('what was typed survives the industries and settings arriving late', async ({ page }) => {
  await useLanguage(page, 'en');
  // A slow phone: the page's first answers come two seconds late.
  for (const path of ['**/api/packs', '**/api/leads/config'])
    await page.route(path, async (route) => {
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, 2000));
      await route.fulfill({ response });
    });
  await page.goto('/signup');
  await page.getByLabel(m['signup.company']).fill('Early Foods');
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill('early@example.com');
  // Then they land: the industry choices appear.
  await expect(page.getByRole('radio').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel(m['signup.company'])).toHaveValue('Early Foods');
  await expect(page.getByLabel(m['signup.name'])).toHaveValue('Sam Lee');
  await expect(page.getByLabel(m['signup.email'])).toHaveValue('early@example.com');
});
