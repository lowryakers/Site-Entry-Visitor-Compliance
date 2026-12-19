// Files straight from the phone to the private bucket (decision 0058). The
// browser tests' API sends every file to a test S3 server (playwright.config):
// a photo is shrunk in the browser, the PUT goes to the bucket's origin and not
// the API, under the production CSP (any violation fails the test, see
// test.ts); a PDF goes as it is; a bucket the phone cannot reach never stops a
// sign-in at a site that does not require the document; where the site does,
// the visitor gets a clear message; staff open the file through a short link.
import type { Page, Request } from '@playwright/test';
import type { Language } from '@app/shared/locale';
import { PNG } from 'pngjs';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, dayFromToday, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const BUCKET_ORIGIN = 'http://127.0.0.1:4900';
const contractor = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'contractor',
);

/** A phone camera's photo: big, noisy (so it does not compress away), wider than 2000 px. */
function cameraPhoto(): { name: string; mimeType: string; buffer: Buffer } {
  const png = new PNG({ width: 2400, height: 1200 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = (i * 7) & 255;
    png.data[i + 1] = Math.floor(Math.random() * 256);
    png.data[i + 2] = (i >> 9) & 255;
    png.data[i + 3] = 255;
  }
  return { name: 'certificate.png', mimeType: 'image/png', buffer: PNG.sync.write(png) };
}

/** A small PDF certificate. */
function certificatePdf(): { name: string; mimeType: string; buffer: Buffer } {
  const body = `%PDF-1.4\n% certificate of insurance\n${'0'.repeat(120_000)}\n%%EOF\n`;
  return { name: 'certificate.pdf', mimeType: 'application/pdf', buffer: Buffer.from(body) };
}

/** A JPEG's width and height, from its start-of-frame marker. */
function jpegSize(b: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1] ?? 0;
    const length = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3)
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

async function upToDocument(page: Page, qrPath: string, last: string, language: Language) {
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG[language];
  await page.goto(qrPath);
  await page.getByRole('button', { name: contractor.name[language] }).click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill(last);
  await fillContact(page, language);
  await answerAll(page, contractor.questions, language);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
}

async function signAgreements(page: Page, language: Language) {
  const m = CATALOG[language];
  for (let i = 0; i < (contractor?.agreements.length ?? 0); i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
}

/** Every request the page makes, so a test can say where a file went. */
function recordRequests(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (r) => seen.push(r));
  return seen;
}

test('a photo is shrunk in the phone and sent straight to the bucket; staff open it through a short link', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `direct-photo-${info.project.name}`);
  const last = `Photo${String(info.workerIndex)}`;
  const requests = recordRequests(page);
  const photo = cameraPhoto();
  expect(photo.buffer.length).toBeGreaterThan(4 * 1024 * 1024);

  await upToDocument(page, site.qrPath, last, 'en');
  await page.getByLabel(m['document.file']).setInputFiles(photo);
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
  const status = page.getByTestId('upload-status');
  await expect(status).toHaveAttribute('data-phase', 'saved', { timeout: 60_000 });
  await expect(status).toContainText(m['upload.saved']);
  await screenIsSound(page);
  const sent = Number(await status.getAttribute('data-size'));
  expect(sent).toBeGreaterThan(0);
  expect(sent).toBeLessThan(photo.buffer.length);

  // The file went to the bucket's origin; nothing the API was sent carried it,
  // but for the one exception decision 0109 makes: a copy sent to be read
  // (AI reading of a certificate), read in memory and never stored.
  const puts = requests.filter((r) => r.method() === 'PUT');
  expect(puts.length).toBeGreaterThan(0);
  expect(puts.every((r) => r.url().startsWith(`${BUCKET_ORIGIN}/`))).toBe(true);
  const toApi = (x: (typeof requests)[number]) => {
    const path = new URL(x.url()).pathname;
    return path.startsWith('/api/') && !/\/certificate-readings$/.test(path);
  };
  for (const r of requests.filter(toApi))
    expect(r.postDataBuffer()?.length ?? 0, r.url()).toBeLessThan(64 * 1024);

  await page.getByRole('button', { name: m['common.continue'] }).click();
  await signAgreements(page, 'en');
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect(page.getByTestId('confirm-upload-status').first()).toHaveAttribute(
    'data-status',
    'received',
  );

  // Staff: received, and opening it is a 302 to the bucket in a new tab.
  await page.goto('/app/visits');
  await page
    .getByRole('link', { name: new RegExp(`Rosa ${last}`) })
    .first()
    .click();
  await expect(page.getByTestId('doc-upload-status').first()).toHaveAttribute(
    'data-status',
    'received',
  );
  const [tab] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: m['documents.open'] }).click(),
  ]);
  await tab.waitForLoadState();
  expect(tab.url().startsWith(`${BUCKET_ORIGIN}/entrisa-e2e/`)).toBe(true);
  expect(new URL(tab.url()).searchParams.get('X-Amz-Expires')).toBe('60');
  const file = await page.request.get(tab.url());
  expect(file.status()).toBe(200);
  expect(file.headers()['content-type']).toBe('image/jpeg');
  const bytes = await file.body();
  expect(bytes.length).toBe(sent);
  const size = jpegSize(bytes);
  expect(Math.max(size?.width ?? 0, size?.height ?? 0)).toBeLessThanOrEqual(2000);
  expect(Math.max(size?.width ?? 0, size?.height ?? 0)).toBeGreaterThan(1000);
});

