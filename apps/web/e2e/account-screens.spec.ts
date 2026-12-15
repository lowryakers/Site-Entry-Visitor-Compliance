// The sign-in and sign-up screens: the way back to the public site, what
// signing up starts, and on a tablet or desktop the button right under the
// form rather than at the bottom of a tall window.
import { PRICES } from '@app/shared/plans';
import { expect, test } from './test.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

for (const screen of [
  { path: '/login', title: m['login.title'], submit: m['login.submit'] },
  { path: '/signup', title: m['signup.title'], submit: m['signup.submit'] },
]) {
  test(`${screen.path}: the product name leads to the public site, and the button follows the form`, async ({
    page,
  }) => {
    await useLanguage(page, 'en');
    await page.goto(screen.path);
    await expect(page.getByRole('heading', { name: screen.title })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Entrisa', exact: true })).toHaveAttribute(
      'href',
      'https://entrisa.com',
    );
    if (screen.path === '/signup')
      await expect(page.getByText(m['signup.trial'].replace('{days}', '14'))).toBeVisible();

    const fields = page.locator('main input, main select');
    const last = await fields.nth((await fields.count()) - 1).boundingBox();
    const button = await page.getByRole('button', { name: screen.submit }).boundingBox();
    if (!last || !button) throw new Error('form or button not on screen');
    const gap = button.y - (last.y + last.height);
    // Below the form, always; and on a wide screen, right under it.
    expect(gap).toBeGreaterThanOrEqual(0);
    if ((page.viewportSize()?.width ?? 0) >= 768) expect(gap).toBeLessThan(80);
    await screenIsSound(page);
  });
}

for (const language of ['en', 'es'] as const) {
  test(`/signup in ${language}: says the payment method is charged automatically after the trial`, async ({
    page,
  }, testInfo) => {
    await useLanguage(page, language);
    await page.goto('/signup');
    const sentence = CATALOG[language]['signup.charge']
      .replace('{days}', '14')
      .replace('{monthly}', String(PRICES.monthly))
      .replace('{yearly}', String(PRICES.yearly));
    await expect(page.getByText(sentence)).toBeVisible();
    await screenIsSound(page);
    await page.screenshot({ path: testInfo.outputPath(`signup-charge-${language}.png`) });
  });
}
