// A visitor's pass link after its visit ends (decision 0130): it shows the
// visit until 24 hours after sign-out, then the site answers 410, exactly as
// for a pass that never existed, and the page says the pass has expired with
// nothing of the visit on it, not even the copy kept on the phone for no
// signal. The API suite (apps/api/test/api/pass-link-end.test.ts) moves the
// server's clock; a browser test cannot, so here the pass's own request is
// sent to the real API with a token it has never issued, whose answer that
// suite proves is the same as an ended pass's.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, toFullForm, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import { driver, phone } from './reuse.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

// Made-up details, each distinct enough to search the page for.
const FIRST = 'Quillon';
const LAST = 'Varga';
const COMPANY = 'Zephyr Rigging';
// The site's one host: its owner, as a full sign-up sets it up.
const HOST = 'Sam Lee';
const DETAILS = [FIRST, LAST, COMPANY, HOST, 'Plant 1'];
/** A pass token the site never issued: 24 random bytes, as the server makes one. */
const NEVER_ISSUED = 'QXJlYWxseWZha2VwYXNzdG9rZW5mb3J0ZXN0';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

const keptCopies = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('entrisa:phone:pass:')));

async function expectNoDetails(page: Page) {
  const text = await page.locator('body').innerText();
  for (const detail of DETAILS) expect(text).not.toContain(detail);
  await expect(page.getByTestId('pass-card')).toHaveCount(0);
}

test.skip(({ isMobile }) => !isMobile, 'a visitor’s own phone, not the tablet');

for (const language of ['en', 'es'] as const) {
  test(`${language}: the pass shows until its link ends, then says it has expired and shows nothing of the visit`, async ({
    page: owner,
    browser,
  }, info) => {
    if (!driver) throw new Error('starter pack changed');
    const l = CATALOG[language];
    const site = await signUpSiteByRequest(owner, `pass-end-${language}-${info.project.name}`);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);

    await page.goto(site.qrPath);
    const type = page.getByRole('button', { name: driver.name[language] });
    await toFullForm(page, language, type);
    await type.click();
    await page.getByLabel(l['details.firstName']).fill(FIRST);
    await page.getByLabel(l['details.lastName']).fill(LAST);
    await fillContact(page, language);
    await answerAll(page, driver.questions, language);
    await page.getByLabel(l['details.host']).selectOption({ label: HOST });
    await page.getByLabel(l['details.company']).fill(COMPANY);
    await page.getByRole('button', { name: l['common.continue'] }).click();
    for (let i = 0; i < driver.agreements.length; i++) {
      await page.getByLabel(l['agreement.typedOnly']).check();
      await page.getByRole('button', { name: l['agreement.sign'] }).click();
    }
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    const passUrl = new URL(page.url()).pathname;

    // Not signed out: opened again, it shows the visit, and the phone keeps a copy.
    await page.reload();
    const card = page.getByTestId('pass-card');
    await expect(card).toContainText(`${FIRST} ${LAST}`);
    await expect(card).toContainText(COMPANY);
    await expect(card).toContainText(HOST);
    expect(await keptCopies(page)).toHaveLength(1);

    // The site's answer for an ended pass (signed out by staff or at the end of
    // the day, more than 24 hours ago): the page says it has expired, and the
    // copy kept for no signal never shows against it, and goes.
    const passApi = `**/api/entry/*/passes/${passUrl.split('/').pop() ?? ''}`;
    await page.route(passApi, (route) =>
      route.continue({
        url: route
          .request()
          .url()
          .replace(/passes\/[^/?]+/, `passes/${NEVER_ISSUED}`),
      }),
    );
    const answered = page.waitForResponse((r) => r.url().includes(`passes/${NEVER_ISSUED}`));
    await page.reload();
    const ended = await answered;
    expect(ended.status()).toBe(410);
    const body = await ended.text();
    for (const detail of DETAILS) expect(body).not.toContain(detail);
    await expect(page.getByRole('heading', { name: l['pass.ended'] })).toBeVisible();
    await expect(page.getByText(l['pass.endedBody'])).toBeVisible();
    await expectNoDetails(page);
    expect(await keptCopies(page)).toEqual([]);
    await screenIsSound(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await expectNoHorizontalScroll(page);
    await expectAccessible(page);
    await page.unroute(passApi);

    // Still open at the site: the pass shows again. Signed out, and opened again
    // within the day, it still shows the visit, as signed out.
    await page.reload();
    await expect(card).toContainText(`${FIRST} ${LAST}`);
    await page.getByRole('button', { name: l['pass.signOut'] }).click();
    await page.getByRole('button', { name: l['pass.confirmSignOut'] }).click();
    await expect(page.getByRole('heading', { name: l['pass.signedOut'] })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: l['pass.signedOut'] })).toBeVisible();
    await expect(card).toContainText(`${FIRST} ${LAST}`);
    await expect(card).toContainText(COMPANY);
    await expect(card).toContainText(HOST);

    // The screenshot for people: a 390px phone at twice the pixels, a pass the site never issued.
    if (info.project.name === 'phone-android') {
      const context = await browser.newContext({
        baseURL: info.project.use.baseURL ?? '',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      });
      const shotPage = await context.newPage();
      await useLanguage(shotPage, language);
      await shotPage.goto(passUrl.replace(/pass\/[^/]+$/, `pass/${NEVER_ISSUED}`));
      await expect(shotPage.getByRole('heading', { name: l['pass.ended'] })).toBeVisible();
      await expectNoDetails(shotPage);
      mkdirSync(SHOTS, { recursive: true });
      await shotPage.screenshot({
        path: new URL(`pass-expired-${language}-390.png`, SHOTS).pathname,
      });
    }
  });
}
