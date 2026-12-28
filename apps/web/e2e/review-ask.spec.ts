// The owner's G2 review banner (decision 0064). The suite's server has the
// banner switched on (playwright.config.ts, the only place it is): a new owner
// never sees it, against the real server. For the banner itself the server's
// "show" is set in flight, as a qualifying site gets it (21 days live, 25
// check-ins, a paid plan); the answers still go to the real server.
import type { Page, Request } from '@playwright/test';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import { expect, test } from './test.ts';

const URL = 'https://g2.example/products/entrisa/reviews';

/** The server's answer for a qualifying site, set in flight; answers pass through. */
const qualifies = (page: Page) =>
  page.route('**/api/review-ask', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { show: true, url: URL } })
      : route.continue(),
  );

const banner = (page: Page) => page.getByRole('status').filter({ hasText: 'G2' });
/**
 * The owner's answer, once the server has answered it. The banner hides at
 * once, so the screen never shows when that is; loading another page before
 * then would leave the answer behind (its request never read).
 */
const answerSent = (page: Page) =>
  page
    .waitForResponse((r) => r.url().endsWith('/api/review-ask') && r.request().method() === 'POST')
    .then((r): Request => r.request());

test('a new owner never sees it, from the real server', async ({ page }) => {
  await useLanguage(page, 'en');
  const asked = page.waitForResponse(
    (r) => r.url().endsWith('/api/review-ask') && r.request().method() === 'GET',
  );
  await signUpSite(page, 'review-new');
  expect(await (await asked).json()).toEqual({ show: false });
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: CATALOG.en['onSite.title'] })).toBeVisible();
  await expect(page.getByText(CATALOG.en['reviewAsk.text'])).toHaveCount(0);
});

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  test(`${language}: one polite banner, 44px targets, a focus ring, "Not now" by keyboard`, async ({
    page,
  }) => {
    // Signed up in English (the helper reads English labels), then switched.
    await useLanguage(page, 'en');
    await signUpSite(page, `review-${language}`);
    await useLanguage(page, language);
    await qualifies(page);
    await page.goto('/app');
    await expect(banner(page)).toContainText(m['reviewAsk.text']);
    await expect(banner(page)).toHaveAttribute('aria-live', 'polite');
    await expect(page.getByText(m['reviewAsk.text'])).toHaveCount(1);
    const leave = page.getByRole('link', { name: m['reviewAsk.leave'] });
    const notNow = page.getByRole('button', { name: m['reviewAsk.notNow'] });
    // Says it opens a new tab, to a screen reader as well as by behaviour.
    await expect(leave).toHaveAccessibleName(`${m['reviewAsk.leave']} ${m['reviewAsk.newTab']}`);
    await expect(leave).toHaveAttribute('href', URL);
    await expect(leave).toHaveAttribute('target', '_blank');
    await expect(leave).toHaveAttribute('rel', /noopener/);
    for (const target of [leave, notNow]) {
      const box = await target.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await screenIsSound(page);

    // By keyboard: focus shows a ring, and Escape inside the banner is "Not now".
    await notNow.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(leave).toBeFocused();
    const ring = await leave.evaluate((el) => getComputedStyle(el).outlineWidth);
    expect(parseFloat(ring)).toBeGreaterThanOrEqual(2);
    const sent = answerSent(page);
    await page.keyboard.press('Escape');
    expect((await sent).postDataJSON()).toEqual({ action: 'dismissed' });
    await expect(page.getByText(m['reviewAsk.text'])).toHaveCount(0);
    // Focus lands on the screen's title, not lost at the top of the page.
    await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeFocused();

    // "Not now" by Enter, after a reload.
    await page.goto('/app');
    await page.getByRole('button', { name: m['reviewAsk.notNow'] }).focus();
    const again = answerSent(page);
    await page.keyboard.press('Enter');
    expect((await again).postDataJSON()).toEqual({ action: 'dismissed' });
    await expect(page.getByText(m['reviewAsk.text'])).toHaveCount(0);
  });
}

test('"Leave a review" opens the listing in a new tab and hides the banner', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'review-click');
  await qualifies(page);
  await page
    .context()
    .route(`${URL}*`, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>G2 stand-in</title>' }),
    );
  await page.goto('/app');
  const sent = answerSent(page);
  const [tab] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: CATALOG.en['reviewAsk.leave'] }).click(),
  ]);
  await tab.waitForLoadState();
  expect(tab.url()).toBe(URL);
  const request = await sent;
  expect(request.postDataJSON()).toEqual({ action: 'clicked' });
  // The real server records nothing for a site that does not qualify.
  expect(await (await request.response())?.json()).toEqual({ recorded: false });
  await expect(page.getByText(CATALOG.en['reviewAsk.text'])).toHaveCount(0);
});
