// When the visitor check-in page cannot load or send within 8 seconds
// (decision 0072): the site's own sentence and phone number, with Try again
// as the second button, in English and Spanish, on every device.
//
// The 8 seconds run on the page's own clock (page.clock), so no test waits for
// them; the network is held or cut with page.route.
import { mkdirSync } from 'node:fs';
import type { BrowserContextOptions, Page, Route, TestInfo } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite, type Site } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const SENTENCE = {
  en: 'Sign the clipboard at gate 2. We will add you.',
  es: 'Firme la hoja en la puerta 2. Lo agregaremos.',
};
const PHONE = '(555) 010-0199';
const driver = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find((t) => t.key === 'driver');

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({
    path: new URL(`fallback-${name}-${test.info().project.name}.png`, SHOTS).pathname,
    fullPage: true,
  });
};

/** A visitor's own phone: this project's device, in their language. */
function phoneOf(info: TestInfo, locale: string): BrowserContextOptions {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
  return {
    locale,
    ...(viewport ? { viewport } : {}),
    ...(userAgent ? { userAgent } : {}),
    ...(deviceScaleFactor ? { deviceScaleFactor } : {}),
    ...(isMobile ? { isMobile } : {}),
    ...(hasTouch ? { hasTouch } : {}),
  };
}

/** The entry config's own address: GET /api/entry/<token>, nothing below it. */
const isConfig = (url: URL) => /^\/api\/entry\/[^/]+$/.test(url.pathname);

/**
 * WCAG 2.4.11 Focus Not Obscured: Tab through the whole screen; every element
 * that takes focus is on screen and is what the page shows at its centre, not
 * a banner or anything else drawn over it.
 *
 * Each element is measured as the next drawn frame shows it, two animation
 * frames after the Tab: WebKit scrolls a newly focused element into view on
 * its next rendering update, not during the key press as Chromium does, so a
 * measure taken at once can find it below the screen in a state never drawn.
 */
async function focusIsNeverHidden(page: Page) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(async () => {
      for (let f = 0; f < 2; f++) await new Promise((resolve) => requestAnimationFrame(resolve));
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const box = el.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const top = document.elementFromPoint(x, y);
      return {
        key: `${el.tagName}:${el.textContent.trim().slice(0, 40)}:${String(box.top + window.scrollY)}`,
        onScreen: y >= 0 && y <= window.innerHeight && x >= 0 && x <= window.innerWidth,
        shown: top !== null && (top === el || el.contains(top) || top.contains(el)),
        where: `top ${String(Math.round(box.top))}, scrollY ${String(Math.round(window.scrollY))}, innerHeight ${String(window.innerHeight)}`,
      };
    });
    if (!focused || seen.includes(focused.key)) break;
    seen.push(focused.key);
    expect(
      { onScreen: focused.onScreen, shown: focused.shown },
      `focus on ${focused.key} (${focused.where})`,
    ).toEqual({ onScreen: true, shown: true });
  }
  expect(seen.length).toBeGreaterThan(0);
}

/** Every visitor button and the Call link: at least 44 by 44 points. */
async function targetsAtLeast44(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('#root button, [data-testid=fallback-call]')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        const b = el.getBoundingClientRect();
        return { label: el.textContent.trim(), width: b.width, height: b.height };
      })
      .filter((b) => b.width < 43.5 || b.height < 43.5),
  );
  expect(small).toEqual([]);
}

async function screenChecks(page: Page) {
  await screenIsSound(page);
  await targetsAtLeast44(page);
  await focusIsNeverHidden(page);
}

/** The owner writes the sentence in both languages and the number, in Setup → Site look. */
async function ownerSetsFallback(page: Page, label: string): Promise<Site> {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, label);
  await page.getByRole('link', { name: m['nav.setup'], exact: true }).click();
  const group = page.getByRole('group', { name: m['branding.fallback.sentence'] });
  await group.getByLabel(m['setup.english']).fill(SENTENCE.en);
  await group.getByLabel(m['setup.spanish']).fill(SENTENCE.es);
  const phone = page.getByLabel(m['branding.fallback.phone']);
  await phone.fill('call us');
  await expect(page.getByText(m['branding.fallback.phoneInvalid'])).toBeVisible();
  const save = page.getByRole('button', { name: m['branding.fallback.save'] });
  await expect(save).toBeDisabled();
  await phone.fill(PHONE);
  await save.click();
  await expect(save.locator('xpath=../..').getByRole('status')).toHaveText(m['setup.saved']);
  await expect(page.getByRole('link', { name: m['branding.fallback.print'] })).toBeVisible();
  return site;
}

