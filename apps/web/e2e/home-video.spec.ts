// The front page's "See how it works" video (decision 0050), in Chromium and
// in the iPhone's WebKit. The player is plain HTML: two <source>s picked by
// the screen's width, native controls, no script starting it. /site/video-v5.js
// only watches, and fills the live region under the player with a link to the
// file itself if the video fails or does not start after a press of play.
// Every page here runs under the production Content Security Policy (the test
// fixture fails a test on any violation).
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';

const TALL = /\/media\/how-it-works(-core)?-tall-v\d+\.mp4$/;
const WIDE = /\/media\/how-it-works(-core)?-v\d+\.mp4$/;

/** Every mp4 a page asks for, by path. */
function mp4Requests(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.endsWith('.mp4')) seen.push(path);
  });
  return seen;
}

const video = (page: Page) => page.locator('video.how-video');
const status = (page: Page) => page.locator('.how-status');
const player = (page: Page) => page.locator('.how-player');
const play = (page: Page) =>
  video(page).evaluate((v: HTMLVideoElement) => {
    v.muted = true;
    void v.play().catch(() => undefined);
  });

for (const [width, height, shape] of [
  [390, 844, 'tall'],
  [1280, 800, 'wide'],
] as const)
  test(`at ${String(width)}x${String(height)}, before any play, the only video asked for is the ${shape} one`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const seen = mp4Requests(page);
    await page.goto('/');
    await expect(video(page)).toBeVisible();
    await expect
      .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentSrc))
      .toMatch(shape === 'tall' ? TALL : WIDE);
    await page.waitForTimeout(500);
    const files = [...new Set(seen)];
    for (const file of files) expect(file).toMatch(shape === 'tall' ? TALL : WIDE);
    expect(files.length).toBeLessThanOrEqual(1);
    // Nothing is playing, and the live region is empty.
    expect(await video(page).evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
    await expect(status(page)).toBeEmpty();
  });

test('the video plays, and the live region stays empty', async ({ page }) => {
  await page.goto('/');
  await video(page).scrollIntoViewIfNeeded();
  await play(page);
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 5_000 })
    .toBeGreaterThan(1);
  await expect(status(page)).toBeEmpty();
  await expect(player(page)).not.toHaveAttribute('data-start-error');
  // The English is in the picture: its track is there, but not switched on.
  const english = await video(page).evaluate((v: HTMLVideoElement) => {
    const track = Array.from(v.textTracks).find((t) => t.language === 'en');
    return { mode: track?.mode, label: track?.label };
  });
  expect(english.label).toBe('English');
  expect(english.mode).not.toBe('showing');
});

test('a video that cannot load: the link to open it, within 2 s', async ({ page }) => {
  await page.route('**/media/*.mp4', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await page.reload();
  const link = status(page).getByRole('link', { name: 'Open the video (MP4)' });
  await expect(link).toBeVisible({ timeout: 2_000 });
  expect(await link.getAttribute('href')).toMatch(
    /\/media\/how-it-works(-core)?(-tall)?-v\d+\.mp4$/,
  );
  await expect(status(page)).toContainText('The video did not start here.');
  await expect(status(page)).toContainText('Code:');
  expect(await player(page).getAttribute('data-start-error')).toMatch(/^(media-error|no-source)/);
  const box = await link.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test('a video that failed before the script ran: the link all the same', async ({ page }) => {
  // The video answers 404 at once and the watcher arrives late, as on a fast
  // failure (WebKit can finish the 404 before a deferred script runs).
  await page.route('**/media/*.mp4', (route) => route.fulfill({ status: 404, body: '' }));
  await page.route('**/site/video-v5.js', async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => video(page).evaluate((v: HTMLVideoElement) => v.networkState)).toBe(3);
  const link = status(page).getByRole('link', { name: 'Open the video (MP4)' });
  await expect(link).toBeVisible({ timeout: 5_000 });
  expect(await player(page).getAttribute('data-start-error')).toMatch(/^(media-error|no-source)/);
});

/** Holds every mp4 request until released. */
function hold(page: Page) {
  const held: Route[] = [];
  let open = false;
  void page.route('**/media/*.mp4', (route) => {
    if (open) void route.continue();
    else held.push(route);
  });
  return {
    release: async () => {
      open = true;
      for (const route of held.splice(0)) await route.continue();
    },
  };
}

test('a press that does not start it: the link at 8 s, gone once it plays', async ({ page }) => {
  const requests = hold(page);
  // WebKit counts the held video toward the page's load event: wait for the
  // document only.
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await video(page).scrollIntoViewIfNeeded();
  const pressed = Date.now();
  await play(page);
  // Not before 7 s…
  await page.waitForTimeout(7_000 - (Date.now() - pressed));
  await expect(status(page)).toBeEmpty();
  // …and there by about 8 s.
  const link = status(page).getByRole('link', { name: 'Open the video (MP4)' });
  await expect(link).toBeVisible({ timeout: 3_000 });
  expect(Date.now() - pressed).toBeGreaterThanOrEqual(7_900);
  expect(await player(page).getAttribute('data-start-error')).toMatch(/^stalled/);

  // The video arrives after all: once it plays, the link goes.
  await requests.release();
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentTime), {
      timeout: 15_000,
    })
    .toBeGreaterThan(0.5);
  await expect(status(page)).toBeEmpty();
  await expect(player(page)).not.toHaveAttribute('data-start-error');
});

test('an abort (load() again while loading) never shows the link', async ({ page }) => {
  // Slow enough that the reload lands while the first load is still going.
  await page.route('**/media/*.mp4', async (route) => {
    await new Promise((done) => setTimeout(done, 1_000));
    await route.continue().catch(() => undefined);
  });
  await page.goto('/');
  const events = await video(page).evaluate(
    (v: HTMLVideoElement) =>
      new Promise<string[]>((done) => {
        const seen: string[] = [];
        for (const name of ['abort', 'emptied']) v.addEventListener(name, () => seen.push(name));
        v.load();
        window.setTimeout(() => {
          v.load();
          window.setTimeout(() => {
            done(seen);
          }, 3_000);
        }, 200);
      }),
  );
  expect(events).toEqual(expect.arrayContaining(['emptied']));
  await expect(status(page)).toBeEmpty();
  await expect(player(page)).not.toHaveAttribute('data-start-error');
});
