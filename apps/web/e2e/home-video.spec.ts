// The front page's "See how it works" video (decision 0050): the right shape
// for the screen, one file fetched, and only once someone presses play; it
// starts from the press (src set directly, with sound, muted if a browser
// refuses sound), offers the file itself if it does not start, and plays under
// the production Content Security Policy, with its English lines in the
// picture rather than switched on as captions (they would show twice).
import type { Browser, Page } from '@playwright/test';
import { expectAccessible } from './support.ts';
import { expect, test } from './test.ts';

test('the video plays from the button under the CSP, captions not doubled', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
      violations.push(message.text());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'See how it works' })).toBeVisible();
  const video = page.locator('video.how-video');
  await expect(video).toHaveCount(1);
  const play = page.getByRole('button', { name: 'Play the video' });
  await play.scrollIntoViewIfNeeded();
  await expectAccessible(page);

  // Press play, as a visitor does, and let it run.
  await play.click();
  await expect(play).toHaveCount(0);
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
  const player = page.locator('.how-player');
  await player.scrollIntoViewIfNeeded();
  // The whole player fits on the screen under the site's header, held either way.
  const fits = await player.boundingBox();
  const header = (await page.locator('header.top').boundingBox())?.height ?? 0;
  expect(fits?.height ?? Infinity, `${size} player height`).toBeLessThanOrEqual(height - header);
  await page.waitForTimeout(500);
  // Before play: this shape's poster only, and no video at all, in every
  // browser (WebKit does not keep to preload="none", so the page names no file
  // until the play button is pressed).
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

  // Play as a visitor does: a tap on the play button in the middle of the
  // player on a touch screen, a click with a mouse. It is big enough to hit.
  const play = page.getByRole('button', { name: 'Play the video' });
  const target = await play.boundingBox();
  expect(Math.min(target?.width ?? 0, target?.height ?? 0)).toBeGreaterThanOrEqual(44);
  if (touch) await play.tap();
  else await play.click();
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

test('one video file per screen, none before play: tall on a phone, wide on a desktop', async ({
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

/** Records every play() the page makes and how it ended, before any page script runs. */
const recordPlays = () => {
  const w = window as unknown as { plays: string[] };
  w.plays = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with .call(this)
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    const p = play.call(this);
    p.then(
      () => w.plays.push(`ok muted=${String(this.muted)}`),
      (e: unknown) => w.plays.push(`rejected ${(e as Error).name}`),
    );
    return p;
  };
};

/** Presses the play button as this device would: a tap on touch, else a click. */
async function press(page: Page, touch: boolean) {
  const play = page.getByRole('button', { name: 'Play the video' });
  await play.scrollIntoViewIfNeeded();
  if (touch) await play.tap();
  else await play.click();
}

test('a press starts it: src set directly, no <source>, playing, nothing refused', async ({
  page,
}, info) => {
  await page.addInitScript(recordPlays);
  await page.goto('/');
  await press(page, info.project.use.hasTouch === true);
  const video = page.locator('video.how-video');
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 })
    .toBeGreaterThan(0.5);
  const state = await video.evaluate((v: HTMLVideoElement) => ({
    src: v.getAttribute('src'),
    sources: v.querySelectorAll('source').length,
  }));
  expect(state.src).toMatch(/^\/media\/how-it-works(-core)?(-tall)?-v\d+\.mp4$/);
  expect(state.sources).toBe(0);
  const plays = await page.evaluate(() => (window as unknown as { plays: string[] }).plays);
  expect(plays.filter((p) => p.startsWith('rejected'))).toEqual([]);
  await expect(page.locator('.how-fallback')).toHaveCount(0);
});

test('refused sound: it plays muted instead', async ({ page }, info) => {
  // The first play() is refused as a browser refuses sound; the second goes through.
  await page.addInitScript(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with .call(this)
    const play = HTMLMediaElement.prototype.play;
    let refused = false;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      if (!refused) {
        refused = true;
        return Promise.reject(new DOMException('No sound without a gesture', 'NotAllowedError'));
      }
      return play.call(this);
    };
  });
  await page.goto('/');
  await press(page, info.project.use.hasTouch === true);
  const video = page.locator('video.how-video');
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 })
    .toBeGreaterThan(0.5);
  expect(await video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  await expect(page.locator('.how-fallback')).toHaveCount(0);
});

for (const failure of ['play() always refused', 'the video request fails'] as const)
  test(`when it does not start (${failure}): a link to open the file itself`, async ({
    page,
  }, info) => {
    if (failure === 'play() always refused')
      await page.addInitScript(() => {
        HTMLMediaElement.prototype.play = () =>
          Promise.reject(new DOMException('Not supported here', 'NotSupportedError'));
      });
    else await page.route('**/media/*.mp4', (route) => route.abort());
    await page.goto('/');
    await press(page, info.project.use.hasTouch === true);
    const file = await page
      .locator('video.how-video')
      .evaluate((v: HTMLVideoElement) => v.getAttribute('src'));
    const fallback = page.locator('.how-fallback');
    await expect(fallback).toBeVisible({ timeout: 6_000 });
    await expect(fallback).toContainText('The video did not start here.');
    const link = fallback.getByRole('link', { name: 'Open the video (MP4)' });
    await expect(link).toHaveAttribute('href', file ?? 'no file');
    await expect(link).toHaveAttribute('target', '_self');
    expect(await link.getAttribute('download')).toBeNull();
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expectAccessible(page);
  });