for (const language of ['en', 'es'] as const) {
  const t = CATALOG[language];

  test(`${language}: a check-in page that cannot load says the site's sentence and number`, async ({
    page,
    browser,
  }, info) => {
    const site = await ownerSetsFallback(page, `fallback-load-${language}-${info.project.name}`);
    // Setup, Site look, in the owner's language: checked, and its section photographed.
    if (language === 'es')
      await page.getByRole('button', { name: CATALOG.en['language.switchTo'] }).click();
    const section = page.getByRole('region', { name: t['branding.fallback.title'] });
    await section.scrollIntoViewIfNeeded();
    await expect(section.getByLabel(t['branding.fallback.phone'])).toHaveValue(PHONE);
    await screenIsSound(page);
    await section.screenshot({
      path: new URL(`fallback-setup-${language}-${info.project.name}.png`, SHOTS).pathname,
    });

    // A visitor's phone that loaded this link before, then lost the network.
    const context = await browser.newContext(phoneOf(info, language));
    const visitor = await context.newPage();
    await useLanguage(visitor, language);
    await visitor.clock.install();
    // For a failure's message: the page's own time whenever an 8-second timer is set.
    await visitor.addInitScript(() => {
      const w = window as unknown as { fallbackTimers: number[] };
      w.fallbackTimers = [];
      const set = window.setTimeout.bind(window);
      window.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) => {
        if (ms === 8_000) w.fallbackTimers.push(Date.now());
        return set(handler, ms, ...rest);
      }) as typeof window.setTimeout;
    });
    await visitor.goto(site.qrPath);
    await expect(visitor.getByRole('heading', { name: t['entry.chooseType'] })).toBeVisible();
    // The config does not answer: held until the test lets it go.
    const held: Route[] = [];
    await visitor.route(
      (url) => isConfig(url),
      (route) => {
        held.push(route);
      },
    );
    // The page's clock stands still from here, so 8 seconds are exactly 8.
    const pausedAt = Date.now() + 1_000;
    await visitor.clock.pauseAt(pausedAt);
    await visitor.reload();
    await expect(visitor.getByRole('heading', { name: t['common.loading'] })).toBeVisible();
    const pageTime = () =>
      visitor.evaluate(() => ({
        now: Date.now(),
        timers: (window as unknown as { fallbackTimers: number[] }).fallbackTimers,
      }));
    const atLoading = await pageTime();
    await visitor.clock.runFor(7_900);
    await expect(visitor.getByText(SENTENCE[language])).toHaveCount(0);
    await visitor.clock.runFor(100);
    await expect(
      visitor.getByRole('heading', { name: t['entry.loadFailed'] }),
      `the page's clock: paused at ${String(pausedAt)}; when Loading showed ${JSON.stringify(atLoading)}; now ${JSON.stringify(await pageTime())}`,
    ).toBeVisible();
    await visitor.clock.resume();
    await expect(visitor.getByText(SENTENCE[language])).toBeVisible();
    const call = visitor.getByRole('link', { name: t['fallback.call'].replace('{phone}', PHONE) });
    await expect(call).toHaveAttribute('href', 'tel:5550100199');
    // Try again is the second button, under Call.
    const retry = visitor.getByRole('button', { name: t['common.retry'] });
    expect((await retry.boundingBox())?.y).toBeGreaterThan((await call.boundingBox())?.y ?? 0);
    await screenChecks(visitor);
    await shot(visitor, `load-${language}`);

    // The answer arrives after all: the form replaces this screen by itself.
    for (const route of held) await route.continue();
    await expect(visitor.getByRole('heading', { name: t['entry.chooseType'] })).toBeVisible();
    await context.close();

    // A phone that never loaded this link has nothing kept: the default
    // sentence, no Call button, and a failed answer shows it at once.
    const fresh = await browser.newContext(phoneOf(info, language));
    const first = await fresh.newPage();
    await useLanguage(first, language);
    await first.route(
      (url) => isConfig(url),
      (route) => route.abort('internetdisconnected'),
    );
    await first.goto(site.qrPath);
    await expect(first.getByText(t['fallback.default'])).toBeVisible();
    await expect(first.getByRole('link', { name: /tel:|555/ })).toHaveCount(0);
    await expect(first.getByRole('button', { name: t['common.retry'] })).toBeVisible();
    await screenChecks(first);
    await shot(first, `load-default-${language}`);
    // The network is back: Try again loads the form.
    await first.unrouteAll();
    await first.getByRole('button', { name: t['common.retry'] }).click();
    await expect(first.getByRole('heading', { name: t['entry.chooseType'] })).toBeVisible();
    await fresh.close();
  });

  test(`${language}: a sign-in that is slow, then fails, says the site's sentence and number`, async ({
    page,
    browser,
  }, info) => {
    if (!driver) throw new Error('starter pack has no driver');
    const site = await ownerSetsFallback(page, `fallback-send-${language}-${info.project.name}`);
    const context = await browser.newContext(phoneOf(info, language));
    const visitor = await context.newPage();
    await useLanguage(visitor, language);
    await visitor.clock.install();
    await visitor.goto(site.qrPath);
    await visitor.getByRole('button', { name: driver.name[language] }).click();
    await visitor.getByLabel(t['details.firstName']).fill('Ana');
    await visitor.getByLabel(t['details.lastName']).fill('Ruiz');
    await fillContact(visitor, language);
    await answerAll(visitor, driver.questions, language);
    await visitor.getByRole('button', { name: t['common.continue'] }).click();

    // The sign-in is held: it neither answers nor fails.
    let held: Route | null = null;
    await visitor.route('**/api/entry/*/visits', (route) => {
      held = route;
    });
    for (let i = 0; i < driver.agreements.length; i++) {
      await visitor.getByLabel(t['agreement.typedOnly']).check();
      const last = i === driver.agreements.length - 1;
      // The page's clock stands still from the last Sign, so 8 seconds are
      // exactly 8 (force: a still clock has no animation frames to wait for).
      if (last) await visitor.clock.pauseAt(Date.now() + 1_000);
      await visitor.getByRole('button', { name: t['agreement.sign'] }).click({ force: last });
    }
    const sending = visitor.getByRole('button', { name: t['signIn.submitting'] });
    await expect(sending).toBeDisabled();
    await expect.poll(() => held !== null).toBe(true);
    const notice = visitor.getByTestId('send-fallback');
    await visitor.clock.runFor(7_900);
    await expect(notice).toHaveCount(0);
    await visitor.clock.runFor(100);
    await expect(notice.getByText(t['fallback.slowSend'])).toBeVisible();
    await visitor.clock.resume();
    await expect(notice.getByText(SENTENCE[language])).toBeVisible();
    await expect(
      notice.getByRole('link', { name: t['fallback.call'].replace('{phone}', PHONE) }),
    ).toBeVisible();
    // Still on its way: never sent twice.
    await expect(sending).toBeDisabled();
    await screenChecks(visitor);
    await shot(visitor, `send-slow-${language}`);

    // No answer at all: the button sends again, under the sentence and Call.
    await (held as Route | null)?.abort('internetdisconnected');
    await expect(notice.getByText(t['signIn.failed'])).toBeVisible();
    await expect(notice.getByText(SENTENCE[language])).toBeVisible();
    const sign = visitor.getByRole('button', { name: t['agreement.sign'] });
    await expect(sign).toBeEnabled();
    await screenChecks(visitor);
    await shot(visitor, `send-failed-${language}`);

    await visitor.unrouteAll({ behavior: 'ignoreErrors' });
    await sign.click();
    await expect(visitor.getByRole('heading', { name: t['pass.title'] })).toBeVisible();
    await context.close();
  });
}
