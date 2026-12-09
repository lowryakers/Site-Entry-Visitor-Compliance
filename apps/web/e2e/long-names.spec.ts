// A name with no spaces in it (60 characters, as a typo or a pasted ID can be)
// wraps on every staff screen that shows it; no screen scrolls sideways.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { driverArrives, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
const LONG = `Bartholomew${'x'.repeat(49)}`;

// Neither the page scrolls sideways nor does any text run past the screen's
// edge (where something clips it instead, the page would not scroll but the
// name would still be cut off).
const fitsTheScreen = (page: Page) =>
  page.evaluate(() => {
    // clientWidth, not innerWidth: an emulated phone widens innerWidth to fit
    // wide content (it zooms out), so innerWidth would never show the overflow.
    const el = document.scrollingElement ?? document.documentElement;
    const width = document.documentElement.clientWidth;
    if (el.scrollWidth > width) return `the page is ${String(el.scrollWidth)}px wide`;
    const range = document.createRange();
    for (const node of document.querySelectorAll('main *')) {
      for (const child of node.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue;
        range.selectNodeContents(child);
        if (range.getBoundingClientRect().right > width + 1)
          return `“${child.textContent.slice(0, 30)}…” runs past the edge`;
      }
    }
    return 'fits';
  });

test('a 60-character name never makes a staff screen scroll sideways', async ({
  page,
  browser,
}, info) => {
  expect(LONG).toHaveLength(60);
  await page.setViewportSize({ width: 390, height: 844 });
  await useLanguage(page, 'en');
  const site = await signUpSite(page, 'long-name');

  const visitor = await browser.newPage({ baseURL: info.project.use.baseURL ?? '' });
  await driverArrives(visitor, site.qrPath, LONG);
  await visitor.close();

  await page.goto('/app');
  const row = page.getByRole('link', { name: new RegExp(LONG) }).first();
  await expect(row).toBeVisible();
  expect(await fitsTheScreen(page), 'On site').toBe('fits');

  // The sign-out confirmation names them too.
  await page.getByRole('button', { name: `${m['onSite.signOut']}: ${LONG} Muster` }).click();
  expect(await fitsTheScreen(page), 'On site, confirming').toBe('fits');

  await page.goto('/app/roll-call');
  await page.getByRole('button', { name: m['rollCall.begin'] }).click();
  await expect(page.getByText(LONG).first()).toBeVisible();
  expect(await fitsTheScreen(page), 'Roll call').toBe('fits');

  await page.goto('/app/visits');
  await expect(page.getByText(LONG).first()).toBeVisible();
  expect(await fitsTheScreen(page), 'Visits').toBe('fits');

  await page
    .getByRole('link', { name: new RegExp(LONG) })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: new RegExp(LONG) })).toBeVisible();
  expect(await fitsTheScreen(page), 'Visit').toBe('fits');
});
