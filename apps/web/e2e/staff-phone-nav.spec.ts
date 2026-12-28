// The staff app on a phone (820px and under, decision 0129): the tabs are the
// rows of the site's menu, the row you are on is marked, the menu closes on the
// way to another page and with Escape, fades only when motion is welcome, and
// never pushes the page sideways. The roll call's way back is a full touch target.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite, signUpSiteByRequest } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import { expectNoHorizontalScroll } from './support.ts';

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

const menuButton = (page: Page) => page.locator('button[aria-controls="staff-menu"]');
const menu = (page: Page) => page.locator('#staff-menu');

/** Opens the menu; its rows are all there, inside the screen, the current one marked. */
async function menuShows(page: Page, current: string) {
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  // The page behind is inert while the menu is open: nothing half covered by
  // it can be tapped, focused or counted as a small target.
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  const nav = menu(page).getByRole('navigation');
  await expect(nav).toBeVisible();
  const row = nav.locator('[aria-current="page"]');
  await expect(row).toHaveText(current);
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  const rows = await nav.getByRole('link').evaluateAll((links) =>
    links.map((l) => {
      const b = l.getBoundingClientRect();
      return { left: b.left, right: b.right, height: b.height };
    }),
  );
  const screen = await page.evaluate(() => document.documentElement.clientWidth);
  for (const r of rows) {
    expect(r.left).toBeGreaterThanOrEqual(-0.5);
    expect(r.right).toBeLessThanOrEqual(screen + 0.5);
    // A full touch target, 48px on Entrisa's own screens.
    expect(r.height).toBeGreaterThanOrEqual(48);
  }
  await expectNoHorizontalScroll(page);
}

for (const language of ['en', 'es'] as const) {
  test(`on a phone in ${language}, the menu shows the page you are on and closes on the way`, async ({
    page,
  }, info) => {
    test.skip(!info.project.name.startsWith('phone-'), 'the tabs are in the header on a tablet');
    const s = CATALOG[language];
    // Opened in English; Spanish is switched to on the page, the way a customer does.
    await useLanguage(page, 'en');
    await signUpSiteByRequest(page, `tabs-${language}-${info.project.name}`);
    await page.goto('/app/setup');
    // The header's tabs are not shown on a phone: the menu's button is.
    await expect(page.getByRole('banner').getByRole('navigation')).toBeHidden();
    await expect(menu(page)).toBeHidden();
    await expect(menuButton(page)).toHaveAccessibleName(CATALOG.en['nav.menu']);
    if (language === 'es') {
      await page.getByRole('button', { name: CATALOG.en['language.switchTo'] }).click();
      // Kept for the pages opened below (each load would set English again).
      await useLanguage(page, 'es');
      await expect(menuButton(page)).toHaveAccessibleName(s['nav.menu']);
    }
    await menuShows(page, s['nav.setup']);
    await screenIsSound(page);

    // To another page by its row: the menu closes behind it.
    await menu(page).getByRole('link', { name: s['nav.qr'], exact: true }).click();
    await expect(page).toHaveURL(/\/app\/qr$/);
    await expect(menu(page)).toBeHidden();
    await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('main')).not.toHaveAttribute('inert');

    // The row of the page you are on closes it too: no new page to close it behind.
    await menuShows(page, s['nav.qr']);
    await menu(page).getByRole('link', { name: s['nav.qr'], exact: true }).click();
    await expect(menu(page)).toBeHidden();
    await expect(page.locator('main')).not.toHaveAttribute('inert');

    // Escape closes it and puts focus back on its button.
    await menuShows(page, s['nav.qr']);
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
    await expect(menuButton(page)).toBeFocused();

    // A tap outside the header closes it too.
    await menuButton(page).click();
    await expect(menu(page)).toBeVisible();
    await page.mouse.click(4, (page.viewportSize()?.height ?? 800) - 4);
    await expect(menu(page)).toBeHidden();

    // It fades and slides in, about 220ms; instant when less motion is asked for.
    const duration = () =>
      menu(page).evaluate((el) => getComputedStyle(el).transitionDuration.split(',')[0]?.trim());
    expect(await duration()).toBe('0.22s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await duration()).toBe('0s');
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Somewhere not by its row (the logo goes to who is on site, the first row).
    await page.getByRole('banner').getByRole('link', { name: 'Entrisa' }).click();
    await menuShows(page, s['nav.onSite']);
    await page.keyboard.press('Escape');
  });

  // Opened straight from a link, at an iPhone's 390px and at 320px: one test a
  // width, so each scans the long Setup page once (decision 0129).
  for (const size of [PHONE_390, { width: 320, height: 640 }]) {
    test(`on a phone in ${language} at ${String(size.width)}px, the menu opened straight from a link shows the page you are on`, async ({
      page,
    }, info) => {
      test.skip(!info.project.name.startsWith('phone-'), 'the tabs are in the header on a tablet');
      const s = CATALOG[language];
      await useLanguage(page, 'en');
      await signUpSiteByRequest(
        page,
        `tabs-${String(size.width)}-${language}-${info.project.name}`,
      );
      await useLanguage(page, language);
      await page.setViewportSize(size);
      for (const [path, key] of [
        ['/app/qr', 'nav.qr'],
        ['/app/setup', 'nav.setup'],
      ] as const) {
        await page.goto(path);
        await menuShows(page, s[key]);
        await screenIsSound(page);
        await page.keyboard.press('Escape');
      }
      if (size.width === PHONE_390.width) {
        await menuButton(page).click();
        await shot(page, `staff-menu-${language}-390`, info.project.name);
      }
    });
  }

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
