// Reading a contractor's certificate of insurance (decision 0109). The browser
// suites' API runs the fake reader (AI_PROVIDER=fake): no file leaves the
// machine. The fake picks its answer by a marker in the file, so each test
// uploads the certificate whose reading it needs.
//
//   - A clear certificate: what was read shows beside the file, the
//     expiration date is filled in and marked "Read from the certificate,
//     please check", and the contractor goes on with one tap as before.
//   - An unclear one (in Spanish): the fields that could not be read are
//     blank and marked, the date is not filled in, and the contractor types it.
//   - Reading off, or a reading that fails: today's form, exactly.
//   - Staff check what was read from the visit, and save it.
//
// Every screen with a reading passes axe (WCAG 2.2 AA) and never scrolls
// sideways, also at 320 px. Screens are saved for review in
// apps/web/.e2e/screenshots/ai-coi-*.png.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { localize, type Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, dayFromToday, screenIsSound, toFullForm, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { readingEn } from '../src/i18n/reading-en.ts';
import { readingEs } from '../src/i18n/reading-es.ts';

const READ = { en: readingEn, es: readingEs } as const;
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const contractor = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'contractor',
);

/** A made-up certificate the fake reads as `marker` says. */
const certificate = (marker: 'FAKE-COI-CLEAR' | 'FAKE-COI-UNCLEAR' | 'FAKE-COI-NOTHING') => ({
  name: 'certificate.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from(
    `%PDF-1.4\n% ${marker} made-up certificate ${String(Date.now())}-${String(Math.random())}\n%%EOF\n`,
  ),
});

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`ai-coi-${name}.png`, SHOTS).pathname, fullPage: true });
}

/** The screen is sound here and at 320 px wide; the viewport is put back after. */
async function soundAtEveryWidth(page: Page) {
  await screenIsSound(page);
  const size = page.viewportSize();
  if (!size) return;
  await page.setViewportSize({ width: 320, height: size.height });
  await screenIsSound(page);
  await page.setViewportSize(size);
}

/** A contractor reaches the certificate step on the site's QR link. */
async function toCertificate(page: Page, qrPath: string, language: Language, last: string) {
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG[language];
  await page.goto(qrPath);
  const type = page.getByRole('button', { name: localize(contractor.name, language) });
  // Past "You're signed in here" when this phone signed someone in before.
  await toFullForm(page, language, type);
  await type.click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill(last);
  const fold = page.locator('details:not([open]) > summary');
  if (await fold.count()) await fold.first().click();
  await page.getByLabel(m['details.phone']).fill('435 851 0275');
  await answerAll(page, contractor.questions, language);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
}

/** From the certificate step to the pass: Continue, then every agreement. */
async function finishSignIn(page: Page, language: Language) {
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG[language];
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < contractor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
}

async function openVisit(page: Page, last: string, language: Language) {
  await page.goto('/app/visits');
  await page
    .getByRole('link', { name: new RegExp(`Rosa ${last}`) })
    .first()
    .click();
  await expect(
    page.getByRole('heading', { name: CATALOG[language]['documents.title'] }),
  ).toBeVisible();
}

