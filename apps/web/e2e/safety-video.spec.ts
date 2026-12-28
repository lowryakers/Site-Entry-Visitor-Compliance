// The site's safety video (decision 0089), in a browser, in English and
// Spanish. The owner adds the MP4 and its captions in Setup (straight to the
// test bucket, as in production). A driver at the gate gets the video step:
// skipping ahead is sent back, Continue opens only at the end, and the visit
// record says which version was watched and when. With "at the gate" off, an
// unwatched visitor is told to watch it on their phone first. An invited
// visitor watches it on the invite page, and the gate does not ask again.
import { mkdirSync } from 'node:fs';
import type { Browser, Page, Route, TestInfo } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import {
  answer,
  answerAll,
  fillContact,
  screenIsSound,
  staffNav,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { latestInviteTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';
import { driverDetails, phone } from './reuse.ts';
import { addVideoByRequest, MP4 } from './safety-video-setup.ts';
import { videoEn } from '../src/i18n/video-en.ts';
import { videoEs } from '../src/i18n/video-es.ts';
import { MAX_RESTARTS, STALL_MS, STUCK_MS } from '../src/entry/watch-tracker.ts';
import { inviteEn } from '../src/i18n/invite-en.ts';
import { inviteEs } from '../src/i18n/invite-es.ts';

const VIDEO = { en: videoEn, es: videoEs } as const;
const INVITE = { en: inviteEn, es: inviteEs } as const;
const VTT = (line: string) => Buffer.from(`WEBVTT\n\n00:00.000 --> 00:03.000\n${line}\n`, 'utf8');
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname, fullPage: true });
};
const starter = PACKS.find((p) => p.id === 'starter');
const rules = starter?.agreements.find((a) => a.key === 'site_rules');
const guest = starter?.visitorTypes.find((t) => t.key === 'guest');

/** Every visible button on a visitor's screen is at least 44 by 44 points. */
async function buttonsAreBigEnough(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button, [role=button], input[type=submit]')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ label: el.textContent.trim(), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
      .map(({ label, box }) => `${label} ${String(box.width)}x${String(box.height)}`),
  );
  expect(small).toEqual([]);
}

async function visitorScreen(page: Page, name: string) {
  await screenIsSound(page);
  await targetsFitTheDevice(page);
  await buttonsAreBigEnough(page);
  await shot(page, name);
}

const player = (page: Page) => page.locator('video');

/**
 * Plays from where it is, muted (as a test may; a person taps play). Waits for
 * the browser's answer: a refused or failed start fails here, with its reason,
 * instead of as a timeout on "watched".
 */
const play = (page: Page) =>
  player(page).evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });

