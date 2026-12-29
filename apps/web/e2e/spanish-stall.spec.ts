// A Spanish file that hangs (weak signal: no answer, no failure) never holds
// back the first screen or the language switch for good (src/i18n/i18n.tsx):
// - after 4 seconds the first screen is drawn in English, and English is not
//   saved as the visitor's choice;
// - if the Spanish arrives later and the visitor has not touched the page, it
//   changes to Spanish once; if they have, it stays English until they switch;
// - Spanish that arrives within the 4 seconds is the first screen, as before,
//   with no English before it;
// - a switch whose Spanish hangs is given up after 4 seconds, its request
//   aborted, and pressed again it sends a new one;
// - <html lang> changes in the same commit as the words, on a late arrival
//   and on the switch.
//
// The 4 seconds run on the page's own clock (page.clock), so no test waits for
// them; the Spanish file is held with page.route.
import type { Page, Request, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { useLanguage } from './flows.ts';
import { CATALOG, entryUrl } from './packs.ts';

const en = CATALOG.en;
/** As the app waits (src/i18n/i18n.tsx, CATALOG_WAIT_MS). */
const CATALOG_WAIT_MS = 4_000;

const isSpanish = (url: URL) => /^\/assets\/es-[^/]+\.js$/.test(url.pathname);

/**
 * Holds the first request for the Spanish file, unanswered (a stall): the
 * page's fetch() of it (src/ui/retryable-import.ts). Every later one goes.
 */
async function holdFirstSpanish(page: Page): Promise<Route[]> {
  const held: Route[] = [];
  await page.route(isSpanish, async (route) => {
    if (held.length === 0) held.push(route);
    else await route.fallback();
  });
  return held;
}

/** Every request for the Spanish file: its kind, and how it ended. */
function watchSpanish(page: Page) {
  const seen: { request: Request; type: string; ended?: string }[] = [];
  const find = (request: Request) => seen.find((s) => s.request === request);
  page.on('request', (request) => {
    if (isSpanish(new URL(request.url()))) seen.push({ request, type: request.resourceType() });
  });
  page.on('requestfinished', (request) => {
    const s = find(request);
    if (s) s.ended = 'arrived';
  });
  page.on('requestfailed', (request) => {
    const s = find(request);
    if (s) s.ended = `failed: ${request.failure()?.errorText ?? '?'}`;
  });
  return seen;
}

/** Records every text the page's root shows, from before the app starts. */
async function recordTexts(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { seenTexts: string[] }).seenTexts = seen;
    new MutationObserver(() => {
      const root = document.getElementById('root');
      if (root?.innerText) seen.push(root.innerText);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
}
/**
 * Records, each time the page's words change, any moment the page said one
 * language while showing the other's heading: <html lang> must change in the
 * same commit as the words (a screen reader reads Spanish words under "en"
 * with an English voice). Read when the change is reported, before any later
 * effect has run.
 */
async function recordLangMismatches(page: Page) {
  await page.addInitScript(
    (headings) => {
      const seen: string[] = [];
      (window as unknown as { langMismatches: string[] }).langMismatches = seen;
      new MutationObserver(() => {
        const text = document.getElementById('root')?.innerText ?? '';
        const lang = document.documentElement.lang;
        for (const [language, words] of Object.entries(headings))
          if (text.includes(words) && lang !== language)
            seen.push(`${language} words under lang="${lang}"`);
      }).observe(document, { childList: true, subtree: true, characterData: true });
    },
    { en: CATALOG.en['entry.chooseType'], es: CATALOG.es['entry.chooseType'] },
  );
}
const langMismatches = (page: Page) =>
  page.evaluate(() => (window as unknown as { langMismatches: string[] }).langMismatches);

const seenTexts = (page: Page) =>
  page.evaluate(() => (window as unknown as { seenTexts: string[] }).seenTexts.join('\n'));

/** Opens the link with the page's clock standing still, so 4 seconds are exactly 4. */
async function openWithStillClock(page: Page, path: string) {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.goto(path);
}

const heading = (page: Page, language: 'en' | 'es') =>
  page.getByRole('heading', { name: CATALOG[language]['entry.chooseType'] });

test.describe('a Spanish phone whose Spanish file hangs', () => {
  test.use({ locale: 'es-MX' });

  test('shows English after 4 seconds, not saved, then Spanish once it arrives if untouched', async ({
    page,
  }) => {
    await recordLangMismatches(page);
    const held = await holdFirstSpanish(page);
    await openWithStillClock(page, entryUrl('starter'));
    await expect.poll(() => held.length).toBe(1);

    // Nothing yet: the first screen waits for the Spanish, as long as 4 seconds.
    await page.clock.runFor(CATALOG_WAIT_MS - 100);
    await expect(page.locator('#root')).toBeEmpty();
    await page.clock.runFor(100);
    await expect(heading(page, 'en')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('language'))).toBeNull();

    // The Spanish arrives, and the visitor has not touched the page: Spanish.
    await held[0]?.continue();
    await expect(heading(page, 'es')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('es');
    expect(await page.evaluate(() => localStorage.getItem('language'))).toBeNull();
    expect(await langMismatches(page)).toEqual([]);
  });

  test('stays English once the visitor has touched the page; the switch then has the Spanish', async ({
    page,
  }) => {
    const spanish = watchSpanish(page);
    const held = await holdFirstSpanish(page);
    await openWithStillClock(page, entryUrl('starter'));
    await expect.poll(() => held.length).toBe(1);
    await page.clock.runFor(CATALOG_WAIT_MS);
    await expect(heading(page, 'en')).toBeVisible();

    // The visitor taps the page (force: a still clock has no animation frames).
    await heading(page, 'en').click({ force: true });
    await held[0]?.continue();
    await expect.poll(() => spanish.filter((s) => s.ended === 'arrived').length).toBe(2);
    // Whatever was waiting on the arrival has run.
    await page.clock.runFor(100);
    await expect(heading(page, 'en')).toBeVisible();
    await expect(heading(page, 'es')).toHaveCount(0);

    // The switch has the Spanish at once: no new request.
    const before = spanish.length;
    await page.getByRole('button', { name: 'Español' }).click({ force: true });
    await expect(heading(page, 'es')).toBeVisible();
    expect(spanish.length).toBe(before);
  });

  test('Spanish that arrives within 4 seconds is the first screen, with no English before it', async ({
    page,
  }) => {
    await recordTexts(page);
    const held = await holdFirstSpanish(page);
    await openWithStillClock(page, entryUrl('starter'));
    await expect.poll(() => held.length).toBe(1);
    await page.clock.runFor(CATALOG_WAIT_MS - 100);
    await held[0]?.continue();
    await expect(heading(page, 'es')).toBeVisible();
    // Past the 4 seconds: nothing changes back.
    await page.clock.runFor(200);
    await expect(heading(page, 'es')).toBeVisible();
    const texts = await seenTexts(page);
    for (const english of [en['entry.chooseType'], en['common.loading']])
      expect(texts, `"${english}" was shown`).not.toContain(english);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('es');
  });
});

test('a language switch whose Spanish hangs is given up after 4 seconds and can be pressed again', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  const spanish = watchSpanish(page);
  const held = await holdFirstSpanish(page);
  await openWithStillClock(page, entryUrl('starter'));
  await expect(heading(page, 'en')).toBeVisible();
  expect(spanish).toEqual([]);

  const toggle = page.getByRole('button', { name: 'Español' });
  await toggle.click({ force: true });
  await expect.poll(() => held.length).toBe(1);
  await page.clock.runFor(CATALOG_WAIT_MS - 100);
  expect(spanish.map((s) => s.ended)).toEqual([undefined]);
  // Given up: its request is aborted, not left on its way.
  await page.clock.runFor(100);
  await expect.poll(() => spanish[0]?.ended).toMatch(/^failed/);
  await expect(heading(page, 'en')).toBeVisible();

  // Pressed again: a new request, which arrives.
  await toggle.click({ force: true });
  await expect(heading(page, 'es')).toBeVisible();
  test.info().annotations.push({
    type: 'spanish requests',
    description: spanish.map((s) => `${s.type} ${s.ended ?? 'open'}`).join('; '),
  });
  expect(spanish[0]?.type).toBe('fetch');
  expect(spanish[1]?.type).toBe('fetch');
  expect(spanish[1]?.ended).toBe('arrived');
});

test('the language switch changes <html lang> in the same commit as the words, both ways', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await recordLangMismatches(page);
  await page.goto(entryUrl('starter'));
  await expect(heading(page, 'en')).toBeVisible();
  await page.getByRole('button', { name: 'Español' }).click();
  await expect(heading(page, 'es')).toBeVisible();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(heading(page, 'en')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  expect(await langMismatches(page)).toEqual([]);
});
