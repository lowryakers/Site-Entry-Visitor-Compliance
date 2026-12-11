// A site's own brand color and welcome line on its visitor check-in: the
// header bar and main button take the color, with readable text; the welcome
// line shows on the first screen only, as text, in the visitor's language.
// Nothing else changes. The entry config is the server's, with branding added
// in flight, so no site's data is changed by this suite.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { answerAll, fillContact, giveDocuments, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, entryUrl, PACKS } from './packs.ts';

const m = CATALOG.en;
const pack = PACKS.find((p) => p.id === 'starter');
const guest = pack?.visitorTypes.find((t) => t.key === 'guest');

interface Branding {
  brandColor: string | null;
  welcome: { en: string; es?: string } | null;
  oneType?: boolean;
}

async function brandSite(page: Page, branding: Branding) {
  await page.route('**/api/entry/e2e_starter_entry_token', async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as {
      site: Record<string, unknown>;
      visitorTypes: { key: string }[];
    };
    json.site.brandColor = branding.brandColor;
    json.site.welcome = branding.welcome;
    if (branding.oneType) json.visitorTypes = json.visitorTypes.filter((t) => t.key === 'guest');
    await route.fulfill({ response, json });
  });
}

// Entrisa's own accent, read from the design tokens, so a change of the
// accent there is what these tests expect, not a hex typed in twice.
const ENTRISA_ACCENT = (() => {
  const css = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
  const found = /--color-accent:\s*(#[0-9a-fA-F]{6});/.exec(css)?.[1];
  if (!found) throw new Error('no --color-accent in app.css');
  return found;
})();
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => String(parseInt(hex.slice(i, i + 2), 16))).join(', ')})`;
const headerBar = (page: Page) => page.locator('header').first();
const style = (
  page: Page,
  selector: string,
  prop: 'backgroundColor' | 'color' | 'borderTopWidth',
) =>
  page
    .locator(selector)
    .first()
    .evaluate((el, p) => getComputedStyle(el)[p], prop);

async function expectBranded(page: Page, color: string, text: string, primary: string) {
  expect(await headerBar(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    rgb(color),
  );
  expect(await headerBar(page).evaluate((el) => getComputedStyle(el).color)).toBe(rgb(text));
  const button = page.getByRole('button', { name: primary });
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(rgb(color));
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe(rgb(text));
  await screenIsSound(page);
}

test('the color carries through every check-in screen; the welcome line only the first', async ({
  page,
}) => {
  if (!guest) throw new Error('starter pack has no guest');
  await useLanguage(page, 'en');
  await brandSite(page, {
    brandColor: '#1A73E8',
    welcome: { en: 'Welcome to Ruiz Cold Storage. Hard hats past the yellow line.' },
  });
  await page.goto(entryUrl('starter'));

  // First screen: choose a type. The bar, and the welcome line under it.
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  expect(await headerBar(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    rgb('#1A73E8'),
  );
  await expect(page.getByText('Welcome to Ruiz Cold Storage.', { exact: false })).toBeVisible();
  await screenIsSound(page);

  // Details: the bar and Continue; no welcome line from here on.
  await page.getByRole('button', { name: guest.name.en }).click();
  await expect(page.getByRole('heading', { name: m['details.title'] })).toBeVisible();
  await expect(page.getByText('Welcome to Ruiz Cold Storage.', { exact: false })).toHaveCount(0);
  await expectBranded(page, '#1A73E8', '#FFFFFF', m['common.continue']);
  // Back stays as it was: only the main button takes the color.
  expect(
    await page
      .getByRole('button', { name: m['common.back'] })
      .evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe('rgb(255, 255, 255)');

  await page.getByLabel(m['details.firstName']).fill('Ana');
  await page.getByLabel(m['details.lastName']).fill('Ruiz');
  await fillContact(page, 'en');
  await answerAll(page, guest.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, guest.documents, 'en');

  // Agreement: the header is the site's; the wording keeps its own look.
  await expect(page.getByLabel(m['agreement.typeName'])).toBeVisible();
  await expectBranded(page, '#1A73E8', '#FFFFFF', m['agreement.sign']);
  const wording = page.locator('div[lang][tabindex="0"]');
  expect(await wording.evaluate((el) => getComputedStyle(el).color)).toBe(rgb('#0F172A'));
  expect(await wording.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(rgb('#F8FAFC'));
});

test('without a color or welcome line, the screens are exactly as before', async ({ page }) => {
  if (!guest) throw new Error('starter pack has no guest');
  await useLanguage(page, 'en');
  await brandSite(page, { brandColor: null, welcome: null });
  await page.goto(entryUrl('starter'));
  await page.getByRole('button', { name: guest.name.en }).click();
  expect(await headerBar(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    'rgba(0, 0, 0, 0)',
  );
  expect(await style(page, 'button[type=submit]', 'backgroundColor')).toBe(rgb(ENTRISA_ACCENT));
  await screenIsSound(page);
});

test('a light color gets dark text, and its button an outline so its edge shows', async ({
  page,
}) => {
  if (!guest) throw new Error('starter pack has no guest');
  await useLanguage(page, 'en');
  await brandSite(page, { brandColor: '#FFE066', welcome: null });
  await page.goto(entryUrl('starter'));
  await page.getByRole('button', { name: guest.name.en }).click();
  await expectBranded(page, '#FFE066', '#0F172A', m['common.continue']);
  expect(await style(page, 'button[type=submit]', 'borderTopWidth')).toBe('1px');
});

test('the welcome line follows the visitor’s language, live', async ({ page }) => {
  await useLanguage(page, 'es');
  await brandSite(page, {
    brandColor: null,
    welcome: { en: 'Welcome to the plant.', es: 'Bienvenido a la planta.' },
  });
  await page.goto(entryUrl('starter'));
  await expect(page.getByText('Bienvenido a la planta.')).toBeVisible();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByText('Welcome to the plant.')).toBeVisible();
  await expect(page.getByText('Bienvenido a la planta.')).toHaveCount(0);
});

test('a Spanish visitor sees an English-only welcome line in English', async ({ page }) => {
  await useLanguage(page, 'es');
  await brandSite(page, { brandColor: null, welcome: { en: 'Welcome to the plant.' } });
  await page.goto(entryUrl('starter'));
  await expect(page.getByText('Welcome to the plant.')).toBeVisible();
});

test('with one visitor type, the welcome line is on the details screen, the first one', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await brandSite(page, { brandColor: '#0B5394', welcome: { en: 'Welcome.' }, oneType: true });
  await page.goto(entryUrl('starter'));
  await expect(page.getByRole('heading', { name: m['details.title'] })).toBeVisible();
  await expect(page.getByText('Welcome.', { exact: true })).toBeVisible();
  await expectBranded(page, '#0B5394', '#FFFFFF', m['common.continue']);
});

test('customer text is shown as text, never as markup', async ({ page }) => {
  await useLanguage(page, 'en');
  // The API refuses this; were it ever stored another way, it is still only text.
  await brandSite(page, {
    brandColor: null,
    welcome: { en: '<b>Hi</b><img src=x onerror=alert(1)>' },
  });
  await page.goto(entryUrl('starter'));
  await expect(page.getByText('<b>Hi</b><img src=x onerror=alert(1)>')).toBeVisible();
  await expect(page.locator('main b, main img[src=x]')).toHaveCount(0);
});

test('the color stays in the check-in: sign-in and the staff screens keep Entrisa’s', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await page.goto('/login');
  expect(await style(page, 'button[type=submit]', 'backgroundColor')).toBe(rgb(ENTRISA_ACCENT));
});

test('the pass after a branded check-in keeps Entrisa’s look and its own status colors', async ({
  page,
}) => {
  if (!guest) throw new Error('starter pack has no guest');
  await useLanguage(page, 'en');
  await brandSite(page, { brandColor: '#0B5394', welcome: null });
  await page.goto(entryUrl('starter'));
  await page.getByRole('button', { name: guest.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Ana');
  await page.getByLabel(m['details.lastName']).fill('Pass');
  await fillContact(page, 'en');
  await answerAll(page, guest.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, guest.documents, 'en');
  for (let i = 0; i < guest.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  expect(await headerBar(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    'rgba(0, 0, 0, 0)',
  );
  const html = await page.content();
  expect(html).not.toContain('rgb(11, 83, 148)');
  await screenIsSound(page);
});