/** The owner adds the video (and captions) in Setup, as they would. */
async function addVideo(owner: Page, language: 'en' | 'es', device: string) {
  const l = CATALOG[language];
  await owner.goto('/app/setup');
  const section = owner.locator('#video');
  await expect(section.getByRole('heading', { name: l['video.setup.title'] })).toBeVisible();
  await expect(section.getByText(l['video.setup.none'])).toBeVisible();
  await section
    .getByTestId('video-file')
    .setInputFiles({ name: 'safety.mp4', mimeType: 'video/mp4', buffer: MP4 });
  await expect(section.getByTestId('video-current')).toContainText(
    l['video.setup.current'].split(' {n}')[0] ?? '',
  );
  await section
    .getByTestId('captions-en')
    .setInputFiles({ name: 'en.vtt', mimeType: 'text/vtt', buffer: VTT('Wear your hard hat.') });
  // As a person: the next file can be chosen once the first has saved. Until
  // then every file field here is disabled, which setInputFiles does not wait
  // for; two saves at once could answer out of order and show one caption.
  await expect(section.getByText(l['video.setup.captionsAdded'], { exact: true })).toHaveCount(1);
  await expect(section.getByTestId('captions-es')).toBeEnabled();
  await section
    .getByTestId('captions-es')
    .setInputFiles({ name: 'es.vtt', mimeType: 'text/vtt', buffer: VTT('Use su casco.') });
  await expect(section.getByText(l['video.setup.captionsAdded'], { exact: true })).toHaveCount(2);
  await screenIsSound(owner);
  await section.scrollIntoViewIfNeeded();
  // The section, not all of Setup: on an iPhone (3x) a full-page shot of Setup
  // in Spanish passes WebKit's 32,767-pixel limit once Setup has more sections.
  mkdirSync(SHOTS, { recursive: true });
  await section.screenshot({
    path: new URL(`video-setup-${language}-${device}.png`, SHOTS).pathname,
  });
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: a full watch at the gate counts; skipping ahead does not`, async ({
    page: owner,
    browser,
  }, info) => {
    if (!rules) throw new Error('starter pack changed');
    const l = CATALOG[language];
    const v = VIDEO[language];
    const device = info.project.name;
    await useLanguage(owner, language);
    const site = await signUpSiteByRequest(owner, `video-${language}-${device}`, 'starter');
    await addVideo(owner, language, device);

    const page = await phone(browser, info.project.use.baseURL ?? '', language);
    await driverDetails(page, site.qrPath, language, {
      first: 'Ana',
      email: `video-${language}-${device}-${Date.now()}@example.com`,
    });
    await expect(page.getByRole('heading', { name: v['video.title'] })).toBeVisible();
    await expect(player(page)).toHaveAttribute('data-watched', 'false');
    await expect
      .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
      .toBeGreaterThan(0);
    // The visitor's language's captions are the default track, and the other
    // language's is offered too. Whether a default track shows is the
    // browser's choice (iOS follows the phone's caption setting).
    await expect(player(page).locator('track[default]')).toHaveAttribute('srclang', language);
    await expect(player(page).locator('track')).toHaveCount(2);
    await expect(page.getByTestId('video-continue')).toBeDisabled();
    await visitorScreen(page, `video-step-${language}-${device}`);

    // Skipping ahead goes back to where they were, and does not count.
    await player(page).evaluate((e: HTMLVideoElement) => {
      e.currentTime = 2.8;
    });
    await expect(page.getByTestId('video-status')).toHaveText(v['video.noSkip']);
    await expect
      .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.currentTime))
      .toBeLessThan(1.5);
    await expect(page.getByTestId('video-continue')).toBeDisabled();

    // Played to the end: Continue opens.
    await play(page);
    await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('video-status')).toHaveText(v['video.done']);
    await shot(page, `video-step-done-${language}-${device}`);
    await page.getByTestId('video-continue').click();
    await expect(page.getByRole('heading', { name: rules.title[language] })).toBeVisible();
    await page.getByLabel(l['agreement.typedOnly']).check();
    await page.getByRole('button', { name: l['agreement.sign'] }).click();
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();

    // The record says which version, when, and where.
    await owner.goto('/app/visits');
    await owner.getByRole('link', { name: /Ana/ }).first().click();
    await expect(owner.getByTestId('visit-video')).toContainText(
      l['visit.video'].split(' {n}')[0] ?? '',
    );
    await expect(owner.getByTestId('visit-video')).toContainText(l['visit.video.gate']);
  });

  test(`${language}: when the video cannot load, the visitor is told and can try again; nothing counts`, async ({
    page: owner,
    browser,
  }, info) => {
    const v = VIDEO[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `video-err-${language}-${device}`, 'starter');
    await addVideoByRequest(owner);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);
    // Every file from the bucket fails, as with no signal at the gate.
    const bucket = (url: URL) => url.port === '4900';
    await page.context().route(bucket, (route) => route.abort('internetdisconnected'));
    await driverDetails(page, site.qrPath, language, {
      first: 'Di',
      email: `video-err-${language}-${device}-${Date.now()}@example.com`,
    });
    await expect(page.getByRole('heading', { name: v['video.title'] })).toBeVisible();
    await expect(page.getByText(v['video.failed'])).toBeVisible();
    await expect(page.getByRole('button', { name: v['video.retry'] })).toBeVisible();
    await expect(page.getByText(v['video.frontDesk'])).toBeVisible();
    await expect(page.locator('video')).toHaveCount(0);
    await expect(page.getByTestId('video-continue')).toBeDisabled();
    await visitorScreen(page, `safety-video-error-${language}-${device}`);

    // The signal is back: Try again loads it, and only a full watch opens Continue.
    await page.context().unroute(bucket);
    await page.getByRole('button', { name: v['video.retry'] }).click();
    await expect
      .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
      .toBeGreaterThan(0);
    await expect(player(page)).toHaveAttribute('data-watched', 'false');
    await expect(page.getByTestId('video-continue')).toBeDisabled();
    await play(page);
    await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
    await expect(page.getByTestId('video-continue')).toBeEnabled();
  });

  test(`${language}: with "at the gate" off, a walk-in on their own phone gets a button that opens the video in a new tab, then signs in`, async ({
    page: owner,
    browser,
  }, info) => {
    const v = VIDEO[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `video-off-${language}-${device}`, 'starter');
    await addVideoByRequest(owner);
    const origin = new URL(info.project.use.baseURL ?? '').origin;
    const off = await owner.request.put('/api/staff/safety-video/at-gate', {
      headers: { origin },
      data: { atGate: false },
    });
    expect(off.status()).toBe(200);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);
    await driverDetails(page, site.qrPath, language, {
      first: 'Bo',
      email: `video-off-${language}-${device}-${Date.now()}@example.com`,
    });
    await expect(page.getByRole('heading', { name: v['video.first.title'] })).toBeVisible();
    // On their own phone (the poster's code): no player, no code to scan with
    // the phone already in hand, but a button; and no way on without a watch.
    await expect(page.locator('video')).toHaveCount(0);
    await expect(page.getByRole('img', { name: v['video.first.qrLabel'] })).toHaveCount(0);
    await expect(page.getByText(v['video.first.bodyPhone'])).toBeVisible();
    const watchButton = page.getByRole('button', { name: v['video.first.watch'], exact: true });
    await expect(watchButton).toBeVisible();
    await expect(page.getByTestId('video-status')).toHaveText(v['video.first.waiting']);
    await expect(page.getByTestId('video-continue')).toHaveCount(0);
    await visitorScreen(page, `walkin-gate-phone-${language}-${device}`);

    // The button opens the video in a new tab, cut off from this one; this tab stays put.
    const gateUrl = page.url();
    const [watch] = await Promise.all([page.context().waitForEvent('page'), watchButton.click()]);
    await watch.waitForLoadState();
    expect(new URL(watch.url()).pathname).toMatch(/^\/w\/[A-Za-z0-9_-]{16,64}$/);
    expect(await watch.evaluate(() => window.opener === null)).toBe(true);
    expect(page.url()).toBe(gateUrl);
    await expect(watch.getByRole('heading', { name: v['video.title'] })).toBeVisible();
    await visitorScreen(watch, `qr-phone-watch-${language}-${device}`);
    await play(watch);
    await expect(player(watch)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
    await watch.getByTestId('video-continue').click();
    await expect(watch.getByRole('heading', { name: v['video.phone.doneTitle'] })).toBeVisible();
    await visitorScreen(watch, `qr-phone-done-${language}-${device}`);
    await watch.close();

    // Back on the sign-in tab: it sees the watch, and Continue signs in.
    await page.bringToFront();
    await expect(page.getByTestId('video-status')).toHaveText(v['video.first.watched']);
    await expect(watchButton).toHaveCount(0);
    await visitorScreen(page, `walkin-gate-phone-watched-${language}-${device}`);
    await page.getByTestId('video-continue').click();
    if (!rules) throw new Error('starter pack changed');
    await expect(page.getByRole('heading', { name: rules.title[language] })).toBeVisible();
    await page.getByLabel(CATALOG[language]['agreement.typedOnly']).check();
    await page.getByRole('button', { name: CATALOG[language]['agreement.sign'] }).click();
    await expect(
      page.getByRole('heading', { name: CATALOG[language]['pass.title'] }),
    ).toBeVisible();
  });

  test(`${language}: at a kiosk with "at the gate" off, the code opens the video on the visitor's phone`, async ({
    page: owner,
    browser,
  }, info) => {
    const v = VIDEO[language];
    const l = CATALOG[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    await signUpSiteByRequest(owner, `video-kiosk-${language}-${device}`, 'starter');
    await addVideoByRequest(owner);
    const origin = new URL(info.project.use.baseURL ?? '').origin;
    expect(
      (
        await owner.request.put('/api/staff/safety-video/at-gate', {
          headers: { origin },
          data: { atGate: false },
        })
      ).status(),
    ).toBe(200);
    const points = (await (
      await owner.request.post('/api/staff/entry-points/kiosk', { headers: { origin } })
    ).json()) as { kind: string; url: string | null }[];
    const kioskPath = new URL(points.find((p) => p.kind === 'kiosk')?.url ?? '').pathname;

    // The site's tablet at the door.
    const kiosk = await phone(browser, info.project.use.baseURL ?? '', language);
    await driverDetails(kiosk, kioskPath, language, {
      first: 'Cy',
      email: `video-kiosk-${language}-${device}-${Date.now()}@example.com`,
    });
    await expect(kiosk.getByRole('heading', { name: v['video.first.title'] })).toBeVisible();
    const qr = kiosk.getByRole('img', { name: v['video.first.qrLabel'] });
    await expect(qr).toBeVisible();
    const box = await qr.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(150);
    await expect(kiosk.locator('video')).toHaveCount(0);
    // A shared tablet never opens the video itself: the code is for the visitor's phone.
    await expect(kiosk.getByTestId('video-watch')).toHaveCount(0);
    await visitorScreen(kiosk, `qr-gate-kiosk-${language}-${device}`);

    // The code on screen is the link printed under it: decoded from its picture.
    const href = (await kiosk.getByTestId('video-link').getAttribute('href')) ?? '';
    const image = PNG.sync.read(await qr.screenshot());
    expect(jsQR(new Uint8ClampedArray(image.data), image.width, image.height)?.data).toBe(href);

    // The visitor's own phone opens what the code says.
    const own = await phone(browser, info.project.use.baseURL ?? '', language);
    await own.goto(href);
    await expect(own.getByRole('heading', { name: v['video.title'] })).toBeVisible();
    await play(own);
    await expect(player(own)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
    await own.getByTestId('video-continue').click();
    await expect(own.getByRole('heading', { name: v['video.phone.doneTitle'] })).toBeVisible();

    // The kiosk sees it and signs them in.
    await expect(kiosk.getByTestId('video-status')).toHaveText(v['video.first.watched']);
    await visitorScreen(kiosk, `qr-gate-kiosk-watched-${language}-${device}`);
    await kiosk.getByTestId('video-continue').click();
    if (!rules) throw new Error('starter pack changed');
    await expect(kiosk.getByRole('heading', { name: rules.title[language] })).toBeVisible();
    await kiosk.getByLabel(l['agreement.typedOnly']).check();
    await kiosk.getByRole('button', { name: l['agreement.sign'] }).click();
    await expect(
      kiosk.getByRole('heading', { name: l['kiosk.done.title'].replace('{name}', 'Cy') }),
    ).toBeVisible();
  });

  test(`${language}: watched on the invite page, the gate does not ask again`, async ({
    page: owner,
    browser,
  }, info) => {
    const l = CATALOG[language];
    const v = VIDEO[language];
    const i = INVITE[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `video-inv-${language}-${device}`, 'starter');
    await addVideoByRequest(owner);
    const origin = new URL(info.project.use.baseURL ?? '').origin;
    const types = (await (await owner.request.get('/api/staff/invites')).json()) as {
      today: string;
      visitorTypes: { id: string; name: { en: string } }[];
    };
    if (!guest || !starter) throw new Error('starter pack changed');
    const guestId = types.visitorTypes.find((t) => t.name.en === guest.name.en)?.id;
    const email = `video-inv-${language}-${device}-${Date.now()}@example.com`;
    const made = await owner.request.post('/api/staff/invites', {
      headers: { origin },
      data: { name: 'Ana Ruiz', email, visitorTypeId: guestId, visitOn: types.today, language },
    });
    expect(made.status()).toBe(200);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);
    await page.goto(await latestInviteTo(email));
    await page.getByRole('button', { name: l['common.continue'] }).click();
    // Each agreement (the last saves everything), then the video.
    for (const key of guest.agreements) {
      const title = starter.agreements.find((a) => a.key === key)?.title[language] ?? key;
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await page.getByLabel(l['agreement.typedOnly']).check();
      await page.getByRole('button', { name: l['agreement.sign'] }).click();
    }
    await expect(page.getByRole('heading', { name: v['video.title'] })).toBeVisible();
    await expect(page.getByRole('button', { name: v['video.later'] })).toBeVisible();
    await visitorScreen(page, `video-invite-${language}-${device}`);
    await play(page);
    await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
    await page.getByTestId('video-continue').click();
    await expect(page.getByRole('heading', { name: i['invite.done.title'] })).toBeVisible();
    await expect(page.getByText(i['invite.video.watched'])).toBeVisible();
    await visitorScreen(page, `video-invite-done-${language}-${device}`);

    // At the gate: "Welcome back", Sign in, and no video step.
    await page.goto(site.qrPath);
    await expect(
      page.getByRole('heading', { name: i['invite.welcome.title'].replace('{name}', 'Ana') }),
    ).toBeVisible();
    for (const q of guest.questions) await answer(page, q, language);
    await expect(page.getByRole('heading', { name: v['video.title'] })).toHaveCount(0);
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
  });
}

