// The staff app on a phone: the tab row shows the tab you are on, in either
// language, and the roll call's way back is a full touch target.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

// Saved where CI uploads them, one set per device (apps/web/.e2e/screenshots/);
// the 390px ones are copied to docs/screenshots/ux-polish/.
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const shot = (page: Page, name: string, project: string) => {
  mkdirSync(SHOTS, { recursive: true });
  return page.screenshot({
    path: new URL(`${name}-${project}.jpg`, SHOTS).pathname,
    type: 'jpeg',
    quality: 80,
  });
};
const PHONE_390 = { width: 390, height: 844 };

/** The current tab is all there: inside the tab row and inside the screen. */
async function currentTabIsShown(page: Page, name: string) {
  const nav = page.getByRole('navigation').filter({ has: page.locator('[aria-current="page"]') });
  const tab = nav.locator('[aria-current="page"]');
  await expect(tab).toHaveText(name);
  const at = await tab.evaluate((el) => {
    const row = el.closest('nav')?.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return {
      row: row ? { left: row.left, right: row.right } : null,
      box: { left: box.left, right: box.right },
      screen: document.documentElement.clientWidth,
    };
  });
  const where = `"${name}" at ${String(Math.round(at.box.left))}-${String(Math.round(at.box.right))}`;
  expect(at.row, where).not.toBeNull();
  expect(at.box.left, where).toBeGreaterThanOrEqual((at.row?.left ?? 0) - 0.5);
  expect(at.box.right, where).toBeLessThanOrEqual((at.row?.right ?? 0) + 0.5);
  expect(at.box.left, where).toBeGreaterThanOrEqual(-0.5);
  expect(at.box.right, where).toBeLessThanOrEqual(at.screen + 0.5);
  // The page itself never moved sideways to show it.
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
}

for (const language of ['en', 'es'] as const) {
  test(`on a phone in ${language}, the tab row shows the tab you are on`, async ({
    page,
  }, info) => {
    test.skip(!info.project.name.startsWith('phone-'), 'the tabs wrap on a tablet');
    const s = CATALOG[language];
    // Opened in English; Spanish is switched to on the page, the way a customer does.
    await useLanguage(page, 'en');
    await signUpSite(page, `tabs-${language}-${info.project.name}`);
    await page.goto('/app/setup');
    await currentTabIsShown(page, CATALOG.en['nav.setup']);
    if (language === 'es') {
      await page.getByRole('button', { name: CATALOG.en['language.switchTo'] }).click();
      // Kept for the pages opened below (each load would set English again).
      await useLanguage(page, 'es');
    }
    await currentTabIsShown(page, s['nav.setup']);
    await screenIsSound(page);

    // To another page by its tab, and back.
    await page.getByRole('link', { name: s['nav.qr'], exact: true }).click();
    await expect(page).toHaveURL(/\/app\/qr$/);
    await currentTabIsShown(page, s['nav.qr']);
    await page.getByRole('link', { name: s['nav.setup'], exact: true }).click();
    await currentTabIsShown(page, s['nav.setup']);
    // Somewhere not by its tab (the logo goes to who is on site, the first tab).
    await page.getByRole('banner').getByRole('link', { name: 'Entrisa' }).click();
    await currentTabIsShown(page, s['nav.onSite']);

    // Opened straight from a link, at an iPhone's 390px too.
    await page.setViewportSize(PHONE_390);
    for (const [path, key] of [
      ['/app/qr', 'nav.qr'],
      ['/app/setup', 'nav.setup'],
    ] as const) {
      await page.goto(path);
      await currentTabIsShown(page, s[key]);
      await screenIsSound(page);
    }
    await shot(page, `staff-setup-tabs-${language}-390`, info.project.name);
  });

  test(`on a phone in ${language}, the roll call's Back link is a full touch target`, async ({
    page,
  }, info) => {
    test.skip(!info.project.name.startsWith('phone-'), 'about a phone');
    const s = CATALOG[language];
    // Sign-up is in English; the staff app is then opened in the language tested.
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `rollback-${language}-${info.project.name}`);
    await driverArrives(page, site.qrPath, 'Ana');
    await useLanguage(page, language);
    await page.setViewportSize(PHONE_390);
    await page.goto('/app/roll-call');
    const back = page.getByRole('link', { name: s['rollCall.back'] });
    await expect(back).toBeVisible();
    const box = await back.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await screenIsSound(page);
    await shot(page, `roll-call-back-${language}-390`, info.project.name);
    await back.click();
    await expect(page).toHaveURL(/\/app\/?$/);
  });
}
