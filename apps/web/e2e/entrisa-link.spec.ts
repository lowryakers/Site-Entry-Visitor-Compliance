// "Visitor sign-in by Entrisa" under the visitor screens (decision 0055): a
// muted link below every button, on the check-in and the pass, in English and
// Spanish; switched off in Setup → Site look; never on a kiosk tablet, the
// printed page or the poster; on the demo.
import type { Locator, Page } from '@playwright/test';
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, entryUrl, kioskUrl } from './packs.ts';

const m = CATALOG.en;
type Place = 'check-in' | 'visitor-pass';

const linkOf = (page: Page, language: Language) =>
  page.getByRole('link', {
    name: `${CATALOG[language]['entrisaLink.text']} ${CATALOG[language]['entrisaLink.newTab']}`,
  });
// Any form of it, in either language, by where it goes.
const anyLink = (page: Page) => page.locator('a[href^="https://entrisa.com/?utm_source"]');

/**
 * The link is there, goes to the same URL for everyone, opens a new tab, is a
 * 24px target, and sits under every control, outside the footer's buttons and
 * clear of them, so it is never tapped in place of Sign out.
 */
async function linkIsRight(page: Page, language: Language, place: Place): Promise<Locator> {
  const link = linkOf(page, language);
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute(
    'href',
    `https://entrisa.com/?utm_source=entrisa-app&utm_medium=referral&utm_campaign=${place}`,
  );
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener');
  const box = await link.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  const layout = await link.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const controls = [...document.querySelectorAll('button, a, input, select, textarea')]
      .filter((c) => c !== el && (c as HTMLElement).offsetParent !== null)
      .map((c) => ({ label: c.textContent.trim(), bottom: c.getBoundingClientRect().bottom }));
    return {
      inFooter: el.closest('footer') !== null,
      below: controls.filter((c) => c.bottom > top).map((c) => c.label),
      gap: Math.min(...controls.map((c) => top - c.bottom)),
    };
  });
  expect(layout.inFooter).toBe(false);
  expect(layout.below).toEqual([]);
  expect(layout.gap).toBeGreaterThanOrEqual(24);
  await screenIsSound(page);
  return link;
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: the link is under the first check-in screen`, async ({ page }) => {
    await useLanguage(page, language);
    await page.goto(entryUrl('starter'));
    await expect(
      page.getByRole('heading', { name: CATALOG[language]['entry.chooseType'] }),
    ).toBeVisible();
    await linkIsRight(page, language, 'check-in');
    // Nothing on the printed page.
    await page.emulateMedia({ media: 'print' });
    await expect(anyLink(page)).toBeHidden();
  });
}

test('the pass shows it in both languages; switched off in Setup, it goes from every screen', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `link-${info.project.name}`);
  await driverArrives(page, site.qrPath, 'Lia');
  await linkIsRight(page, 'en', 'visitor-pass');
  await page.getByRole('button', { name: m['language.switchTo'] }).click();
  await linkIsRight(page, 'es', 'visitor-pass');
  const passUrl = page.url();

  // Setup → Site look: on by default; one flip turns it off and saves.
  await page.goto('/app/setup');
  const toggle = page.getByRole('switch', { name: m['branding.link.label'] });
  await expect(toggle).toBeChecked();
  await screenIsSound(page);
  await toggle.click();
  await expect(toggle.locator('xpath=../..').getByRole('status')).toHaveText(m['setup.saved']);
  await page.reload();
  await expect(page.getByRole('switch', { name: m['branding.link.label'] })).not.toBeChecked();

  // Gone from the pass and from the check-in.
  await page.goto(passUrl);
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect(anyLink(page)).toHaveCount(0);
  // "You're signed in here", then a new check-in.
  await page.goto(site.qrPath);
  await expect(page.getByRole('button', { name: m['entry.someoneElse'] })).toBeVisible();
  await expect(anyLink(page)).toHaveCount(0);
  await page.getByRole('button', { name: m['entry.someoneElse'] }).click();
  // "Welcome back" (decision 0081), the visitor this phone remembers.
  await expect(page.getByRole('button', { name: m['welcome.change'] })).toBeVisible();
  await expect(anyLink(page)).toHaveCount(0);
  await page.getByRole('button', { name: m['welcome.change'] }).click();
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  await expect(anyLink(page)).toHaveCount(0);

  // And back on.
  await page.goto('/app/setup');
  await page.getByRole('switch', { name: m['branding.link.label'] }).click();
  await expect(
    page
      .getByRole('switch', { name: m['branding.link.label'] })
      .locator('xpath=../..')
      .getByRole('status'),
  ).toHaveText(m['setup.saved']);
  await page.goto(passUrl);
  await linkIsRight(page, 'en', 'visitor-pass');
});

test('a shared kiosk tablet never shows it', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.goto(kioskUrl('starter'));
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  await expect(anyLink(page)).toHaveCount(0);
});

test('the demo site shows it', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.goto('/e/demo_sample_foods_entry');
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  await linkIsRight(page, 'en', 'check-in');
});

test('the poster has no link of any kind to Entrisa’s site', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `link-poster-${info.project.name}`);
  await page.getByRole('link', { name: m['nav.qr'], exact: true }).click();
  await page.getByRole('link', { name: m['poster.print'] }).click();
  await expect(page.getByRole('article', { name: m['poster.open'] })).toBeVisible();
  await expect(anyLink(page)).toHaveCount(0);
});

// The pictures for review: at 390, the first screen and the pass in both
// languages with the link, the pass with it off, and the Setup switch at 1280.
test('screenshots', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone-android', 'one set is enough');
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const language of ['en', 'es'] as const) {
    await page.goto(entryUrl('starter'));
    await page.evaluate((lang) => {
      localStorage.setItem('language', lang);
    }, language);
    await page.reload();
    await expect(linkOf(page, language)).toBeVisible();
    await shot(`type-${language}`);
  }
  await page.evaluate(() => {
    localStorage.setItem('language', 'en');
  });
  const site = await signUpSite(page, 'link-shots');
  await driverArrives(page, site.qrPath, 'Lia');
  await expect(linkOf(page, 'en')).toBeVisible();
  await shot('pass-en');
  await page.getByRole('button', { name: m['language.switchTo'] }).click();
  await expect(linkOf(page, 'es')).toBeVisible();
  await shot('pass-es');
  await page.getByRole('button', { name: CATALOG.es['language.switchTo'] }).click();
  const passUrl = page.url();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/app/setup');
  const toggle = page.getByRole('switch', { name: m['branding.link.label'] });
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('setup-switch-on-1280.png') });
  await toggle.click();
  await expect(toggle.locator('xpath=../..').getByRole('status')).toHaveText(m['setup.saved']);
  await page.screenshot({ path: info.outputPath('setup-switch-off-1280.png') });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(passUrl);
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await shot('pass-en-off');
});