// WebKit can play to one nanosecond short of the end (2.999999999 of 3 s),
// playing, everything loaded, and never fire "ended" (decision 0092): 5 runs in
// 180 on the iPhone project. Here every run does that: the position stops a
// nanosecond short and no "ended" reaches the page. The watch still counts at
// the end, and skipping to it still does not.
test('a full watch counts when the browser never reports "ended"', async ({
  page: owner,
  browser,
}, info) => {
  const device = info.project.name;
  const v = VIDEO.en;
  await useLanguage(owner, 'en');
  const site = await signUpSiteByRequest(owner, `video-noend-${device}`, 'starter');
  await addVideoByRequest(owner);
  const page = await phone(browser, info.project.use.baseURL ?? '', 'en');
  await page.context().addInitScript(() => {
    window.addEventListener(
      'ended',
      (e) => {
        e.stopImmediatePropagation();
      },
      true,
    );
    const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    if (!own?.get || !own.set) throw new Error('no currentTime');
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get(this: HTMLMediaElement) {
        const at = own.get?.call(this) as number;
        return Number.isFinite(this.duration) ? Math.min(at, this.duration - 1e-9) : at;
      },
      set(this: HTMLMediaElement, value: number) {
        own.set?.call(this, value);
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'ended', {
      configurable: true,
      get: () => false,
    });
  });
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Ed',
    email: `video-noend-${device}-${Date.now()}@example.com`,
  });
  await expect(page.getByRole('heading', { name: v['video.title'] })).toBeVisible();
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);

  // Skipping to the end (its last 0.2 s) is sent back and does not count,
  // "ended" or not. Not to the exact duration: the iPhone project's WebKit
  // (GStreamer, on Linux) can finish a seek to exactly the duration at 0:00,
  // so nothing moved and there was no skip to send back (1 run in 2,200; 11
  // in 2,000 with the video already downloaded). A phone that does that has
  // skipped nothing either.
  await player(page).evaluate((e: HTMLVideoElement) => {
    e.currentTime = e.duration - 0.2;
  });
  await expect(page.getByTestId('video-status')).toHaveText(v['video.noSkip']);
  await expect(player(page)).toHaveAttribute('data-watched', 'false');

  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  // As in WebKit: short of the duration, and never "ended".
  expect(
    await player(page).evaluate((e: HTMLVideoElement) => [e.currentTime < e.duration, e.ended]),
  ).toEqual([true, false]);
  await expect(page.getByTestId('video-continue')).toBeEnabled();
});

