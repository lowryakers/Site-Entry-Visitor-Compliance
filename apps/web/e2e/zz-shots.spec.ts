// DIAGNOSTIC ONLY (claude/iphone-signup-diag-3): the sign-up form, ready, for a before/after comparison.
import { expect, test } from './test.ts';
import { useLanguage } from './flows.ts';
for (const language of ['en', 'es'] as const)
  test(`shot ${language}`, async ({ page }, info) => {
    await useLanguage(page, language);
    await page.goto('/signup');
    await expect(page.getByRole('radio').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/${info.project.name}-${language}.png`, fullPage: true, animations: 'disabled', caret: 'hide' });
  });
