// The comparison pages (decision 0052), read from the sitemap so a page added
// later is checked too. Axe, sideways scrolling at 390 and 320 and the CSP run
// on every public page in shell.spec.ts; this file checks what is theirs:
// touch targets, and that the sign-up link's ?from= changes nothing.
import { expect, test } from './test.ts';
import { staffEn } from '../src/i18n/staff-en.ts';
import type { Page } from '@playwright/test';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

async function comparePages(page: Page): Promise<string[]> {
  const xml = await (await page.request.get('/sitemap.xml')).text();
  const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => new URL(m[1] ?? '').pathname)
    .filter((p) => p.endsWith('-alternative'));
  expect(paths).toHaveLength(4);
  return paths;
}

test('every comparison page passes WCAG 2.2 AA, with targets of at least 24px and its CTA at least 44px', async ({
  page,
}) => {
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of await comparePages(page)) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        / alternative for plants and warehouses$/,
      );
      await expectAccessible(page);
      await expectNoHorizontalScroll(page);
      // 2.5.8: every link in the page body is a target of 24×24 or more, or is
      // inline in a sentence (the exception for text links).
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
      const cta = page.locator('main a.cta');
      const box = await cta.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
  }
});

test('Start free trial on a comparison page opens sign-up, which ignores ?from= and keeps nothing of it', async ({
  page,
}) => {
  const [path] = await comparePages(page);
  await page.goto(path ?? '/');
  const slug = (path ?? '').slice(1);
  await page.locator('main').getByRole('link', { name: 'Start free trial' }).click();
  await expect(page).toHaveURL(new RegExp(`/signup\\?from=${slug}$`));
  await expect(page.getByRole('heading', { name: staffEn['signup.title'] })).toBeVisible();
  // Nothing from the address lands in the form, the browser's storage or a cookie.
  const kept = await page.evaluate(() => ({
    fields: [...document.querySelectorAll('input, textarea, select')].map(
      (f) => (f as HTMLInputElement).value,
    ),
    local: JSON.stringify(Object.entries(localStorage)),
    session: JSON.stringify(Object.entries(sessionStorage)),
    cookie: document.cookie,
  }));
  expect(JSON.stringify(kept)).not.toContain(slug);
  expect((await page.context().cookies()).map((c) => c.value).join(' ')).not.toContain(slug);
  // The page is the same sign-up page as without it.
  await expectAccessible(page);
});