// Small scrubs forward, paused, with nothing played (decision 0131): each was
// within a second of the furthest point, so none was sent back, and the
// timeupdate after each seek moved the furthest point to where it landed. Four
// scrubs, 0.9 s apart, opened Continue on any phone. Only playing counts now:
// the second scrub is past the furthest point (still 0) and is sent back, and
// nothing counts until the visitor plays it to the end.
test('small scrubs ahead while paused do not count as watching', async ({
  page: owner,
  browser,
}, info) => {
  const v = VIDEO.en;
  const { page, site } = await toVideoSite(owner, browser, info, 'scrub');
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Rio',
    email: `video-scrub-${info.project.name}-${Date.now()}@example.com`,
  });
  await expect(page.getByRole('heading', { name: v['video.title'] })).toBeVisible();
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await expect(player(page)).toHaveJSProperty('paused', true);
  for (const to of [0.9, 1.8, 2.7, 3.0]) {
    await player(page).evaluate((e: HTMLVideoElement, at: number) => {
      e.currentTime = at;
    }, to);
    await expect(player(page)).toHaveJSProperty('seeking', false);
  }
  await expect(page.getByTestId('video-status')).toHaveText(v['video.noSkip']);
  await expect(player(page)).toHaveAttribute('data-watched', 'false');
  await expect(page.getByTestId('video-continue')).toBeDisabled();

  // Played to the end from where it was sent back: Continue opens.
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('video-continue')).toBeEnabled();
});

// WebKit can start playing as it sends a skip back and then never move:
// asked to play, the whole video downloaded, the position at 0 for good
// (decision 0105; on the iPhone project about 1 run in 60 that tap play during
// the skip back). Here the first `stuck` starts do that every time: the
// player reports playing and nothing moves.
async function stickPlays(page: Page, stuck: number) {
  await page.context().addInitScript((count: number) => {
    let left = count;
    const held = new WeakSet<HTMLMediaElement>();
    const proto = HTMLMediaElement.prototype;
    const own = (name: 'play' | 'pause' | 'paused') => {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d) throw new Error(`no ${name}`);
      return d;
    };
    const ownPlay = own('play').value as (this: HTMLMediaElement) => Promise<void>;
    const ownPause = own('pause').value as (this: HTMLMediaElement) => void;
    const ownPaused = own('paused');
    proto.play = function (this: HTMLMediaElement) {
      if (left === 0) return ownPlay.call(this);
      left -= 1;
      held.add(this);
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    };
    proto.pause = function (this: HTMLMediaElement) {
      if (held.delete(this)) this.dispatchEvent(new Event('pause'));
      ownPause.call(this);
    };
    Object.defineProperty(proto, 'paused', {
      configurable: true,
      get(this: HTMLMediaElement) {
        return held.has(this) ? false : (ownPaused.get?.call(this) as boolean);
      },
    });
  }, stuck);
}

/** A site with the video, and a visitor's phone (not at the gate yet). */
async function toVideoSite(owner: Page, browser: Browser, info: TestInfo, who: string) {
  const device = info.project.name;
  await useLanguage(owner, 'en');
  const site = await signUpSiteByRequest(owner, `video-stuck-${who}-${device}`, 'starter');
  await addVideoByRequest(owner);
  const page = await phone(browser, info.project.use.baseURL ?? '', 'en');
  return { page, site };
}

/**
 * At the video step: a skip ahead is sent back, and then the first second is
 * downloaded (WebKit with preload="metadata" fetches the video only once it
 * is sought or played).
 */
async function skipAheadRefused(page: Page) {
  await expect(page.getByRole('heading', { name: VIDEO.en['video.title'] })).toBeVisible();
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await player(page).evaluate((e: HTMLVideoElement) => {
    e.currentTime = 2.8;
  });
  await expect(page.getByTestId('video-status')).toHaveText(VIDEO.en['video.noSkip']);
  await expect
    .poll(() =>
      player(page).evaluate((e: HTMLVideoElement) =>
        e.buffered.length && e.buffered.start(0) <= e.currentTime ? e.buffered.end(0) : 0,
      ),
    )
    .toBeGreaterThanOrEqual(1);
}

test('a player stuck in place after a refused skip is started again, and a full watch counts', async ({
  page: owner,
  browser,
}, info) => {
  const { page, site } = await toVideoSite(owner, browser, info, 'once');
  await stickPlays(page, 1);
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Sol',
    email: `video-stuck-once-${info.project.name}-${Date.now()}@example.com`,
  });
  await skipAheadRefused(page);
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('video-retry-box')).toHaveCount(0);
});

test('a player that stays stuck offers Try again; only a full watch then counts', async ({
  page: owner,
  browser,
}, info) => {
  const { page, site } = await toVideoSite(owner, browser, info, 'always');
  // The first start and every start again (MAX_RESTARTS) stay stuck.
  await stickPlays(page, 1 + MAX_RESTARTS);
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Ray',
    email: `video-stuck-always-${info.project.name}-${Date.now()}@example.com`,
  });
  await skipAheadRefused(page);
  await play(page);
  const box = page.getByTestId('video-retry-box');
  await expect(box).toContainText(VIDEO.en['video.slow'], { timeout: 15_000 });
  await expect(player(page)).toHaveAttribute('data-watched', 'false');
  await expect(page.getByTestId('video-continue')).toBeDisabled();

  await box.getByRole('button', { name: VIDEO.en['video.retry'] }).click();
  await expect(box).toHaveCount(0);
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
});

