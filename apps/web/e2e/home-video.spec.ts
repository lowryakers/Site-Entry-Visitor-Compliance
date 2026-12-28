// The front page's "See how it works" video (decision 0050), in Chromium and
// in the iPhone's WebKit. The player is plain HTML with native controls and no
// <source> children: /site/video-v11.js picks one file before anything loads
// (tall up to 640px wide, wide otherwise) and sets video.src. No script starts
// it. The same script fills the live region under the player with a link to
// that file if the video fails or does not start after a press of play.
// Every page here runs under the production Content Security Policy (the test
// fixture fails a test on any violation).
import { mkdirSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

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
  // On the English page the English track is there but off: the lines are
  // already drawn into the picture (decision 0062).
  const english = await video(page).evaluate((v: HTMLVideoElement) => {
    const track = Array.from(v.textTracks).find((t) => t.language === 'en');
    return { mode: track?.mode, label: track?.label };
  });
  expect(english.label).toBe('English');
  expect(english.mode).toBe('disabled');
});

test('a video that cannot load: the link to open it, within 2 s', async ({ page }) => {
  await page.route('**/media/*.mp4', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await page.reload();
  const link = status(page).getByRole('link', { name: 'Open the video (MP4)' });
  await expect(link).toBeVisible({ timeout: 2_000 });
  // The link is the file the script chose for this screen, the one that failed.
  const chosen = await video(page).evaluate((v: HTMLVideoElement) =>
    window.matchMedia('(max-width:640px)').matches ? v.dataset.srcTall : v.dataset.srcWide,
  );
  expect(chosen).toMatch(/\/media\/how-it-works(-core)?(-tall)?-v\d+\.mp4$/);
  expect(new URL((await link.getAttribute('href')) ?? '', page.url()).pathname).toBe(chosen);
  await expect(status(page)).toContainText('The video did not start here.');
  await expect(status(page)).toContainText('Code:');
  // The extended code (decision 0061): the error, the browser's message if it
  // gives one, the player's states, and the file.
  expect(await player(page).getAttribute('data-start-error')).toMatch(
    /^media-error-\d( · [^·]{1,80})? · ns\d rs\d · how-it-works(-core)?(-tall)?-v\d+\.mp4$/,
  );
  const box = await link.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test('the file is chosen once, by the script: no video is asked for before it arrives', async ({
  page,
}) => {
  // In the order things happen: the script's answer, then each mp4 asked for.
  const order: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.endsWith('.mp4')) order.push(path);
  });
  page.on('requestfinished', (r) => {
    if (new URL(r.url()).pathname === '/site/video-v11.js') order.push('script');
  });
  await page.route('**/site/video-v11.js', async (route) => {
    await new Promise((done) => setTimeout(done, 1_500));
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentSrc), { timeout: 5_000 })
    .toMatch(/\.mp4$/);
  await page.waitForTimeout(500);
  expect(order[0]).toBe('script');
  expect(new Set(order.slice(1)).size).toBe(1);
});

/**
 * A person's tap on the native play control. Where it is depends on the
 * engine: iOS draws a big play button in the middle of the player; Chromium on
 * Android a small one at the bottom left. Tap the middle first, then, if it is
 * still paused, the bottom-left button. Both are real taps; no script calls play().
 */
const tapPlay = async (page: Page) => {
  const box = await video(page).boundingBox();
  if (!box) throw new Error('no player');
  const tap = async (x: number, y: number) => {
    if (test.info().project.use.hasTouch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
  };
  const paused = () => video(page).evaluate((v: HTMLVideoElement) => v.paused);
  await tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(1_000);
  if (await paused()) await tap(box.x + 28, box.y + box.height - 48);
};

test('on a phone: the tall file, no note within 5 s, and a tap on play starts it', async ({
  page,
}, info) => {
  test.skip((page.viewportSize()?.width ?? 0) > 640, 'phones only');
  await page.goto('/');
  await video(page).scrollIntoViewIfNeeded();
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentSrc))
    .toMatch(TALL);
  // No note in the first 5 s (version 5 showed "no-source" here on an iPhone).
  await page.waitForTimeout(5_000);
  await expect(status(page)).toBeEmpty();
  await expect(player(page)).not.toHaveAttribute('data-start-error');
  mkdirSync(SHOTS, { recursive: true });
  await player(page).screenshot({
    path: new URL(`${info.project.name}-player.png`, SHOTS).pathname,
  });
  await tapPlay(page);
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 5_000 })
    .toBeGreaterThan(1);
  await expect(status(page)).toBeEmpty();
});

