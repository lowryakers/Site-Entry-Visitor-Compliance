// Our own check-in record (decision 0069). Axe and sideways scrolling run on
// every registry page in shell.spec.ts; this file checks the page's two
// states. The browser suite's sites check in today, and the page counts to
// yesterday, so the real server always shows the waiting state here. The
// published state is the server's own renderer, served in place of /record,
// so it is checked with the same styles and layout.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { RECORD_PATH, RECORD_TEXT, recordPage } from '../../api/src/site/record.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const H1 = RECORD_TEXT.title.en;

const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main a')]
      .filter((a) => {
        const r = a.getBoundingClientRect();
        const inline = getComputedStyle(a).display === 'inline';
        return !inline && (r.width < 24 || r.height < 24);
      })
      .map((a) => a.textContent),
  );

test('the record waits for 1,000 check-ins and passes WCAG 2.2 AA on a phone and a desktop', async ({
  page,
}) => {
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(RECORD_PATH);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
    await expect(page.getByText(RECORD_TEXT.pending.en)).toBeVisible();
    await expect(page.locator('main table')).toHaveCount(0);
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    expect(await smallTargets(page), `at ${String(width)}`).toEqual([]);
  }
});

test('the published record reads as a table and passes WCAG 2.2 AA on a phone and a desktop', async ({
  page,
  baseURL,
}) => {
  const html = recordPage(
    {
      state: 'read',
      through: '2027-03-31',
      started: 1234567,
      finished: 1203456,
      errors: 1890,
      sites: 41,
    },
    baseURL ?? '',
  );
  await page.route(`**${RECORD_PATH}`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }),
  );
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(RECORD_PATH);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1);
    const table = page.getByRole('table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('row', { name: /Started/ })).toContainText('1,234,567');
    await expect(table.getByRole('row', { name: /Ended on a server error/ })).toContainText(
      '1,890',
    );
    await expect(page.getByText(RECORD_TEXT.pending.en)).toHaveCount(0);
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    expect(await smallTargets(page), `at ${String(width)}`).toEqual([]);
  }
});