// Try again used to show a player on the old link at once and swap in a new
// player when the new link came back, paused at the start: a tap on play in
// between was thrown away (tablet-kiosk on main 7d14993 and #202, where the
// API answered after the old link's metadata). Here the new link is slow
// every time: whatever player the visitor can tap is the one that plays.
test('Try again with a slow new link: the player the visitor starts is the one that plays', async ({
  page: owner,
  browser,
}, info) => {
  const { page, site } = await toVideoSite(owner, browser, info, 'slow-link');
  await stickPlays(page, 1 + MAX_RESTARTS);
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Kai',
    email: `video-slow-link-${info.project.name}-${Date.now()}@example.com`,
  });
  await skipAheadRefused(page);
  await play(page);
  const box = page.getByTestId('video-retry-box');
  await expect(box).toContainText(VIDEO.en['video.slow'], { timeout: 15_000 });

  await page.route('**/api/entry/*/safety-video', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.fallback();
  });
  await box.getByRole('button', { name: VIDEO.en['video.retry'] }).click();
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
});

// A request that never answers holds its route until the test lets it go; a
// request the page gave up on meanwhile is already handled.
async function holdRoute(page: Page, url: string, method = 'GET') {
  const held: Route[] = [];
  let seen: () => void = () => undefined;
  const first = new Promise<void>((resolve) => {
    seen = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() !== method) {
      await route.fallback();
      return;
    }
    held.push(route);
    seen();
  });
  return {
    first,
    release: async () => {
      await page.unroute(url);
      for (const route of held)
        await route.fallback().catch((e: unknown) => {
          if (!String(e).includes('already handled')) throw e;
        });
    },
  };
}

// Decision 0119: Try again drops the old link and shows "Loading the video…"
// until the new one comes. A new link that never came left the visitor there
// for good, with no Try again (the slow offer needs a player). The request
// is now given up after 8 seconds with nothing moving (decision 0120), on the
// page's own clock, and the failed state offers Try again.
test('Try again whose new link never answers still offers Try again within 8 s', async ({
  page: owner,
  browser,
}, info) => {
  const v = VIDEO.en;
  const { page, site } = await toVideoSite(owner, browser, info, 'dead-link');
  await page.clock.install();
  const bucket = (url: URL) => url.port === '4900';
  await page.context().route(bucket, (route) => route.abort('internetdisconnected'));
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Lin',
    email: `video-dead-link-${info.project.name}-${Date.now()}@example.com`,
  });
  const box = page.getByTestId('video-retry-box');
  await expect(box).toContainText(v['video.failed']);
  await page.context().unroute(bucket);

  const link = await holdRoute(page, '**/api/entry/*/safety-video');
  await box.getByRole('button', { name: v['video.retry'] }).click();
  await link.first;
  await expect(page.getByText(v['video.loading'])).toBeVisible();
  await expect(box).toHaveCount(0);
  await page.clock.runFor(8_000);
  await expect(box).toContainText(v['video.failed']);
  await expect(box.getByRole('button', { name: v['video.retry'] })).toBeVisible();
  await expect(page.getByTestId('video-continue')).toBeDisabled();

  // The signal is back: Try again loads it, and a full watch counts.
  await link.release();
  await box.getByRole('button', { name: v['video.retry'] }).click();
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
});

// Try again starts the reloads in a row again (decision 0119, Lowry's
// review): a player that fails once after Try again gets a new link, as on
// the first load. Before, the count stayed at what failed the first time, and
// one error after Try again showed "The video did not load" at once.
test('after Try again, a single player error gets a new link instead of failing', async ({
  page: owner,
  browser,
}, info) => {
  const v = VIDEO.en;
  const { page, site } = await toVideoSite(owner, browser, info, 'retry-reload');
  const bucket = (url: URL) => url.port === '4900';
  await page.context().route(bucket, (route) => route.abort('internetdisconnected'));
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Rae',
    email: `video-retry-reload-${info.project.name}-${Date.now()}@example.com`,
  });
  const box = page.getByTestId('video-retry-box');
  await expect(box).toContainText(v['video.failed']);
  await page.context().unroute(bucket);

  // Only the first file request after Try again fails; every later one goes through.
  let failedOnce = false;
  await page.context().route(bucket, async (route) => {
    if (failedOnce) {
      await route.fallback();
      return;
    }
    failedOnce = true;
    await route.abort('internetdisconnected');
  });
  let links = 0;
  page.on('request', (r) => {
    if (/\/api\/entry\/[^/]+\/safety-video$/.test(new URL(r.url()).pathname)) links++;
  });
  await box.getByRole('button', { name: v['video.retry'] }).click();
  await expect.poll(() => links).toBe(2);
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await expect(box).toHaveCount(0);
  expect(failedOnce).toBe(true);
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
});

// Help keeps the id of the last error the API answered with (decision 0085).
// The video's requests left `call` for a request that is given up when it
// stops moving (decision 0119) and no longer kept that id. An owner whose
// preview could not load the video, who then asks for help, gets it again.
test('a refused video link in the staff preview leaves its error code for Help', async ({
  page: owner,
  browser,
}, info) => {
  const m = CATALOG.en;
  const v = VIDEO.en;
  const driverType = starter?.visitorTypes.find((t) => t.key === 'driver');
  if (!driverType) throw new Error('the starter pack has no driver');
  await toVideoSite(owner, browser, info, 'help-code');
  const errorId = 'vidLink42';
  await owner.route('**/api/staff/safety-video/playback', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'internal', message: 'Unavailable', id: errorId } },
    }),
  );
  await owner.goto('/app');
  await owner.getByRole('link', { name: m['preview.link'] }).first().click();
  await expect(owner).toHaveURL(/\/app\/preview\/[0-9a-f-]{36}$/);
  await owner.getByRole('button', { name: driverType.name.en }).click();
  await owner.getByLabel(m['details.firstName']).fill('Ula');
  await owner.getByLabel(m['details.lastName']).fill('Muster');
  await fillContact(owner, 'en');
  await answerAll(owner, driverType.questions, 'en');
  await owner.getByRole('button', { name: m['common.continue'] }).click();
  await expect(owner.getByTestId('video-retry-box')).toContainText(v['video.failed']);

  // Out of the preview (in the app, so the id kept in memory stays), Help names that error.
  await owner.getByRole('link', { name: m['preview.exit'] }).click();
  await expect(owner).not.toHaveURL(/\/app\/preview\//);
  // Help: beside Sign out, or at 820px and under in the menu (decision 0129).
  await (await staffNav(owner)).getByRole('button', { name: m['help.button'] }).click();
  const panel = owner.getByRole('region', { name: m['help.title'] });
  await expect(panel.getByText(m['help.lastError'].replace('{id}', errorId))).toBeVisible();
});

