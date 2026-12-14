// The feature comparison (decision 0066), English and Spanish. Axe and sideways
// scrolling at 390 and 320 also run on every public page in shell.spec.ts;
// this file checks what is the comparison's own: the table reads as a table,
// its first column stays in view while the table scrolls inside its own
// region (the page never does), the full table opens with the keyboard and is
// there with JavaScript off, and WCAG 2.2 AA holds with it closed and open.
import { expect, test } from './test.ts';
import type { Page } from '@playwright/test';
import { MATRIX } from '../../api/src/site/feature-matrix.ts';
import { MATRIX_PATHS } from '../../api/src/site/registry.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const PAGES = [
  { lang: 'en', path: MATRIX_PATHS.en },
  { lang: 'es', path: MATRIX_PATHS.es },
] as const;
const FEATURES = MATRIX.features.length;
const COLUMNS = 2 + MATRIX.competitors.length;

/** A table's shape: columns in its head, and whether every body row is headed
 * by a scope="row" cell (group headings aside) with text in every cell. */
const shape = (page: Page, selector: string) =>
  page.locator(selector).evaluate((table) => {
    const head = [...table.querySelectorAll('thead th')];
    const rows = [...table.querySelectorAll('tbody tr')].filter(
      (r) => !r.querySelector('th[scope="rowgroup"]'),
    );
    return {
      columns: head.length,
      headScoped: head.every((th) => th.getAttribute('scope') === 'col'),
      caption: table.querySelector('caption')?.textContent.trim() ?? '',
      rows: rows.length,
      rowHeaded: rows.every((r) => r.firstElementChild?.matches('th[scope="row"]') === true),
      emptyCells: [...table.querySelectorAll('td')].filter((td) => {
        const box = td.getBoundingClientRect();
        return td.textContent.trim() === '' || box.width === 0 || box.height === 0;
      }).length,
    };
  });

/** 2.5.8: every link in the page body is 24×24 or more, or inline in a sentence. */
const smallLinks = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main a')]
      .filter((a) => {
        const r = a.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return false; // inside the closed details
        return getComputedStyle(a).display !== 'inline' && (r.width < 24 || r.height < 24);
      })
      .map((a) => a.textContent),
  );

