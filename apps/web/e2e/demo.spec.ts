// The live "try a check-in" demo (decision 0049): the home page's band, and a
// real check-in at the made-up Sample Foods Plant, in demo mode. Every page here
// runs under the production Content Security Policy (the test fixture).
import type { Page } from '@playwright/test';
import { localize } from '@app/shared/locale';
import { TRY_TEXT } from '../../api/src/site/try.ts';
import { expect, test } from './test.ts';
import { answerAll, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const food = PACKS.find((p) => p.id === 'food_plant');
const visitor = food?.visitorTypes.find((t) => t.key === 'visitor');
const contractor = food?.visitorTypes.find((t) => t.key === 'contractor');

/** Signs each agreement with the typed name (the prefilled demo name). */
async function signAll(page: Page, count: number, m: (typeof CATALOG)[keyof typeof CATALOG]) {
  for (let signed = 0; signed < count; signed++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
}

test('phone shows the button, desktop shows the QR', async ({ page, browser }, info) => {
  test.skip(!info.project.name.startsWith('phone'), 'one phone and one desktop context');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const band = page.getByRole('region', { name: 'Try a check-in yourself' });
  await expect(band).toBeVisible();
  await expect(band.getByRole('link', { name: 'Try a check-in now' })).toBeVisible();
  await expect(band.locator('.try-qr')).toBeHidden();
  // On a phone the line neither says "on your phone" nor asks for a scan.
  await expect(band.getByText(TRY_TEXT.linePhone.en)).toBeVisible();
  await expect(band.getByText(TRY_TEXT.lineDesk.en)).toBeHidden();
  expect(await band.locator('.try-copy p').innerText()).not.toMatch(/phone|scan|QR/i);
  await expectAccessible(page);

  // A desktop with a mouse: the QR, and the same link as a text link.
  const desk = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    baseURL: new URL(page.url()).origin,
  });
  const violations: string[] = [];
  const d = await desk.newPage();
  d.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy/i.test(m.text()))
      violations.push(m.text());
  });
  await d.goto('/');
  const deskBand = d.getByRole('region', { name: 'Try a check-in yourself' });
  await expect(deskBand.locator('.try-qr svg')).toBeVisible();
  await expect(deskBand.getByText('Scan with your phone’s camera')).toBeVisible();
  await expect(deskBand.getByText(TRY_TEXT.lineDesk.en)).toBeVisible();
  await expect(deskBand.getByText(TRY_TEXT.linePhone.en)).toBeHidden();
  const link = deskBand.getByRole('link', { name: 'or try it right here' });
  // For review (decision 0115): the band as a desktop with a mouse sees it.
  await deskBand.scrollIntoViewIfNeeded();
  await d.screenshot({
    path: new URL('../.e2e/screenshots/home-desktop-try-mouse.png', import.meta.url).pathname,
  });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '/try');
  await expectAccessible(d);
  // A text link here, not a button: no pill behind it.
  expect(await link.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    'rgba(0, 0, 0, 0)',
  );
  // The link resolves to the demo's check-in.
  const res = await d.request.get('/try', { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers().location).toMatch(/\/e\/demo_sample_foods_entry$/);
  expect(violations).toEqual([]);
  await desk.close();
});

async function startDemo(page: Page) {
  await page.goto('/try');
  await expect(page).toHaveURL(/\/e\/demo_sample_foods_entry$/);
}

const stopping = () => visitor?.questions.find((q) => q.type === 'yes_no' && q.allowedAnswer);