/** A walk-in on their own phone at a site with "at the gate" off, before sign-in. */
async function toVideoFirst(owner: Page, browser: Browser, info: TestInfo, who: string) {
  const { page, site } = await toVideoSite(owner, browser, info, who);
  const origin = new URL(info.project.use.baseURL ?? '').origin;
  const off = await owner.request.put('/api/staff/safety-video/at-gate', {
    headers: { origin },
    data: { atGate: false },
  });
  expect(off.status()).toBe(200);
  await page.clock.install();
  return { page, site };
}

// The gate's code (VideoFirst) had no time limit either: a ticket request
// that never answered left "Loading the video…" with no way on.
test('a ticket request that never answers offers a new code within 8 s', async ({
  page: owner,
  browser,
}, info) => {
  const v = VIDEO.en;
  const { page, site } = await toVideoFirst(owner, browser, info, 'dead-ticket');
  const ticket = await holdRoute(page, '**/api/entry/*/safety-video/tickets', 'POST');
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Tia',
    email: `video-dead-ticket-${info.project.name}-${Date.now()}@example.com`,
  });
  await expect(page.getByRole('heading', { name: v['video.first.title'] })).toBeVisible();
  await ticket.first;
  await expect(page.getByTestId('video-status')).toHaveText(v['video.loading']);
  await page.clock.runFor(8_000);
  await expect(page.getByTestId('video-status')).toHaveText(v['video.failed']);
  const newCode = page.getByRole('button', { name: v['video.first.newCode'] });
  await expect(newCode).toBeVisible();

  await ticket.release();
  await newCode.click();
  await expect(page.getByTestId('video-status')).toHaveText(v['video.first.waiting']);
  await expect(page.getByTestId('video-watch')).toBeVisible();
});

// A status question for the old code could land after "Get a new code" and
// speak for the new one: here it says "watched", and the gate offered
// Continue for a code nobody watched. Questions also piled up while one hung.
test('a stale ticket poll answer does not change the new ticket’s state', async ({
  page: owner,
  browser,
}, info) => {
  const v = VIDEO.en;
  const { page, site } = await toVideoFirst(owner, browser, info, 'stale-poll');
  // The first question about the first code hangs; later ones about it say
  // the code ran out. Questions about any later code reach the server.
  let firstToken: string | null = null;
  const held: Route[] = [];
  let seen: () => void = () => undefined;
  const heldOne = new Promise<void>((resolve) => {
    seen = resolve;
  });
  await page.route('**/api/entry/*/safety-video/tickets/status', async (route) => {
    const { token } = route.request().postDataJSON() as { token: string };
    firstToken ??= token;
    if (token !== firstToken) await route.fallback();
    else if (!held.length) {
      held.push(route);
      seen();
    } else await route.fulfill({ json: { state: 'ended' } });
  });
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Sol',
    email: `video-stale-poll-${info.project.name}-${Date.now()}@example.com`,
  });
  const status = page.getByTestId('video-status');
  await expect(status).toHaveText(v['video.first.waiting']);
  await page.clock.runFor(3_000);
  await heldOne;
  await page.clock.runFor(12_000);
  await expect(status).toHaveText(v['video.first.ended']);
  await page.getByRole('button', { name: v['video.first.newCode'] }).click();
  await expect(status).toHaveText(v['video.first.waiting']);

  // The old question's answer lands now. Then either the gate takes it
  // (Continue shows) or the new code's own question is answered by the
  // server (still waiting); after that, nothing about the new code changed.
  const newCodeAsked = page.waitForResponse(
    (r) =>
      r.url().endsWith('/safety-video/tickets/status') &&
      (r.request().postDataJSON() as { token: string }).token !== firstToken,
  );
  for (const route of held)
    await route.fulfill({ json: { state: 'watched' } }).catch((e: unknown) => {
      if (!String(e).includes('already handled')) throw e;
    });
  const continueButton = page.getByTestId('video-continue');
  await Promise.race([
    page.clock.runFor(3_000).then(() => newCodeAsked),
    continueButton.waitFor().catch(() => undefined),
  ]);
  await expect(status).toHaveText(v['video.first.waiting']);
  await expect(continueButton).toHaveCount(0);
});

