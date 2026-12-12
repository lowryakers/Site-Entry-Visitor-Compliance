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
  const video = page.locator('video.how-video');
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

/** A screen to try, and the shape of file it should get. */
interface Screen {
  width: number;
  height: number;
  /** A phone or tablet: touch, and a mobile browser's own player. */
  touch: boolean;
  shape: 'tall' | 'wide';
}

async function oneShape(
  browser: Browser,
  browserName: string,
  base: string,
  project: string,
  screen: Screen,
) {
  const { width, height, touch, shape } = screen;
  const size = `${String(width)}x${String(height)}`;
  const ctx = await browser.newContext({
    viewport: { width, height },
    isMobile: touch,
    hasTouch: touch,
    baseURL: base,
  });
  const page = await ctx.newPage();
  const seen = mediaRequests(page);
  await page.goto('/');
  const video = page.locator('video.how-video');
  await expect(video).toHaveCount(1);
  await video.scrollIntoViewIfNeeded();
  // The whole player fits on the screen under the site's header, held either way.
  const fits = await video.boundingBox();
  const header = (await page.locator('header.top').boundingBox())?.height ?? 0;
  expect(fits?.height ?? Infinity, `${size} player height`).toBeLessThanOrEqual(height - header);
  await page.waitForTimeout(500);
  // Before play: this shape's poster only, and no video at all, in every
  // browser (WebKit does not keep to preload="none", so the page names no file
  // until /site/video-v3.js picks one).
  const before = [...seen];
  const posters = before.filter((f) => f.endsWith('.jpg'));
  expect(posters, `${size} posters`).toHaveLength(1);
  expect(posters[0]).toMatch(
    shape === 'tall' ? /-tall-v\d+\.jpg$/ : /^how-it-works-poster-v\d+\.jpg$/,
  );
  expect(
    before.filter((f) => f.endsWith('.mp4')),
    `${size} before play (${browserName})`,
  ).toEqual([]);

  // Play as a visitor does. On a touch screen, a tap on the player: in the
  // middle, where a phone's own player puts its big play button, and if that
  // only shows the controls (as Chromium's does here), on the play control at
  // the bottom left of the control bar. With a mouse, play() as a click does.
  if (touch) {
    const box = await video.boundingBox();
    if (!box) throw new Error('no player');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(1000);
    if (await video.evaluate((v: HTMLVideoElement) => v.paused))
      await page.touchscreen.tap(box.x + 24, box.y + box.height - 46);
  } else await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 })
    .toBeGreaterThan(0.5);
  // On play, and for the whole visit: one file, of this shape (asked for in
  // parts, it is still one file).
  const files = [...new Set(seen.filter((f) => f.endsWith('.mp4')))];
  expect(files, `${size} video files`).toHaveLength(1);
  expect(files[0]).toMatch(
    shape === 'tall' ? /-tall-v\d+\.mp4$/ : /^how-it-works(-core)?-v\d+\.mp4$/,
  );
  // Printed for the PR: what each screen asked for, before and after play.
  console.log(
    `MEDIA ${project} ${size}: before play [${[...new Set(before)].join(', ')}]; after play [${[...new Set(seen)].join(', ')}]`,
  );
  await ctx.close();
}

test('one video file per screen: the tall one on a phone, the wide one on a desktop', async ({
  browser,
  browserName,
  page,
}, info) => {
  // Chromium (Android) and WebKit (iPhone, in CI): each runs every screen.
  test.skip(!/^phone-/.test(info.project.name), 'the phone projects cover every size');
  await page.goto('/');
  const base = new URL(page.url()).origin;
  const screens: Screen[] = [
    { width: 390, height: 844, touch: true, shape: 'tall' },
    // A phone held sideways is wider than 640px: it gets the wide cut, whose
    // phone scenes fill the height and whose words are large enough for it.
    { width: 844, height: 390, touch: true, shape: 'wide' },
    { width: 1280, height: 800, touch: false, shape: 'wide' },
  ];
  for (const screen of screens)
    await oneShape(browser, browserName, base, info.project.name, screen);
});

test('without JavaScript the wide video still plays', async ({ browser, page }, info) => {
  test.skip(!info.project.name.startsWith('phone-android'), 'one run is enough');
  await page.goto('/');
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    javaScriptEnabled: false,
    baseURL: new URL(page.url()).origin,
  });
  const off = await ctx.newPage();
  const seen = mediaRequests(off);
  await off.goto('/');
  // The script's player stays hidden; the <noscript> one shows, with the wide file.
  const video = off.locator('video.how-video:visible');
  await expect(video).toHaveCount(1);
  await expect(video.locator('source')).toHaveAttribute(
    'src',
    /^\/media\/how-it-works(-core)?-v\d+\.mp4$/,
  );
  await video.scrollIntoViewIfNeeded();
  // A click on the player's own play button, bottom left above the seek bar,
  // as a visitor does with a mouse (page scripts are off; the test's own reads
  // still work).
  const box = await video.boundingBox();
  if (!box) throw new Error('no player');
  await off.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await off.mouse.click(box.x + 24, box.y + box.height - 47);
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 })
    .toBeGreaterThan(0.5);
  expect([...new Set(seen.filter((f) => f.endsWith('.mp4')))]).toHaveLength(1);
  await ctx.close();
});