test('a PDF is sent as it is', async ({ page }, info) => {
  test.setTimeout(90_000);
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `direct-pdf-${info.project.name}`);
  const last = `Pdf${String(info.workerIndex)}`;
  const pdf = certificatePdf();
  await upToDocument(page, site.qrPath, last, 'en');
  await page.getByLabel(m['document.file']).setInputFiles(pdf);
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
  const status = page.getByTestId('upload-status');
  await expect(status).toHaveAttribute('data-phase', 'saved', { timeout: 30_000 });
  expect(Number(await status.getAttribute('data-size'))).toBe(pdf.buffer.length);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await signAgreements(page, 'en');
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();

  await page.goto('/app/visits');
  await page
    .getByRole('link', { name: new RegExp(`Rosa ${last}`) })
    .first()
    .click();
  const href = await page.getByRole('link', { name: m['documents.open'] }).getAttribute('href');
  const opened = await page.request.get(href ?? '', { maxRedirects: 0 });
  expect(opened.status()).toBe(302);
  const file = await page.request.get(opened.headers().location ?? '');
  expect((await file.body()).equals(pdf.buffer)).toBe(true);
});

test('the phone cannot reach the bucket: sign-in still completes, waiting for upload, and Retry sends it', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `direct-blocked-${info.project.name}`);
  const last = `Blocked${String(info.workerIndex)}`;
  await page.route(`${BUCKET_ORIGIN}/**`, (route) => route.abort('connectionrefused'));

  await upToDocument(page, site.qrPath, last, 'en');
  await page.getByLabel(m['document.file']).setInputFiles(certificatePdf());
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await signAgreements(page, 'en');
  // Not held up by the bucket: the pass, with the document waiting.
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  const confirm = page.getByTestId('confirm-upload-status').first();
  await expect(confirm).toHaveAttribute('data-status', 'waiting');
  await expect(confirm).toContainText(m['upload.waiting']);
  await screenIsSound(page);

  // The phone's own retries give up while the bucket stays out of reach...
  await expect(page.getByTestId('upload-status').first()).toHaveAttribute('data-phase', 'failed', {
    timeout: 30_000,
  });
  // ...then the bucket is back: Retry on the pass page sends the same file.
  await page.unroute(`${BUCKET_ORIGIN}/**`);
  const retry = page.getByTestId('upload-retry').first();
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByTestId('upload-status').first()).toHaveAttribute('data-phase', 'saved', {
    timeout: 30_000,
  });
});

test('where the site requires the document, an unreachable bucket gives the clear message in time', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `direct-required-${info.project.name}`);
  const set = await page.request.put('/api/staff/settings', {
    headers: { origin: new URL(page.url()).origin },
    data: { expiredDocuments: 'block', retentionYears: 2 },
  });
  expect(set.status()).toBe(200);
  const last = `Required${String(info.workerIndex)}`;
  await page.route(`${BUCKET_ORIGIN}/**`, (route) => route.abort('connectionrefused'));
  await upToDocument(page, site.qrPath, last, 'en');
  await page.getByLabel(m['document.file']).setInputFiles(certificatePdf());
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
  await page.getByRole('button', { name: m['common.continue'] }).click();
  const started = Date.now();
  await signAgreements(page, 'en');
  // At most 45 s waiting for the phone's upload, then 3 s for the API's check.
  await expect(page.getByText(m['upload.storageUnavailable'])).toBeVisible({ timeout: 50_000 });
  expect(Date.now() - started).toBeLessThan(50_000);
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toHaveCount(0);
  await screenIsSound(page);
});

test('in Spanish, the upload says so in Spanish', async ({ page }, info) => {
  test.setTimeout(90_000);
  const es = CATALOG.es;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `direct-es-${info.project.name}`);
  await useLanguage(page, 'es');
  await upToDocument(page, site.qrPath, `Es${String(info.workerIndex)}`, 'es');
  await page.getByLabel(es['document.file']).setInputFiles(certificatePdf());
  await page.getByLabel(es['document.expiresOn']).fill(dayFromToday(365));
  const status = page.getByTestId('upload-status');
  await expect(status).toHaveAttribute('data-phase', 'saved', { timeout: 30_000 });
  await expect(status).toContainText(es['upload.saved']);
  await screenIsSound(page);
});