for (const { lang, path } of PAGES) {
  test(`the comparison (${lang}): one table in its scroll region, ${String(COLUMNS)} columns, every row headed, every cell worded`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    const region = page.locator('main > .mx-scroll[role="region"]');
    await expect(region).toHaveCount(1);
    await expect(region.locator('table')).toHaveCount(1);
    const simple = await shape(page, 'main > .mx-scroll table');
    expect(simple).toMatchObject({
      columns: COLUMNS,
      headScoped: true,
      rows: 1 + MATRIX.core_rows.length,
      rowHeaded: true,
      emptyCells: 0,
    });
    expect(simple.caption).not.toBe('');
    // The region is named by the caption.
    await expect(region).toHaveAccessibleName(simple.caption);
  });

  test(`the comparison (${lang}): the first column stays put while the table scrolls with the keyboard, and the page never scrolls sideways`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const region = page.locator('main > .mx-scroll');
    const first = region.locator('tbody tr').first().locator('th[scope="row"]');
    expect(await first.evaluate((th) => getComputedStyle(th).position)).toBe('sticky');
    const before = await first.boundingBox();
    // Focusable, with a visible ring, and scrolled by the arrow keys.
    await region.focus();
    await expect(region).toBeFocused();
    expect(await region.evaluate((r) => getComputedStyle(r).outlineStyle)).not.toBe('none');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    await expect.poll(() => region.evaluate((r) => r.scrollLeft)).toBeGreaterThan(0);
    const after = await first.boundingBox();
    expect(after?.x).toBe(before?.x);
    // The last vendor's column can be reached.
    await region.evaluate((r) => {
      r.scrollLeft = r.scrollWidth;
    });
    const last = region.locator('thead th').last();
    const lastBox = await last.boundingBox();
    const regionBox = await region.boundingBox();
    expect((lastBox?.x ?? 0) + (lastBox?.width ?? 0)).toBeLessThanOrEqual(
      (regionBox?.x ?? 0) + (regionBox?.width ?? 0) + 1,
    );
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalScroll(page);
    }
  });

  test(`the comparison (${lang}): the full table is closed on load, opens with the keyboard, and holds all ${String(FEATURES)} rows`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const details = page.locator('details.mx-all');
    await expect(details).not.toHaveAttribute('open', /.*/);
    const summary = details.locator('summary');
    expect((await summary.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(details).toHaveAttribute('open', '');
    await page.keyboard.press('Space');
    await expect(details).not.toHaveAttribute('open', /.*/);
    await page.keyboard.press('Space');
    await expect(details).toHaveAttribute('open', '');
    const full = await shape(page, 'details.mx-all table');
    expect(full).toMatchObject({
      columns: COLUMNS,
      headScoped: true,
      rows: 1 + FEATURES,
      rowHeaded: true,
      emptyCells: 0,
    });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoHorizontalScroll(page);
    }
  });

  test(`the comparison (${lang}) works with JavaScript off, the full table in the page source`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    const res = await page.goto(`http://localhost:4173${path}`);
    const source = (await res?.text()) ?? '';
    expect(source.match(/<tr>\s*<th scope="row">/g)?.length).toBe(
      MATRIX.core_rows.length + FEATURES,
    );
    await expect(page.locator('main > .mx-scroll table tbody tr')).toHaveCount(
      1 + MATRIX.core_rows.length,
    );
    await page.locator('details.mx-all summary').click();
    await expect(page.locator('details.mx-all table tbody tr th[scope="row"]')).toHaveCount(
      1 + FEATURES,
    );
    await context.close();
  });

  test(`the comparison (${lang}) passes WCAG 2.2 AA with the full table closed and open, on a phone and a desktop`, async ({
    page,
  }) => {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(path);
      await expectAccessible(page);
      expect(await smallLinks(page), `${path} at ${String(width)}, closed`).toEqual([]);
      const cta = await page.locator('main a.cta').boundingBox();
      expect(cta?.height ?? 0).toBeGreaterThanOrEqual(44);
      await page.locator('details.mx-all summary').click();
      await expect(page.locator('details.mx-all')).toHaveAttribute('open', '');
      await expectAccessible(page);
      expect(await smallLinks(page), `${path} at ${String(width)}, open`).toEqual([]);
      await expectNoHorizontalScroll(page);
    }
  });
}

test('the two languages link each other, and both link the downloads', async ({ page }) => {
  await page.goto(MATRIX_PATHS.en);
  for (const href of ['/compare.json', '/compare.md'])
    expect((await page.request.get(href)).status()).toBe(200);
  await page.getByRole('link', { name: 'Leer en español' }).click();
  await expect(page).toHaveURL(new RegExp(`${MATRIX_PATHS.es}$`));
  await expect(page.locator('main a[href="/compare.json"]')).toHaveCount(1);
  await page.getByRole('link', { name: 'Read in English' }).click();
  await expect(page).toHaveURL(new RegExp(`${MATRIX_PATHS.en}$`));
});

test('an alternative page’s two-column table reads as a table and links every vendor', async ({
  page,
}) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/envoy-alternative');
    const table = await shape(page, '#mx-vendor-cap >> xpath=ancestor::table');
    expect(table).toMatchObject({
      columns: 3,
      headScoped: true,
      rows: 1 + MATRIX.core_rows.length,
      rowHeaded: true,
      emptyCells: 0,
    });
    await expect(page.getByRole('link', { name: 'See all five vendors' })).toHaveAttribute(
      'href',
      '/compare',
    );
    await expectNoHorizontalScroll(page);
  }
});
