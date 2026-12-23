import { PRICES } from '@app/shared/plans';
import { expect, test } from './test.ts';
import { staffEn } from '../src/i18n/staff-en.ts';
import { staffEs } from '../src/i18n/staff-es.ts';
import { publicPagesFor } from '../../api/src/site/registry.ts';
import { expectAccessible, expectNoHorizontalScroll, trackPageErrors } from './support.ts';

/**
 * Every public page, from the site's own page registry (the browser suite runs
 * with SCHEDULING_ENABLED). One test per page and check, so each page has its
 * own time limit and a failure names the page. The first test below proves
 * this list is exactly what the sitemap serves, so a page added to the site is
 * checked here too.
 */
const PAGES: readonly string[] = publicPagesFor({ scheduling: true }).map((p) => p.path);

/** Common phone widths, smallest to largest phone layout (the header's phone
 * rules stop at 480px). A Spanish header once scrolled sideways at 375px only,
 * between the two widths checked then. */
const PHONE_WIDTHS = [320, 360, 375, 390, 414, 480];

test('the page list checked here is exactly the sitemap', async ({ page }) => {
  const xml = await (await page.request.get('/sitemap.xml')).text();
  const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1] ?? '').pathname);
  expect(paths.length).toBeGreaterThanOrEqual(7);
  expect([...paths].sort()).toEqual([...PAGES].sort());
});

for (const path of PAGES) {
  test(`public page ${path} opens cleanly, accessibly and without sideways scrolling`, async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test(`public page ${path} reads on a phone: accessible, and nothing scrolls sideways`, async ({
    page,
  }) => {
    for (const width of PHONE_WIDTHS) {
      await test.step(`${String(width)}px`, async () => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        if (width === 390) await expectAccessible(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}

test('the front page shows its illustrations as pictures of sample data, nothing more', async ({
  page,
}) => {
  await page.goto('/');
  // Every drawing is decorative: hidden itself, or inside one labelled picture.
  const loose = await page.evaluate(() =>
    [...document.querySelectorAll('main svg, main img')]
      .filter((el) => !el.closest('[aria-hidden="true"], [role="img"]'))
      .map((el) => el.outerHTML.slice(0, 80)),
  );
  expect(loose).toEqual([]);
  for (const picture of await page.getByRole('img').all()) {
    const label = await picture.getAttribute('aria-label');
    if (label !== null) expect(label).toMatch(/^Illustration, with sample data: /);
  }
  await expect(page.getByText('Illustration with sample data')).toBeVisible();
  // Visible, and not covered by the drawing it labels: on a phone the staff
  // card and the phone once sat on top of it.
  const onTop = await page.evaluate(() => {
    const label = document.querySelector('.sample');
    if (!label) return 'no label';
    label.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = label.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === label ? 'label' : (hit?.className ?? 'nothing');
  });
  expect(onTop).toBe('label');
});

test('the front page leads a site owner to a free trial, and shows the price and refund terms', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByText(`$${String(PRICES.monthly)}`, { exact: false }).first(),
  ).toBeVisible();
  await expect(page.getByText(`$${String(PRICES.yearly)}`, { exact: false }).first()).toBeVisible();
  // The refund terms are on the page, in the Questions list's Refund & Cancellation row.
  const refunds = page.locator('details.fine-row', { has: page.locator('#refunds') });
  await refunds.locator('summary').click();
  await expect(page.getByRole('heading', { name: 'Refund & Cancellation' })).toBeVisible();
  await expect(refunds.getByText(/ask within 60 days after your first paid charge/)).toBeVisible();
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
