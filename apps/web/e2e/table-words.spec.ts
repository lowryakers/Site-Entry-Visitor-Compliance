// Tables on the public site break only between words on a phone (Lowry,
// Dec 14): "Rail/wa/y" in the privacy policy's subprocessor table was a name
// split mid-word. Checked on every page in the site's registry, so a table
// added to any page later is checked without anyone listing it here. Sideways
// scrolling on every page is shell.spec.ts's check (390px and 320px); the
// legal documents, where a long table scrolls in its own box instead, are
// checked here at 375px too.
import { LEGAL_DOCUMENTS } from '@app/shared/legal';
import { expect, test } from './test.ts';
import { publicPagesFor } from '../../api/src/site/registry.ts';
import { expectNoHorizontalScroll } from './support.ts';

const PAGES = publicPagesFor({ scheduling: true }).map((p) => p.path);

/** Words in table cells that the browser laid out over more than one line. */
const brokenWords = () => {
  const broken: string[] = [];
  for (const cell of document.querySelectorAll('th, td')) {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      // A word ends at a space, a hyphen, a dash or a slash: the places a
      // line may break without splitting one.
      for (const m of text.matchAll(/[^\s\-‐–—/]+/g)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const lines = new Set(
          [...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)),
        );
        if (lines.size > 1) broken.push(`"${m[0]}" over ${String(lines.size)} lines`);
      }
    }
  }
  return broken;
};

for (const path of PAGES) {
  test(`public page ${path}: table cells break only between words on a phone`, async ({ page }) => {
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await page.evaluate(brokenWords), `at ${String(width)}px`).toEqual([]);
    }
  });
}

for (const doc of LEGAL_DOCUMENTS) {
  test(`/${doc} does not scroll sideways at 375px or 320px`, async ({ page }) => {
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/${doc}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });
}

test('the privacy policy’s subprocessor table reads whole at 375px, in a box a keyboard can scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 844 });
  await page.goto('/privacy');
  const box = page.getByRole('region', { name: /subprocessors/ });
  const table = box.getByRole('table');
  await expect(table.getByRole('cell', { name: 'Railway', exact: true })).toBeVisible();
  // At 375px the whole table fits: nothing to scroll, inside the box or out.
  expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await box.focus();
  await expect(box).toBeFocused();
});