test('on a desktop at 1280x800: the wide file, and no note', async ({
  browser,
  browserName,
}, info) => {
  test.skip(
    browserName !== 'chromium' || info.project.name !== 'phone-android',
    'once, in Chromium',
  );
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL ?? '',
    extraHTTPHeaders: { 'x-forwarded-for': '10.250.250.250' },
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  // Its own context, so the suite's CSP watch is repeated here.
  const violations: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy/i.test(m.text()))
      violations.push(m.text());
  });
  await page.goto('/');
  await video(page).scrollIntoViewIfNeeded();
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentSrc))
    .toMatch(WIDE);
  await page.waitForTimeout(5_000);
  await expect(status(page)).toBeEmpty();
  await expect(player(page)).not.toHaveAttribute('data-start-error');
  mkdirSync(SHOTS, { recursive: true });
  await player(page).screenshot({
    path: new URL('desktop-chromium-1280-player.png', SHOTS).pathname,
  });
  expect(violations).toEqual([]);
  await context.close();
});

test('a file the browser cannot play: the note gives the extended code, with the browser’s message', async ({
  page,
}) => {
  // The page as served, its video pointed at a text file (decision 0061).
  await page.route('**/', async (route) => {
    if (new URL(route.request().url()).pathname !== '/') return route.continue();
    const res = await route.fetch();
    const html = (await res.text()).replace(
      /data-src-(wide|tall)="[^"]*"/g,
      'data-src-$1="/robots.txt"',
    );
    return route.fulfill({ response: res, body: html });
  });
  await page.goto('/');
  const link = status(page).getByRole('link', { name: 'Open the video (MP4)' });
  await expect(link).toBeVisible({ timeout: 5_000 });
  expect(new URL((await link.getAttribute('href')) ?? '', page.url()).pathname).toBe('/robots.txt');
  // "media-error-4 · <the browser's own message> · ns3 rs0 · robots.txt": the
  // message whenever the browser gives one (Chromium does; WebKit on Linux, as
  // in CI, gives none), so the code is checked against the element itself.
  const code = (await status(page).locator('small').textContent()) ?? '';
  const state = await video(page).evaluate((v: HTMLVideoElement) => ({
    code: v.error?.code ?? 0,
    message: (v.error?.message ?? '').trim().slice(0, 80),
  }));
  expect(state.code).toBeGreaterThan(0);
  expect(code).toMatch(/^Code: media-error-\d( · [^·]{1,80})? · ns\d rs\d · robots\.txt$/);
  if (state.message) expect(code).toContain(` · ${state.message} · `);
  else
    expect(code).toMatch(new RegExp(`^Code: media-error-${String(state.code)} · ns\\d rs\\d · `));
  if (test.info().project.name !== 'phone-iphone') expect(state.message).not.toBe('');
  const reason = (await player(page).getAttribute('data-start-error')) ?? '';
  expect(code).toBe(`Code: ${reason}`);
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

// Decision 0062: no <track> in the player's HTML (it breaks playback on iOS
// 18.7); video-v11.js adds both once the metadata has loaded. English page:
// none showing (each shot's headline carries the gist, decision 0118).
// Spanish page: Spanish showing.
for (const language of ['en', 'es'] as const) {
  test(`captions are added after the metadata loads; ${language === 'en' ? 'none' : 'Spanish'} on by default (${language} page)`, async ({
    page,
  }) => {
    if (language === 'es') {
      // The front page is English (decision 0046); serve it with lang="es" to
      // see the script follow the page's language.
      await page.route('**/', async (route: Route) => {
        const res = await route.fetch();
        const body = (await res.text()).replace('<html lang="en"', '<html lang="es"');
        await route.fulfill({ response: res, body });
      });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect
      .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    await expect
      .poll(() =>
        video(page).evaluate((v: HTMLVideoElement) =>
          [...v.textTracks].map((t) => `${t.language}:${t.label}:${t.mode}`),
        ),
      )
      .toEqual(
        language === 'en'
          ? ['en:English:disabled', 'es:Español:disabled']
          : ['en:English:disabled', 'es:Español:showing'],
      );
    const defaults = await video(page).evaluate((v: HTMLVideoElement) =>
      [...v.querySelectorAll('track')].filter((t) => t.default).map((t) => t.srclang),
    );
    expect(defaults).toEqual(language === 'en' ? [] : ['es']);
    if (language === 'en') {
      // Turning captions on (what the CC control does) shows the English track.
      await video(page).evaluate((v: HTMLVideoElement) => {
        const en = [...v.textTracks].find((t) => t.language === 'en');
        if (en) en.mode = 'showing';
      });
      await expect
        .poll(() =>
          video(page).evaluate((v: HTMLVideoElement) =>
            [...v.textTracks].filter((t) => t.mode === 'showing').map((t) => t.language),
          ),
        )
        .toEqual(['en']);
    }
    await expect(player(page)).not.toHaveAttribute('data-captions', 'off');
    await expect(status(page)).toBeEmpty();
  });
}

/** The front page served with lang="es", to see the script follow the page's language. */
const spanishPage = (page: Page) =>
  page.route('**/', async (route: Route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace('<html lang="en"', '<html lang="es"');
    await route.fulfill({ response: res, body });
  });

/**
 * The player's own media error, as the browser raises it when the signal
 * drops mid-play (MEDIA_ERR_NETWORK, code 2): the element's error, then its
 * error event. The file itself stays good, so the reload that follows works.
 */
const mediaError = (page: Page, code: number) =>
  video(page).evaluate((v: HTMLVideoElement, c) => {
    Object.defineProperty(v, 'error', {
      configurable: true,
      get: () => ({ code: c, message: '' }),
    });
    v.dispatchEvent(new Event('error'));
    delete (v as { error?: unknown }).error;
  }, code);

const showingTracks = (page: Page) =>
  video(page).evaluate((v: HTMLVideoElement) =>
    [...v.textTracks].filter((t) => t.mode === 'showing').map((t) => t.language),
  );

// Decision 0128 (version 11): a media error never takes the captions off for
// good. After the reload they are back as they were, and the player is back
// where it stopped.
test('a network error mid-play on a Spanish page: the Spanish captions come back, from where it stopped', async ({
  page,
}) => {
  await spanishPage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect.poll(() => showingTracks(page), { timeout: 10_000 }).toEqual(['es']);
  // In view, as a person sees it: WebKit does not play a player off screen.
  await video(page).scrollIntoViewIfNeeded();
  await play(page);
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 5_000 })
    .toBeGreaterThan(1.5);
  const stoppedAt = await video(page).evaluate((v: HTMLVideoElement) => {
    v.pause();
    return v.currentTime;
  });
  await mediaError(page, 2);
  // Reloaded: the tracks were taken off and put on again once its metadata came back.
  await expect.poll(() => showingTracks(page), { timeout: 10_000 }).toEqual(['es']);
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeCloseTo(stoppedAt, 0);
  await expect(player(page)).not.toHaveAttribute('data-captions', 'off');
  const cc = page.locator('.how-cc');
  await expect(cc).toBeVisible();
  await expect(cc).toHaveAttribute('aria-pressed', 'true');
  await expect(status(page)).toBeEmpty();
  // A second drop later on, after it played on: back again, never off for good.
  await play(page);
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 5_000 })
    .toBeGreaterThan(stoppedAt + 1);
  await mediaError(page, 2);
  await expect.poll(() => showingTracks(page), { timeout: 10_000 }).toEqual(['es']);
  await expect(player(page)).not.toHaveAttribute('data-captions', 'off');
  await expect(status(page)).toBeEmpty();
});