// Chromium can leave the seek back after a refused skip unfinished (decision
// 0112; the Android project, "a full watch counts when the browser never
// reports "ended"", 1 failure on main f19c099): asked to play, the whole video
// downloaded, `seeking` for good, `play()` never answered, and after 20 seconds
// "The video is taking a while to load". Here a seek sent while another is
// under way (the player's own send-back) and the next `held - 1` seeks are held
// that way: the element says it is seeking with only its metadata, plays
// nothing, and passes on none of its events, until the next seek after them.
// `window.videoPlayCalls` counts every play() the page makes.
async function holdSeeks(page: Page, held: number) {
  await page.context().addInitScript((count: number) => {
    let left = count;
    const proto = HTMLMediaElement.prototype;
    const own = (name: 'currentTime' | 'seeking' | 'readyState' | 'paused' | 'play' | 'pause') => {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d) throw new Error(`no ${name}`);
      return d;
    };
    const time = own('currentTime');
    const seeking = own('seeking');
    const ready = own('readyState');
    const paused = own('paused');
    const ownPlay = own('play').value as (this: HTMLMediaElement) => Promise<void>;
    const ownPause = own('pause').value as (this: HTMLMediaElement) => void;
    interface Hold {
      play: boolean;
      waiting: { resolve: () => void; reject: (e: unknown) => void }[];
    }
    const holds = new Map<HTMLMediaElement, Hold>();
    const w = window as { videoPlayCalls?: number };
    w.videoPlayCalls = 0;
    const release = (v: HTMLMediaElement) => {
      const h = holds.get(v);
      if (!h) return;
      holds.delete(v);
      if (!h.play) return;
      ownPlay.call(v).then(
        () => {
          for (const p of h.waiting) p.resolve();
        },
        (e: unknown) => {
          for (const p of h.waiting) p.reject(e);
        },
      );
    };
    Object.defineProperty(proto, 'currentTime', {
      configurable: true,
      get(this: HTMLMediaElement) {
        return time.get?.call(this) as number;
      },
      set(this: HTMLMediaElement, value: number) {
        const busy = holds.has(this) || (seeking.get?.call(this) as boolean);
        if (busy && left > 0) {
          left -= 1;
          if (!holds.has(this)) holds.set(this, { play: false, waiting: [] });
          time.set?.call(this, value);
          return;
        }
        time.set?.call(this, value);
        release(this);
      },
    });
    for (const [name, d, value] of [
      ['seeking', seeking, () => true],
      ['readyState', ready, () => HTMLMediaElement.HAVE_METADATA],
      ['paused', paused, (h: Hold) => !h.play],
    ] as const)
      Object.defineProperty(proto, name, {
        configurable: true,
        get(this: HTMLMediaElement) {
          const h = holds.get(this);
          return h ? value(h) : (d.get?.call(this) as unknown);
        },
      });
    proto.play = function (this: HTMLMediaElement) {
      w.videoPlayCalls = (w.videoPlayCalls ?? 0) + 1;
      const h = holds.get(this);
      if (!h) return ownPlay.call(this);
      const first = !h.play;
      h.play = true;
      const answer = new Promise<void>((resolve, reject) => {
        h.waiting.push({ resolve, reject });
      });
      if (first) this.dispatchEvent(new Event('play'));
      return answer;
    };
    proto.pause = function (this: HTMLMediaElement) {
      const h = holds.get(this);
      if (h?.play) {
        h.play = false;
        for (const p of h.waiting.splice(0))
          p.reject(new DOMException('The play() request was interrupted by pause()', 'AbortError'));
        this.dispatchEvent(new Event('pause'));
      }
      ownPause.call(this);
    };
    for (const name of ['seeked', 'timeupdate', 'canplay', 'canplaythrough', 'playing', 'waiting'])
      window.addEventListener(
        name,
        (e) => {
          if (e.target instanceof HTMLMediaElement && holds.has(e.target))
            e.stopImmediatePropagation();
        },
        true,
      );
  }, held);
}

test('a seek back that never finishes after a refused skip is sent again, and a full watch counts', async ({
  page: owner,
  browser,
}, info) => {
  const { page, site } = await toVideoSite(owner, browser, info, 'seek-once');
  await holdSeeks(page, 1);
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Lu',
    email: `video-seek-once-${info.project.name}-${Date.now()}@example.com`,
  });
  await skipAheadRefused(page);
  await expect(player(page)).toHaveJSProperty('seeking', true);
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('video-retry-box')).toHaveCount(0);
  await expect(page.getByTestId('video-continue')).toBeEnabled();
});

test('a seek back that stays unfinished offers Try again; only a full watch then counts', async ({
  page: owner,
  browser,
}, info) => {
  const { page, site } = await toVideoSite(owner, browser, info, 'seek-always');
  // The send-back and every seek sent again (MAX_RESTARTS) stay unfinished.
  await holdSeeks(page, 1 + MAX_RESTARTS);
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Max',
    email: `video-seek-always-${info.project.name}-${Date.now()}@example.com`,
  });
  await skipAheadRefused(page);
  // The visitor taps play; the browser never answers while the seek hangs.
  await player(page).evaluate((v: HTMLVideoElement) => {
    v.muted = true;
    void v.play().catch(() => undefined);
  });
  const box = page.getByTestId('video-retry-box');
  await expect(box).toContainText(VIDEO.en['video.slow'], { timeout: 15_000 });
  await expect(player(page)).toHaveAttribute('data-watched', 'false');
  await expect(page.getByTestId('video-continue')).toBeDisabled();

  await box.getByRole('button', { name: VIDEO.en['video.retry'] }).click();
  await expect(box).toHaveCount(0);
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
});

test('paused at a refused skip, a seek back that never finishes stays paused until the visitor plays', async ({
  page: owner,
  browser,
}, info) => {
  const { page, site } = await toVideoSite(owner, browser, info, 'seek-paused');
  await holdSeeks(page, 1);
  await page.clock.install();
  await driverDetails(page, site.qrPath, 'en', {
    first: 'Pia',
    email: `video-seek-paused-${info.project.name}-${Date.now()}@example.com`,
  });
  await skipAheadRefused(page);
  await expect(player(page)).toHaveJSProperty('seeking', true);
  // Longer than every check and restart there is (STUCK_MS each, then Try
  // again's STALL_MS), on the page's own clock: nothing starts, nothing is offered.
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.clock.runFor(STUCK_MS * (MAX_RESTARTS + 2) + STALL_MS);
  expect(await page.evaluate(() => (window as { videoPlayCalls?: number }).videoPlayCalls)).toBe(0);
  await expect(player(page)).toHaveJSProperty('paused', true);
  await expect(page.getByTestId('video-retry-box')).toHaveCount(0);
  await expect(player(page)).toHaveAttribute('data-watched', 'false');
  await page.clock.resume();

  // The visitor taps play: now it is theirs to have playing, and it plays to the end.
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  await expect(page.getByTestId('video-retry-box')).toHaveCount(0);
});

// A load that hangs (decision 0092, December 15, 2026): no error, no data.
// After 20 seconds waiting on it with no progress, the visitor is offered Try
// again and the front desk; nothing fails or counts, and the player goes on
// loading underneath. The 20 seconds run on the page's own clock (page.clock).

/** Every file from the bucket hangs until the test lets it go. */
async function hangBucket(page: Page) {
  const held: Route[] = [];
  const bucket = (url: URL) => url.port === '4900';
  await page.context().route(bucket, (route) => {
    held.push(route);
  });
  return async () => {
    await page.context().unroute(bucket);
    // A request the browser gave up on meanwhile is already handled; the
    // player asks again, and that one goes straight through.
    for (const route of held)
      await route.continue().catch((e: unknown) => {
        if (!String(e).includes('already handled')) throw e;
      });
  };
}

