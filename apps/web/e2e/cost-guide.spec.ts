// The cost guide (decision 0063), English and Spanish. Axe and sideways
// scrolling at 390 and 320 run on every public page in shell.spec.ts; this
// file checks what is the guide's own: the price table reads with JavaScript
// off, both languages pass WCAG 2.2 AA at a phone's width and a desktop's, and
// every link in the body is a big enough target.
import { expect, test } from './test.ts';
import { COST_GUIDE_PATHS } from '../../api/src/site/registry.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const PAGES = [
  { lang: 'en', path: COST_GUIDE_PATHS.en, h1: 'How much does visitor management software cost?' },
  {
    lang: 'es',
    path: COST_GUIDE_PATHS.es,
    h1: '¿Cuánto cuesta un software de gestión de visitantes?',
  },
] as const;

for (const { lang, path, h1 } of PAGES) {
  test(`the cost guide (${lang}) shows its whole price table with JavaScript off`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(`http://localhost:4173${path}`);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);
    const table = page.locator('main table');
    await expect(table).toBeVisible();
    // Entrisa's two rows and one per vendor, each with a source link (Entrisa's
    // is its own pricing section).
    const rows = table.locator('tbody tr');
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(5);
    for (const row of await rows.all()) {
      await expect(row.locator('td').nth(2)).not.toBeEmpty();
      await expect(row.locator('td.src a')).toHaveCount(1);
    }
    await expect(page.locator('main details.faq')).toHaveCount(4);
    await context.close();
  });

  test(`the cost guide (${lang}) passes WCAG 2.2 AA on a phone and a desktop, with targets of at least 24px`, async ({
    page,
  }) => {
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);
      await expectAccessible(page);
      await expectNoHorizontalScroll(page);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('main a')]
          .filter((a) => {
            const r = a.getBoundingClientRect();
            const inline = getComputedStyle(a).display === 'inline';
            return !inline && (r.width < 24 || r.height < 24);
          })
          .map((a) => a.textContent),
      );
      expect(small, `${path} at ${String(width)}`).toEqual([]);
      const box = await page.locator('main a.cta').boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
}

test('the two languages link each other', async ({ page }) => {
  await page.goto(COST_GUIDE_PATHS.en);
  await page.getByRole('link', { name: 'Leer en español' }).click();
  await expect(page).toHaveURL(new RegExp(`${COST_GUIDE_PATHS.es}$`));
  await page.getByRole('link', { name: 'Read in English' }).click();
  await expect(page).toHaveURL(new RegExp(`${COST_GUIDE_PATHS.en}$`));
});