for (const language of ['en', 'es'] as const) {
  test(`${language}: a demo check-in, a screening stop, then a pass with the trial`, async ({
    page,
  }) => {
    if (!visitor) throw new Error('food pack has no visitor');
    const m = CATALOG[language];
    await useLanguage(page, language);
    await startDemo(page);
    const banner = page.getByRole('status').filter({ hasText: m['demo.banner'] });
    await expect(banner).toHaveCount(1);
    await expect(page).toHaveTitle(/.+/);
    await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(1);
    await expectAccessible(page);

    // A made-up visitor is filled in.
    await page.getByRole('button', { name: localize(visitor.name, language) }).click();
    await expect(page.getByLabel(m['details.firstName'])).toHaveValue('Sam');
    await expect(page.getByLabel(m['details.lastName'])).toHaveValue('Rivera');
    await expect(page.getByLabel(m['details.phone'])).toHaveValue('(555) 010-0123');

    // The health question stops entry; the demo offers to start again.
    const q = stopping();
    if (!q || q.type !== 'yes_no') throw new Error('no stopping question');
    await answerAll(page, visitor.questions, language);
    await page
      .getByRole('group', { name: localize(q.label, language) })
      .getByRole('radio', {
        name: q.allowedAnswer === 'no' ? m['questions.yes'] : m['questions.no'],
      })
      .check();
    await page.getByRole('button', { name: m['common.continue'] }).click();
    // As on any site, the stop shows at Continue, before the agreements (decision 0091).
    await expect(page.getByRole('heading', { name: m['blocked.title'] })).toBeVisible();
    await expect(banner).toHaveCount(1);
    await expectAccessible(page);
    await page.getByRole('button', { name: m['demo.tryAgain'] }).click();

    // The normal way through, to the pass.
    await page.getByRole('button', { name: localize(visitor.name, language) }).click();
    await answerAll(page, visitor.questions, language);
    await page.getByRole('button', { name: m['common.continue'] }).click();
    for (let i = 0; i < visitor.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: m['demo.banner'] })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: m['demo.passTitle'] })).toBeVisible();
    await expect(page.getByRole('link', { name: m['demo.startTrial'] })).toHaveAttribute(
      'href',
      '/signup',
    );
    // The pass's own way back (the banner has one too: demo-back-link.spec.ts).
    await expect(
      page
        .getByRole('region', { name: m['demo.passTitle'] })
        .getByRole('link', { name: m['demo.backHome'] }),
    ).toHaveAttribute('href', 'https://entrisa.com');
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  });
}

test('the contractor’s insurance step is a fake one on the demo', async ({ page }) => {
  if (!contractor) throw new Error('food pack has no contractor');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await startDemo(page);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByText(m['demo.documentStep'])).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByLabel(m['agreement.typedOnly']).first()).toBeVisible();
});

test('the busy message, when the demo is at its cap', async ({ page }) => {
  if (!visitor) throw new Error('food pack has no visitor');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await page.route('**/api/entry/*/visits', (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'demo_busy', message: 'busy' } }),
    }),
  );
  await startDemo(page);
  await page.getByRole('button', { name: visitor.name.en }).click();
  await answerAll(page, visitor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < visitor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByText(m['demo.busy'])).toBeVisible();
});

test('two people trying the demo at once each keep their pass', async ({ page, browser }) => {
  // Everyone at the demo starts as the same made-up visitor (Sam Rivera, the
  // same phone). The second person's check-in must not sign the first out.
  if (!visitor) throw new Error('food pack has no visitor');
  const m = CATALOG.en;
  const checkIn = async (p: Page) => {
    await useLanguage(p, 'en');
    await startDemo(p);
    await p.getByRole('button', { name: localize(visitor.name, 'en') }).click();
    await answerAll(p, visitor.questions, 'en');
    await p.getByRole('button', { name: m['common.continue'] }).click();
    await signAll(p, visitor.agreements.length, m);
    await expect(p.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  };
  await checkIn(page);
  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const second = await other.newPage();
  await second.setExtraHTTPHeaders({ 'x-forwarded-for': '10.250.250.250' });
  await checkIn(second);
  // The first person's pass, looked at again: still signed in.
  await page.reload();
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect(page.getByRole('heading', { name: m['pass.signedOut'] })).toHaveCount(0);
  await other.close();
});
