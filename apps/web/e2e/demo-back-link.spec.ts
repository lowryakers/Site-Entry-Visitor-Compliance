// The way back to Entrisa's site from the live demo (decision 0049): a link in
// the demo's banner, on every demo screen and tab, in both languages, at a
// small phone's width, a common phone's and a desktop's. It leaves in the same
// tab, is a 44px target with a ring a keyboard user can see, sits outside the
// banner's status, and never shows on a real site's check-in or kiosk.
import type { Locator, Page } from '@playwright/test';
import { localize, type Language } from '@app/shared/locale';
import { demoEn } from '../src/i18n/demo-en.ts';
import { demoEs } from '../src/i18n/demo-es.ts';
import { expect, test } from './test.ts';
import { answerAll, useLanguage } from './flows.ts';
import { CATALOG, PACKS, entryUrl, kioskUrl } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const DEMO = { en: demoEn, es: demoEs } as const;
const SAMPLE_TABS = ['delivery', 'front-desk', 'setup'] as const;
const WIDTHS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
] as const;
/** Tailwind's sm: below it the link has its own row. */
const SM = 640;

const visitor = PACKS.find((p) => p.id === 'food_plant')?.visitorTypes.find(
  (t) => t.key === 'visitor',
);

const backLink = (page: Page, language: Language) =>
  page.getByRole('link', { name: CATALOG[language]['demo.backHome'], exact: true });
const bannerStatus = (page: Page, language: Language) =>
  page.getByRole('status').filter({ hasText: CATALOG[language]['demo.banner'] });

/** Everything the brief asks of the link, on the screen showing now. */
async function linkIsRight(page: Page, language: Language, width: number, where: string) {
  // On the pass, the pass's own ending has the same words further down; the
  // banner's is the first.
  const link = backLink(page, language).first();
  const status = bannerStatus(page, language);
  await expect(status, where).toHaveCount(1);
  await expect(link, where).toBeVisible();
  await expect(link, where).toBeInViewport();
  await expect(link, where).toHaveAttribute('href', 'https://entrisa.com');
  expect(await link.getAttribute('target'), where).toBeNull();
  // Outside the status, so the status says only that this is the demo.
  expect(await link.evaluate((el) => el.closest('[role="status"]') === null), where).toBe(true);
  await expect(status, where).toHaveText(CATALOG[language]['demo.banner']);

  const box = await link.boundingBox();
  const line = await status.boundingBox();
  if (!box || !line) throw new Error(`${where}: no box`);
  expect(box.width, where).toBeGreaterThanOrEqual(44);
  expect(box.height, where).toBeGreaterThanOrEqual(44);
  expect(box.x, where).toBeLessThan(width / 4);
  // The line stays centered on the screen in every layout.
  expect(Math.abs(line.x + line.width / 2 - width / 2), where).toBeLessThanOrEqual(2);
  if (width < SM) {
    // Its own row, above the line, with room for the focus ring (3px, 2px
    // out) between the link and the line's words.
    expect(box.y + box.height, where).toBeLessThanOrEqual(line.y + 0.5);
    const words = await status.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().top;
    });
    expect(words - (box.y + box.height), where).toBeGreaterThanOrEqual(5);
  } else {
    // One row: the link beside the line.
    expect(Math.abs(box.y + box.height / 2 - (line.y + line.height / 2)), where).toBeLessThan(4);
    expect(box.x + box.width, where).toBeLessThanOrEqual(line.x + 0.5);
  }
  // On a phone the taller banner scrolls away with the page; from sm up it stays put.
  expect(
    await link.evaluate((el) => getComputedStyle(el.parentElement ?? el).position),
    where,
  ).toBe(width < SM ? 'static' : 'sticky');
  // Nothing clipped: neither the link's words nor the line's spill out of their boxes.
  for (const el of [link, status])
    expect(
      await el.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight),
      where,
    ).toBe(true);

  await ringShows(page, link, where);
  await expectNoHorizontalScroll(page);
  await expectAccessible(page);
}

/** Reached by keyboard, the link shows a solid light ring of 3px on the dark banner. */
async function ringShows(page: Page, link: Locator, where: string) {
  await link.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(link, where).toBeFocused();
  const ring = await link.evaluate((el) => {
    const s = getComputedStyle(el);
    const banner = el.parentElement ? getComputedStyle(el.parentElement).backgroundColor : '';
    return {
      visible: el.matches(':focus-visible'),
      style: s.outlineStyle,
      width: parseFloat(s.outlineWidth),
      color: s.outlineColor,
      banner,
    };
  });
  expect(ring, where).toEqual({
    visible: true,
    style: 'solid',
    width: 3,
    color: 'rgb(255, 255, 255)',
    banner: 'rgb(15, 23, 42)',
  });
  await link.blur();
}