/**
 * To the video step with the bucket hanging, then the page's clock stands
 * still: returns how long (by that clock) the player has been loading.
 */
async function toStalledVideo(page: Page, siteQrPath: string, language: 'en' | 'es', who: string) {
  await page.addInitScript(() => {
    window.addEventListener(
      'loadstart',
      () => {
        (window as { videoLoadStart?: number }).videoLoadStart = performance.now();
      },
      true,
    );
  });
  await page.clock.install();
  const release = await hangBucket(page);
  await driverDetails(page, siteQrPath, language, {
    first: who,
    email: `${who.toLowerCase()}-${Date.now()}@example.com`,
  });
  await expect(page.getByRole('heading', { name: VIDEO[language]['video.title'] })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as { videoLoadStart?: number }).videoLoadStart))
    .toBeDefined();
  await page.clock.pauseAt(Date.now() + 1_000);
  const waited = await page.evaluate(
    () => performance.now() - ((window as { videoLoadStart?: number }).videoLoadStart ?? 0),
  );
  return { waited, release };
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: a load that hangs offers Try again and the front desk after 20 seconds; nothing counts`, async ({
    page: owner,
    browser,
  }, info) => {
    const v = VIDEO[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `video-slow-${language}-${device}`, 'starter');
    await addVideoByRequest(owner);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);
    const { waited } = await toStalledVideo(page, site.qrPath, language, `Slow${language}`);
    expect(waited).toBeLessThan(STALL_MS);
    await expect(player(page)).toHaveJSProperty('readyState', 0);

    // 20 seconds, give or take a tenth (the page's timers count whole
    // milliseconds; its performance.now() does not).
    await page.clock.runFor(Math.round(STALL_MS - waited) - 100);
    await expect(page.getByText(v['video.slow'])).toHaveCount(0);
    await page.clock.runFor(200);
    await expect(page.getByText(v['video.slow'])).toBeVisible();
    await expect(page.getByRole('button', { name: v['video.retry'] })).toBeVisible();
    await expect(page.getByText(v['video.frontDesk'])).toBeVisible();
    // Only an offer: the player is still there, loading, and nothing counts.
    await expect(player(page)).toHaveCount(1);
    await expect(player(page)).toHaveAttribute('data-watched', 'false');
    await expect(page.getByText(v['video.failed'])).toHaveCount(0);
    await expect(page.getByTestId('video-continue')).toBeDisabled();
    await page.clock.resume();
    await visitorScreen(page, `safety-video-slow-${language}-${device}`);
  });
}

test('a load that hangs, then arrives, plays on; only a full watch opens Continue', async ({
  page: owner,
  browser,
}, info) => {
  const v = VIDEO.en;
  const device = info.project.name;
  await useLanguage(owner, 'en');
  const site = await signUpSiteByRequest(owner, `video-slow-late-${device}`, 'starter');
  await addVideoByRequest(owner);
  const page = await phone(browser, info.project.use.baseURL ?? '', 'en');
  const { waited, release } = await toStalledVideo(page, site.qrPath, 'en', 'Late');
  await page.clock.runFor(Math.round(STALL_MS - waited) + 100);
  await expect(page.getByText(v['video.slow'])).toBeVisible();
  await expect(page.getByTestId('video-continue')).toBeDisabled();
  await page.clock.resume();

  // The file arrives: the same player loads it, the message goes, and a full
  // watch opens Continue.
  await release();
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await expect(page.getByText(v['video.slow'])).toHaveCount(0);
  await expect(player(page)).toHaveAttribute('data-watched', 'false');
  await expect(page.getByTestId('video-continue')).toBeDisabled();
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  await expect(page.getByText(v['video.slow'])).toHaveCount(0);
  await expect(page.getByTestId('video-continue')).toBeEnabled();
});

// Decision 0095: the site's one video applies at every location. A visitor at a
// location added after sign-up gets the same step: skipping ahead is sent
// back, Continue opens only at the end, and the record says it was watched.
test('at a second location, the visitor gets the site’s video, cannot skip it, and a full watch counts', async ({
  page: owner,
  browser,
}, info) => {
  if (!rules) throw new Error('starter pack changed');
  const l = CATALOG.en;
  const v = VIDEO.en;
  await useLanguage(owner, 'en');
  await signUpSiteByRequest(owner, `video-dock-${info.project.name}`, 'starter');
  await addVideoByRequest(owner);
  const origin = new URL(info.project.use.baseURL ?? '').origin;
  const added = await owner.request.post('/api/locations', {
    headers: { origin },
    data: { key: crypto.randomUUID(), name: 'Dock B', timezone: 'America/Chicago' },
  });
  expect(added.status(), await added.text()).toBe(200);
  const points = (await (await owner.request.get('/api/staff/entry-points')).json()) as {
    kind: string;
    locationName: string;
    url: string | null;
  }[];
  const dock = points.find((p) => p.kind === 'qr' && p.locationName === 'Dock B')?.url;
  if (!dock) throw new Error('no QR code at the new location');

  const page = await phone(browser, info.project.use.baseURL ?? '', 'en');
  await driverDetails(page, new URL(dock).pathname, 'en', {
    first: 'Bea',
    email: `video-dock-${info.project.name}-${Date.now()}@example.com`,
  });
  await expect(page.getByRole('heading', { name: v['video.title'] })).toBeVisible();
  await expect(page.getByTestId('video-continue')).toBeDisabled();
  await expect
    .poll(() => player(page).evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await player(page).evaluate((e: HTMLVideoElement) => {
    e.currentTime = 2.8;
  });
  await expect(page.getByTestId('video-status')).toHaveText(v['video.noSkip']);
  await expect(page.getByTestId('video-continue')).toBeDisabled();
  await play(page);
  await expect(player(page)).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  await page.getByTestId('video-continue').click();
  await expect(page.getByRole('heading', { name: rules.title.en })).toBeVisible();
  await page.getByLabel(l['agreement.typedOnly']).check();
  await page.getByRole('button', { name: l['agreement.sign'] }).click();
  await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();

  await owner.goto('/app/visits');
  await owner.getByRole('link', { name: /Bea/ }).first().click();
  await expect(owner.getByTestId('visit-video')).toContainText(l['visit.video.gate']);
});
