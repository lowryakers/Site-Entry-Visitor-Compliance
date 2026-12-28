// "Request a feature" (decision 0101), in English and Spanish, on every device
// the suite runs on: Help in the staff header, then the button in its panel,
// opens one box in a modal dialog. Typed and sent, it closes with the thanks
// and the email reaches Entrisa's inbox; Escape and Cancel close it and put
// focus back on the button; the whole thing works from the keyboard; a failed
// send keeps the words. Each state is checked for WCAG 2.2 AA and sideways
// scrolling, including the header at 390 px, and saved for review
// (apps/web/.e2e/screenshots/request-a-feature-*.png, copied to
// docs/screenshots/request-a-feature/).
import { mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { screenIsSound, staffNav, useLanguage } from './flows.ts';
import { findTabKeys, shiftTab, tab } from './keyboard.ts';
import { textsTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

async function shoot(page: Page, part: Locator, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await part.screenshot({ path: new URL(`request-a-feature-${name}.png`, SHOTS).pathname });
}

/** The page never scrolls sideways at this width (the header least of all). */
async function fitsAt(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  const sizes = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    header: document.querySelector('header')?.scrollWidth ?? 0,
    client: document.documentElement.clientWidth,
  }));
  expect(sizes.scroll, `page at ${String(width)} px`).toBeLessThanOrEqual(sizes.client);
  expect(sizes.header, `header at ${String(width)} px`).toBeLessThanOrEqual(sizes.client);
  return sizes.scroll;
}

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  /** A new site, signed in as its owner, on On site, in `language`. */
  async function signedIn(page: Page, label: string) {
    await useLanguage(page, 'en');
    const site = await signUpSiteByRequest(page, label);
    await useLanguage(page, language);
    await page.goto('/app/#today');
    // The staff app's header is there (Help is in it, or at 820px and under in its menu).
    await expect(
      page.getByRole('banner').getByRole('link', { name: 'Entrisa', exact: true }),
    ).toBeVisible();
    return site;
  }

  const parts = (page: Page) => {
    const dialog = page.getByRole('dialog', { name: m['feature.title'] });
    return {
      /** Help: beside Sign out, or at 820px and under in the menu (opened first). */
      toggleHelp: async () => {
        await (await staffNav(page)).getByRole('button', { name: m['help.button'] }).click();
      },
      request: page.getByRole('button', { name: m['feature.button'] }),
      dialog,
      box: dialog.getByLabel(m['feature.label']),
      send: dialog.getByRole('button', { name: m['feature.send'] }),
      cancel: dialog.getByRole('button', { name: m['feature.cancel'] }),
      thanks: page.getByRole('status').filter({ hasText: m['feature.thanks'] }),
    };
  };

  test(`${language}: open, type, Send, and the thanks; the email reaches Entrisa`, async ({
    page,
  }, info) => {
    const device = info.project.name;
    await signedIn(page, `feature-${language}-${device}`);
    const p = parts(page);
    await p.toggleHelp();
    // The header with Help open never scrolls sideways at 390 px.
    if (device === 'phone-android') await fitsAt(page, 390);

    await p.request.click();
    await expect(p.dialog).toBeVisible();
    await expect(p.box).toBeFocused();
    // Nothing else to fill: one box, Send and Cancel.
    await expect(p.dialog.getByRole('textbox')).toHaveCount(1);
    await expect(p.dialog.getByRole('button')).toHaveCount(2);
    await screenIsSound(page);
    const words = `Print badges by shift ${language} ${device} ${String(Date.now())}`;
    await p.box.fill(words);

    await p.send.click();
    await expect(p.dialog).toHaveCount(0);
    await expect(p.thanks).toBeVisible();
    await expect(p.request).toBeFocused();
    await screenIsSound(page);
    await expect
      .poll(() => textsTo('hello@entrisa.com').some((t) => t.includes(words)), { timeout: 15_000 })
      .toBe(true);
    const text = textsTo('hello@entrisa.com').find((t) => t.includes(words)) ?? '';
    expect(text).toContain('owner at Site feature-');
    expect(text).toContain('Sent from: /app/#today');
  });

  test(`${language}: Escape and Cancel close it and put focus back; empty and too long are refused in plain words`, async ({
    page,
  }, info) => {
    await signedIn(page, `feature-close-${language}-${info.project.name}`);
    const p = parts(page);
    await p.toggleHelp();

    await p.request.click();
    await p.box.fill('half a thought');
    await page.keyboard.press('Escape');
    await expect(p.dialog).toHaveCount(0);
    await expect(p.request).toBeFocused();

    await p.request.click();
    // A fresh box each time it opens.
    await expect(p.box).toHaveValue('');
    await p.send.click();
    await expect(p.dialog.getByRole('alert')).toHaveText(m['feature.empty']);
    await expect(p.box).toBeFocused();
    await expect(p.box).toHaveAttribute('aria-invalid', 'true');

    await p.box.fill('a'.repeat(2001));
    await expect(p.dialog.getByRole('alert')).toHaveText(
      m['feature.tooLong'].replace(
        '{max}',
        (2000).toLocaleString(language === 'es' ? 'es-MX' : 'en-US'),
      ),
    );
    await screenIsSound(page);
    await p.send.click();
    await expect(p.dialog).toBeVisible();

    await p.cancel.click();
    await expect(p.dialog).toHaveCount(0);
    await expect(p.request).toBeFocused();
    await expect(p.thanks).toHaveCount(0);
  });

  // On every device, WebKit too: tab() is Tab, or Alt+Tab where WebKit's Tab skips buttons.
  test(`${language}: keyboard only, focus stays inside while open`, async ({
    page,
    browserName,
  }, info) => {
    await signedIn(page, `feature-keys-${language}-${info.project.name}`);
    const p = parts(page);
    // Before any dialog opens, and before focus matters (e2e/keyboard.ts).
    await findTabKeys(page);
    const menu = page.locator('button[aria-controls="staff-menu"]');
    if (await menu.isVisible()) {
      // At 820px and under Help is in the menu: its button, Enter, then on to Help.
      await menu.focus();
      await page.keyboard.press('Enter');
      const help = page.locator('#staff-menu').getByRole('button', { name: m['help.button'] });
      for (let i = 0; i < 12 && !(await help.evaluate((e) => e === document.activeElement)); i++)
        await tab(page);
      await expect(help).toBeFocused();
    } else await page.getByRole('banner').getByRole('button', { name: m['help.button'] }).focus();
    await page.keyboard.press('Enter');
    // Help puts focus on its heading; the button is a few Tabs on.
    await expect(page.getByRole('heading', { name: m['help.title'] })).toBeFocused();
    if (browserName === 'webkit') {
      // Playwright's WebKit leaves the page on a Tab from an element the page
      // focused itself (tabindex -1): focus went H2 → BODY on every press in CI,
      // while Tab between controls works (e2e/keyboard.ts). So the Tabs start
      // at the button; the dialog below is keyboard only on every engine.
      await p.request.focus();
    } else
      for (
        let i = 0;
        i < 6 && !(await p.request.evaluate((e) => e === document.activeElement));
        i++
      )
        await tab(page);
    await expect(p.request).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(p.box).toBeFocused();
    await page.keyboard.type('Keyboard only');

    // Tab and Shift+Tab never leave the dialog.
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      await (key === 'Tab' ? tab(page) : shiftTab(page));
      expect(
        await page.evaluate(() => document.activeElement?.closest('dialog') !== null),
        `focus after ${key}`,
      ).toBe(true);
    }
    await p.box.focus();
    await tab(page);
    await expect(p.send).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(p.dialog).toHaveCount(0);
    await expect(p.thanks).toBeVisible();
    await expect(p.request).toBeFocused();
  });

  test(`${language}: a failed send keeps the words and says what to do next`, async ({
    page,
  }, info) => {
    await signedIn(page, `feature-fail-${language}-${info.project.name}`);
    const p = parts(page);
    await page.route('**/api/staff/feature-requests', (route) =>
      route.abort('internetdisconnected'),
    );
    await p.toggleHelp();
    await p.request.click();
    await p.box.fill('Kept when the network drops');
    await p.send.click();
    await expect(p.dialog.getByRole('alert')).toHaveText(m['feature.offline']);
    await expect(p.box).toHaveValue('Kept when the network drops');
    await screenIsSound(page);

    await page.unroute('**/api/staff/feature-requests');
    await p.send.click();
    await expect(p.dialog).toHaveCount(0);
    await expect(p.thanks).toBeVisible();
  });

  test(`${language}: screenshots at 390 px and desktop`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone-android', 'one run takes the screenshots');
    await signedIn(page, `feature-shots-${language}`);
    const p = parts(page);
    for (const width of [390, 1280]) {
      const at = width === 390 ? '390' : 'desktop';
      const scroll = await fitsAt(page, width);
      test.info().annotations.push({
        type: 'scrollWidth',
        description: `${language} ${at}: ${String(scroll)}`,
      });
      await p.toggleHelp();
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await shoot(page, page.locator('header'), `${language}-${at}-control`);
      await p.request.click();
      await p.box.fill(
        language === 'es'
          ? 'Un aviso cuando un contratista llega sin su certificado.'
          : 'A heads-up when a contractor arrives without their certificate.',
      );
      await fitsAt(page, width);
      await page.screenshot({
        path: new URL(`request-a-feature-${language}-${at}-modal.png`, SHOTS).pathname,
      });
      await p.send.click();
      await expect(p.thanks).toBeVisible();
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await fitsAt(page, width);
      await shoot(page, page.locator('header'), `${language}-${at}-thanks`);
      await p.toggleHelp();
      await expect(p.request).toHaveCount(0);
    }
  });
}
