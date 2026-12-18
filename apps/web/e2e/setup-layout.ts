// Setup's cards load on their own after the page appears; the browser suites
// that scroll it wait here until it is its full height.
import type { Page } from '@playwright/test';
import { expect } from './test.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

/** Setup's section menu (shown on a desktop-wide screen). */
export const sectionMenu = (page: Page) =>
  page.getByRole('navigation', { name: m['setup.sections'] });

/**
 * Waits until every card the menu lists has loaded, so the page is its full
 * height before anything is scrolled. The cards load on their own after the
 * headings appear, and on a busy machine the page is still growing by
 * thousands of pixels then: a section scrolled to would be carried away.
 * Most cards say "Loading…" until their data is in; the look, team, locations
 * and emails cards grow without one, so each is waited for by what it then shows.
 * `except`: cards a test is holding back on purpose, not waited for.
 */
export async function whenLaidOut(
  page: Page,
  { except = [] }: { except?: readonly string[] } = {},
) {
  const ids = await sectionMenu(page)
    .getByRole('link')
    .evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).hash.slice(1)));
  expect(ids.length).toBeGreaterThan(0);
  for (const id of ids) {
    if (except.includes(id)) continue;
    const card = page.locator(`#${id}`);
    await expect(card.locator('h2').first()).toBeVisible();
    await expect(card.getByText(m['common.loading'])).toHaveCount(0);
  }
  await expect(
    page.locator('#look').getByRole('heading', { name: m['branding.color.title'], exact: true }),
  ).toBeVisible();
  await expect(page.locator('#team li').first()).toBeVisible();
  // Every site has its first location from sign-up.
  if (ids.includes('locations')) await expect(page.locator('#locations li').first()).toBeVisible();
  if (ids.includes('emails'))
    await expect(page.locator('#emails').getByText(m['emails.weekly'])).toBeVisible();
}