test('en: a clear certificate is read, the date filled in, and staff check it from the visit', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  const r = READ.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `coi-clear-${info.project.name}`);
  const last = `Clear${String(info.workerIndex)}`;
  await toCertificate(page, site.qrPath, 'en', last);

  await page.getByLabel(m['document.file']).setInputFiles(certificate('FAKE-COI-CLEAR'));
  const panel = page.getByRole('region', { name: r['reading.title'] });
  await expect(panel).toBeVisible();
  // The date, filled in from the certificate and said so; every field editable.
  await expect(page.getByLabel(m['document.expiresOn'])).toHaveValue('2031-06-30');
  await expect(page.getByText(r['reading.expiresRead'], { exact: true })).toBeVisible();
  await expect(panel.getByLabel(r['reading.insured'])).toHaveValue('Made-up Mechanical LLC');
  await expect(panel.getByLabel(r['reading.insurer'])).toHaveValue('Made-up Mutual Insurance');
  await expect(panel.getByLabel(r['reading.policyNumber']).first()).toHaveValue('GL-0000-TEST');
  await expect(panel.getByText(r['reading.unclear'])).toHaveCount(0);
  await soundAtEveryWidth(page);
  await shot(page, `contractor-clear-${info.project.name}`);

  // The contractor corrects one thing, and goes on with the date as read.
  await panel.getByLabel(r['reading.insured']).fill('Made-up Mechanical Inc');
  await finishSignIn(page, 'en');

  // Staff see it was read and checked, and can check it again.
  await openVisit(page, last, 'en');
  await expect(page.getByTestId('doc-reading')).toHaveAttribute('data-reading', 'checked');
  await page.getByTestId('check-details').click();
  const review = page.getByRole('form', { name: m['documents.reading.review'] });
  await expect(review).toBeVisible();
  await expect(review.getByTestId('reading-checked-by')).toContainText(
    m['documents.reading.byUploader'].split('{')[0] ?? '',
  );
  await expect(review.getByLabel(r['reading.insured'])).toHaveValue('Made-up Mechanical Inc');
  await expect(review.getByRole('link', { name: r['reading.openFile'] })).toBeVisible();
  await soundAtEveryWidth(page);
  await shot(page, `staff-review-${info.project.name}`);
  await review.getByLabel(r['reading.insurer']).fill('Made-up Mutual Insurance Co');
  await review.getByRole('button', { name: m['documents.reading.save'] }).click();
  await expect(review.getByText(m['documents.reading.saved'], { exact: true })).toBeVisible();
  await expect(review.getByTestId('reading-checked-by')).toContainText('Sam Lee');
  await screenIsSound(page);
  if (info.project.name === 'tablet-kiosk') {
    // The same screen on a desktop, for review.
    await page.setViewportSize({ width: 1280, height: 900 });
    await shot(page, 'staff-review-desktop');
  }
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: a certificate that cannot all be read leaves those fields blank and the date to type`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const r = READ[language];
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `coi-unclear-${language}-${info.project.name}`);
    await useLanguage(page, language);
    const last = `Unclear${language}${String(info.workerIndex)}`;
    await toCertificate(page, site.qrPath, language, last);

    await page.getByLabel(m['document.file']).setInputFiles(certificate('FAKE-COI-UNCLEAR'));
    const panel = page.getByRole('region', { name: r['reading.title'] });
    await expect(panel).toBeVisible();
    // Not filled in, and said why; the unreadable fields blank and marked.
    await expect(page.getByLabel(m['document.expiresOn'])).toHaveValue('');
    await expect(panel.getByLabel(r['reading.insurer'])).toHaveValue('');
    await expect(panel.getByLabel(r['reading.insured'])).toHaveValue('Made-up Mechanical LLC');
    // The insurer, one coverage's date, and the date to type.
    await expect(page.getByText(r['reading.unclear'], { exact: true })).toHaveCount(3);
    await soundAtEveryWidth(page);
    await shot(page, `contractor-unclear-${language}-${info.project.name}`);
    if (info.project.name === 'tablet-kiosk' && language === 'en') {
      await page.setViewportSize({ width: 1280, height: 900 });
      await shot(page, 'contractor-unclear-desktop');
      await page.setViewportSize({ width: 1138, height: 712 });
    }

    await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(200));
    await finishSignIn(page, language);
  });
}

test('en: with reading off, or a reading that fails, the form is exactly today’s', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  const r = READ.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `coi-off-${info.project.name}`);

  // A reading that fails: nothing shows, nothing is filled in, nothing is said.
  await toCertificate(page, site.qrPath, 'en', `Fails${String(info.workerIndex)}`);
  const asked = page.waitForResponse((res) => res.url().includes('/certificate-readings'));
  await page.getByLabel(m['document.file']).setInputFiles(certificate('FAKE-COI-NOTHING'));
  expect(await (await asked).json()).toEqual({ reading: null });
  await expect(page.getByRole('region', { name: r['reading.title'] })).toHaveCount(0);
  await expect(page.getByText(r['reading.reading'])).toHaveCount(0);
  await expect(page.getByLabel(m['document.expiresOn'])).toHaveValue('');
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(300));
  await finishSignIn(page, 'en');

  // Off (no key, or AI_FEATURES=false): the page is told so, and never asks.
  await page.route('**/api/entry/*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as { site: Record<string, unknown> };
    body.site.aiReading = false;
    return route.fulfill({ response: res, json: body });
  });
  const readings: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/certificate-readings')) readings.push(req.url());
  });
  await toCertificate(page, site.qrPath, 'en', `Off${String(info.workerIndex)}`);
  // This phone gave a certificate a moment ago: a new one instead.
  await page.getByRole('button', { name: m['document.replace'] }).click();
  await page.getByLabel(m['document.file']).setInputFiles(certificate('FAKE-COI-CLEAR'));
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(300));
  await expect(page.getByRole('region', { name: r['reading.title'] })).toHaveCount(0);
  await screenIsSound(page);
  await finishSignIn(page, 'en');
  expect(readings).toEqual([]);
});