test('a media error just after a press of play: no "did not start" note 8 s later', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('/');
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.textTracks.length), {
      timeout: 10_000,
    })
    .toBe(2);
  // Pressed, and the signal drops before it moves (as the press is heard,
  // before "playing"): the reload forgets the press.
  await video(page).evaluate((v: HTMLVideoElement) => {
    v.addEventListener(
      'play',
      () => {
        Object.defineProperty(v, 'error', {
          configurable: true,
          get: () => ({ code: 2, message: '' }),
        });
        v.dispatchEvent(new Event('error'));
        delete (v as { error?: unknown }).error;
      },
      { once: true },
    );
    v.muted = true;
    void v.play().catch(() => undefined);
  });
  await page.clock.runFor(9_000);
  await expect(status(page)).toBeEmpty();
  await expect(player(page)).not.toHaveAttribute('data-start-error');
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.textTracks.length))
    .toBe(2);
});

test('the tracks stop the video from playing at all (iOS 18.7): once without them, then the note', async ({
  page,
}) => {
  await page.goto('/');
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.textTracks.length), {
      timeout: 10_000,
    })
    .toBe(2);
  const reloaded = () =>
    video(page).evaluate(
      (v: HTMLVideoElement) =>
        new Promise<void>((done) => {
          v.addEventListener(
            'loadedmetadata',
            () => {
              done();
            },
            { once: true },
          );
        }),
    );
  // Error 4 with the tracks on, before it ever moved: reloaded with them…
  const first = reloaded();
  await mediaError(page, 4);
  await first;
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.textTracks.length))
    .toBe(2);
  await expect(player(page)).not.toHaveAttribute('data-captions', 'off');
  // …and again with no progress: tried once without them (decision 0062).
  const second = reloaded();
  await mediaError(page, 4);
  await second;
  await expect(player(page)).toHaveAttribute('data-captions', 'off');
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.textTracks.length)).toBe(0);
  await expect(page.locator('.how-cc')).toBeHidden();
  await expect(status(page)).toBeEmpty();
  // Failing even so: no reload without end, the note with its code.
  await mediaError(page, 4);
  await expect(status(page).getByRole('link', { name: 'Open the video (MP4)' })).toBeVisible();
  expect(await player(page).getAttribute('data-start-error')).toMatch(
    /^media-error-4 · captions-off · /,
  );
});

