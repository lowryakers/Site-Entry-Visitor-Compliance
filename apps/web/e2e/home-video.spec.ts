// The front page's "See how it works" video (decision 0050): the right shape
// for the screen, one file fetched, and only once someone presses play; it
// plays under the production Content Security Policy, with its English lines
// in the picture rather than switched on as captions (they would show twice).
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './test.ts';

test('home page video under the CSP', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
      violations.push(message.text());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'See how it works' })).toBeVisible();
  const video = page.locator('video.how-video:visible');
  await expect(video).toHaveCount(1);
  await video.scrollIntoViewIfNeeded();

  // Press play, as a visitor does, and let it run.
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 })
    .toBeGreaterThan(0.5);

  // The English is in the picture: its track is there for whoever wants it,
  // but not switched on.
  const english = await video.evaluate((v: HTMLVideoElement) => {
    const track = Array.from(v.textTracks).find((t) => t.language === 'en');
    return { mode: track?.mode, label: track?.label };
  });
  expect(english.label).toBe('English');
  expect(english.mode).not.toBe('showing');
  expect(violations).toEqual([]);
});

/** Every /media/ file a page asks for, by name. */
function mediaRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/media/')) seen.push(path.slice('/media/'.length));
  });
  return seen;
}

async function oneShape(browser: Browser, base: string, width: number, height: number) {
  const phone = width < 640;
  const ctx = await browser.newContext({
    viewport: { width, height },
    isMobile: phone,
    hasTouch: phone,
    baseURL: base,
  });
  const page = await ctx.newPage();
  const seen = mediaRequests(page);
  await page.goto('/');
  const video = page.locator('video.how-video:visible');
  await expect(video).toHaveCount(1);
  await video.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  // Before play: this shape's poster only, and no video at all.
  const posters = seen.filter((f) => f.endsWith('.jpg'));
  expect(posters, `${String(width)}px posters`).toHaveLength(1);
  expect(posters[0]).toMatch(phone ? /-tall-v\d+\.jpg$/ : /^how-it-works-poster-v\d+\.jpg$/);
  expect(
    seen.filter((f) => f.endsWith('.mp4')),
    `${String(width)}px before play`,
  ).toEqual([]);

  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 })
    .toBeGreaterThan(0.5);
  // On play: one file, of this shape (asked for in parts, it is still one file).
  const files = [...new Set(seen.filter((f) => f.endsWith('.mp4')))];
  expect(files, `${String(width)}px video files`).toHaveLength(1);
  expect(files[0]).toMatch(phone ? /-tall-v\d+\.mp4$/ : /^how-it-works(-core)?-v\d+\.mp4$/);
  await ctx.close();
}

test('one video file per screen: the tall one on a phone, the wide one on a desktop', async ({
  browser,
  page,
}, info) => {
  test.skip(!info.project.name.startsWith('phone-android'), 'one run covers both sizes');
  await page.goto('/');
  const base = new URL(page.url()).origin;
  await oneShape(browser, base, 390, 844);
  await oneShape(browser, base, 1280, 800);
});