/** The tab bar starts below the banner: nothing of it is under the banner. */
async function tabsClearTheBanner(page: Page, language: Language, where: string) {
  const banner = await backLink(page, language)
    .first()
    .evaluate((el) => (el.parentElement as Element).getBoundingClientRect().bottom);
  const tabs = await page.getByRole('tablist').boundingBox();
  expect(tabs?.y ?? 0, where).toBeGreaterThanOrEqual(banner - 0.5);
  for (const tab of await page.getByRole('tab').all()) await expect(tab, where).toBeInViewport();
}

for (const language of ['en', 'es'] as const) {
  for (const size of WIDTHS) {
    test(`${language} at ${String(size.width)}px: the way back to entrisa.com on every demo screen`, async ({
      page,
    }) => {
      if (!visitor) throw new Error('food pack has no visitor');
      const m = CATALOG[language];
      const d = DEMO[language];
      await page.setViewportSize(size);
      await useLanguage(page, language);

      // The demo's first screen, from the home page's link.
      await page.goto('/try');
      await expect(page).toHaveURL(/\/e\/demo_sample_foods_entry$/);
      await expect(page.getByRole('tablist')).toBeVisible();
      await tabsClearTheBanner(page, language, 'sign-in tab');
      await linkIsRight(page, language, size.width, 'sign-in tab');

      // The three sample tabs.
      for (const id of SAMPLE_TABS) {
        await page.getByRole('tab', { name: d[`demoTab.tab.${id}`] }).click();
        await expect(page.getByRole('tabpanel')).toBeVisible();
        await tabsClearTheBanner(page, language, id);
        await linkIsRight(page, language, size.width, id);
      }

      // A screening stop on the check-in.
      await page.getByRole('tab', { name: d['demoTab.tab.visitor'] }).click();
      const stopping = visitor.questions.find((q) => q.type === 'yes_no' && q.allowedAnswer);
      if (!stopping || stopping.type !== 'yes_no') throw new Error('no stopping question');
      await page.getByRole('button', { name: localize(visitor.name, language) }).click();
      await answerAll(page, visitor.questions, language);
      await page
        .getByRole('group', { name: localize(stopping.label, language) })
        .getByRole('radio', {
          name: stopping.allowedAnswer === 'no' ? m['questions.yes'] : m['questions.no'],
        })
        .check();
      await page.getByRole('button', { name: m['common.continue'] }).click();
      await expect(page.getByRole('heading', { name: m['blocked.title'] })).toBeVisible();
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await linkIsRight(page, language, size.width, 'screening stop');

      // Through to the demo pass.
      await page.getByRole('button', { name: m['demo.tryAgain'] }).click();
      await page.getByRole('button', { name: localize(visitor.name, language) }).click();
      await answerAll(page, visitor.questions, language);
      await page.getByRole('button', { name: m['common.continue'] }).click();
      for (let i = 0; i < visitor.agreements.length; i++) {
        await page.getByLabel(m['agreement.typedOnly']).check();
        await page.getByRole('button', { name: m['agreement.sign'] }).click();
      }
      await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await linkIsRight(page, language, size.width, 'pass');
      // The pass's own ending keeps its link too: two ways back, the banner's first.
      await expect(backLink(page, language)).toHaveCount(2);
    });
  }
}

// Between a phone and a desktop the line wraps beside the link; an invisible
// copy of the link on the right keeps it centered (a tablet held upright).
test('on an upright tablet the line stays centered beside the link', async ({ page }) => {
  for (const language of ['en', 'es'] as const) {
    await page.setViewportSize({ width: 768, height: 1024 });
    await useLanguage(page, language);
    await page.goto('/try');
    await expect(page.getByRole('tablist')).toBeVisible();
    await linkIsRight(page, language, 768, `${language} at 768px`);
  }
});

test('a real site’s check-in and kiosk have no demo banner and no way back to entrisa.com', async ({
  page,
}) => {
  for (const language of ['en', 'es'] as const) {
    const m = CATALOG[language];
    await useLanguage(page, language);
    for (const url of [entryUrl('starter'), kioskUrl('starter')]) {
      await page.goto(url);
      await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
      await expect(backLink(page, language)).toHaveCount(0);
      await expect(bannerStatus(page, language)).toHaveCount(0);
      await expect(page.locator('a[href="https://entrisa.com"]')).toHaveCount(0);
    }
  }
});