// Decision 0118: English captions stay off by default, and a Captions button
// under the player (the native CC control varies, and iPhone Safari's inline
// player has none) turns them on and off, with aria-pressed following.
test('the Captions button: 44×44 at 390px, under the player, turns English captions on and off', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const cc = page.getByRole('button', { name: 'Captions', exact: true });
  await expect(cc).toBeVisible();
  await expect(cc).toHaveAttribute('aria-pressed', 'false');
  const box = await cc.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  // Under the player, never over the picture or its controls.
  const frame = await player(page).boundingBox();
  expect(box?.y ?? 0).toBeGreaterThanOrEqual((frame?.y ?? 0) + (frame?.height ?? 0));
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  const showing = () =>
    video(page).evaluate((v: HTMLVideoElement) =>
      [...v.textTracks].filter((t) => t.mode === 'showing').map((t) => t.language),
    );
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.textTracks.length), {
      timeout: 10_000,
    })
    .toBe(2);
  await expect.poll(showing).toEqual([]);
  // Enter turns English on, Space turns it off: a real <button>.
  await cc.focus();
  await page.keyboard.press('Enter');
  await expect(cc).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(showing).toEqual(['en']);
  expect(await cc.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Space');
  await expect(cc).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(showing).toEqual([]);
  await cc.click();
  await expect(cc).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(showing).toEqual(['en']);
  // Turned off another way (the native control), the button follows.
  await video(page).evaluate((v: HTMLVideoElement) => {
    for (const t of v.textTracks) t.mode = 'disabled';
  });
  await expect(cc).toHaveAttribute('aria-pressed', 'false');
});

test('the HTML player has no <track> before the script adds them', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const scripted = /<video class="how-video" [^>]*>[\s\S]*?<\/video>/.exec(html)?.[0] ?? '';
  expect(scripted).not.toBe('');
  expect(scripted).not.toContain('<track');
});
