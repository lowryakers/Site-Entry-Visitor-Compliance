// What a visitor's phone downloads first, and what it fetches when needed:
// - Spanish is fetched only for a Spanish visitor, before the first screen, so
//   there is no English first; switching mid-flow fetches it, answers kept.
// - The document step and the pass are fetched when a sign-in starts. A step
//   that cannot be fetched says so with Try again, and nothing typed is lost.
import { mkdirSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const en = CATALOG.en;
const es = CATALOG.es;
const starter = PACKS.find((p) => p.id === 'starter');
const contractor = starter?.visitorTypes.find((t) => t.key === 'contractor');
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname });
};
const isChunk = (part: string) => (url: string) =>
  new RegExp(`/assets/${part}-[^/]+\\.js$`).test(new URL(url).pathname);

/**
 * Records every text the page's root ever shows, from before the app starts,
 * so a word in the wrong language for even one frame is caught.
 */
async function recordTexts(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { seenTexts: string[] }).seenTexts = seen;
    new MutationObserver(() => {
      const root = document.getElementById('root');
      if (root?.innerText) seen.push(root.innerText);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
}
const seenTexts = (page: Page) =>
  page.evaluate(() => (window as unknown as { seenTexts: string[] }).seenTexts.join('\n'));

test.describe('a Spanish phone (no language chosen before)', () => {
  test.use({ locale: 'es-MX' });

  test('the first screen is in Spanish, with no English before it', async ({ page }, info) => {
    if (!contractor) throw new Error('starter pack has no contractor');
    // The owner signs up in English, in a context of their own.
    const owner = await page.context().browser()?.newContext({ locale: 'en-US' });
    const ownerPage = await owner?.newPage();
    if (!ownerPage) throw new Error('no owner page');
    await useLanguage(ownerPage, 'en');
    const site = await signUpSite(ownerPage, `es-first-${info.project.name}`);

    const spanish: string[] = [];
    page.on('request', (r) => {
      if (isChunk('es')(r.url())) spanish.push(r.url());
    });
    await recordTexts(page);
    await page.goto(site.qrPath);
    await expect(page.getByRole('heading', { name: es['entry.chooseType'] })).toBeVisible();
    await expect(page.getByRole('button', { name: contractor.name.es })).toBeVisible();
    expect(spanish).toHaveLength(1);
    const texts = await seenTexts(page);
    for (const english of [en['entry.chooseType'], en['common.loading'], contractor.name.en])
      expect(texts, `"${english}" was shown`).not.toContain(english);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('es');
    await screenIsSound(page);
    await shot(page, `${info.project.name}-spanish-first-load`);
    await owner?.close();
  });
});

test('an English visitor never downloads Spanish; switching mid-flow fetches it and keeps what was typed', async ({
  page,
}, info) => {
  if (!contractor) throw new Error('starter pack has no contractor');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `switch-${info.project.name}`);
  const spanish: string[] = [];
  page.on('request', (r) => {
    if (isChunk('es')(r.url())) spanish.push(r.url());
  });
  await page.goto(site.qrPath);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(en['details.firstName']).fill('Rita');
  await page.getByLabel(en['details.lastName']).fill('Ochoa');
  expect(spanish).toEqual([]);
  await page.getByRole('button', { name: 'Español' }).click();
  await expect(page.getByLabel(es['details.firstName'])).toHaveValue('Rita');
  await expect(page.getByLabel(es['details.lastName'])).toHaveValue('Ochoa');
  expect(spanish).toHaveLength(1);
});

test('?lang=es in the link starts in Spanish on an English phone', async ({ page }, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `lang-link-${info.project.name}`);
  // The saved choice is English; the link that names Spanish wins.
  await page.goto(`${site.qrPath}?lang=es`);
  await expect(page.getByRole('heading', { name: es['entry.chooseType'] })).toBeVisible();
});

/**
 * A slow network for this page: Slow 3G through the DevTools protocol in
 * Chromium; in WebKit, which has no such switch, every request is held a
 * moment before it goes, as a slow link would.
 */
async function slowNetwork(page: Page, context: BrowserContext, browserName: string) {
  if (browserName === 'chromium') {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 400,
      downloadThroughput: (500 * 1024) / 8,
      uploadThroughput: (500 * 1024) / 8,
    });
    return 'Slow 3G (CDP: 400 ms, 500 kbit/s)';
  }
  await page.route('**/*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.fallback();
  });
  return 'every request held 400 ms (page.route)';
}

test('a step that cannot be fetched says so, Try again brings it, and nothing typed is lost', async ({
  page,
  context,
  browserName,
}, info) => {
  test.skip(!info.project.name.startsWith('phone'), 'a visitor’s own phone');
  if (!contractor) throw new Error('starter pack has no contractor');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `chunk-fail-${info.project.name}`);

  const network = await slowNetwork(page, context, browserName);
  test.info().annotations.push({ type: 'network', description: network });
  // The document step's file fails (no signal) until the signal comes back.
  let signal = false;
  let failed = 0;
  await page.route(
    (url) => isChunk('DocumentStep')(url.href),
    async (route) => {
      console.log(
        `DIAG chunk ${signal ? 'continue' : 'abort'} ${String(Date.now())} ${route.request().url()}`,
      );
      if (signal) await route.fallback();
      else {
        failed += 1;
        await route.abort('internetdisconnected');
      }
    },
  );

  // DIAG (temporary): what the page does around the retry, in the CI log.
  page.on('console', (m) => {
    console.log(`DIAG console ${m.type()} ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    console.log(`DIAG pageerror ${e.message}`);
  });
  page.on('requestfailed', (r) => {
    console.log(`DIAG requestfailed ${r.url()} ${r.failure()?.errorText ?? ''}`);
  });
  page.on('request', (r) => {
    if (r.url().includes('/assets/')) console.log(`DIAG request ${String(Date.now())} ${r.url()}`);
  });
  await page.goto(site.qrPath);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(en['details.firstName']).fill('Rita');
  await page.getByLabel(en['details.lastName']).fill('Ochoa');
  await fillContact(page, 'en', { email: 'rita@example.com' });
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: en['common.continue'] }).click();

  // Not a blank screen: it says the step did not load, with Try again and Back.
  await expect(page.getByText(en['onDemand.failed'])).toBeVisible();
  expect(failed).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: en['common.retry'] })).toBeVisible();
  await screenIsSound(page);
  await shot(page, `${info.project.name}-step-did-not-load`);

  // The signal is back: Try again brings the step.
  signal = true;
  console.log(`DIAG retry click ${String(Date.now())}`);
  await page.getByRole('button', { name: en['common.retry'] }).click();
  await page
    .getByRole('heading', { name: en['document.insurance.title'] })
    .waitFor({ timeout: 4000 })
    .catch(async () => {
      console.log(`DIAG after retry: ${await page.locator('#root').innerText()}`);
    });
  await expect(page.getByRole('heading', { name: en['document.insurance.title'] })).toBeVisible();

  // Back on the details: everything typed is still there.
  await page.getByRole('button', { name: en['common.back'] }).click();
  await expect(page.getByLabel(en['details.firstName'])).toHaveValue('Rita');
  await expect(page.getByLabel(en['details.lastName'])).toHaveValue('Ochoa');
  await expect(page.getByLabel(en['details.email'])).toHaveValue('rita@example.com');
  // And on again: the step is there, now without waiting.
  await page.getByRole('button', { name: en['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: en['document.insurance.title'] })).toBeVisible();
});
