// The free tools (decision 0053). Every tool page is in the sitemap, so the
// shell suite already opens each one for axe and sideways scrolling; this file
// covers the poster maker's result, which has no address of its own, and the
// files the pages link.
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll, trackPageErrors } from './support.ts';

const LINK = 'https://example.com/sign-in?site=north-plant&lang=en';

test('the poster maker makes a poster whose code opens exactly the link given', async ({
  page,
  browserName,
}) => {
  const errors = trackPageErrors(page);
  await page.goto('/qr-sign-in-poster');
  await expectAccessible(page);
  await page.getByLabel('Link the code opens').fill(LINK);
  await page.getByLabel('Site name (optional)').fill('North Plant (sample)');
  await page.getByLabel('English and Spanish').check();
  await page.getByRole('button', { name: 'Make my poster' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Your poster' })).toBeVisible();
  await expect(page.getByText('Sign in here', { exact: true })).toBeVisible();
  await expect(page.getByText('Regístrese aquí', { exact: true })).toBeVisible();
  await expect(page.getByText(LINK, { exact: true })).toBeVisible();
  // With the script, a Print button; the fallback words are for a page without it.
  await expect(page.getByRole('button', { name: 'Print poster' })).toBeVisible();
  await expect(page.getByText('Use your browser’s Print command')).toBeHidden();
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);

  const code = page.getByRole('img', { name: 'QR code that opens the link printed below it' });
  const image = PNG.sync.read(await code.screenshot());
  const decoded = jsQR(new Uint8ClampedArray(image.data), image.width, image.height);
  expect(decoded?.data).toBe(LINK);

  // Printed: one page, everything but the poster hidden, the code at least 6 cm.
  if (browserName === 'chromium') {
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('button', { name: 'Print poster' })).toBeHidden();
    await expect(page.locator('header.top')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Start free trial' }).first()).toBeHidden();
    const cm = await code.evaluate((svg) => svg.getBoundingClientRect().width / (96 / 2.54));
    expect(cm).toBeGreaterThanOrEqual(6);
    const pdf = (await page.pdf({ format: 'Letter' })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1);
    await page.emulateMedia({ media: 'screen' });
  }

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalScroll(page);
  }
  expect(errors).toEqual([]);
});

test('the poster maker says what is wrong with a link, in place', async ({ page }) => {
  await page.goto('/qr-sign-in-poster');
  // The browser's own check would stop an http link first; the server's is the one that counts.
  await page.locator('form').evaluate((form) => {
    form.setAttribute('novalidate', '');
  });
  await page.getByLabel('Link the code opens').fill('http://example.com/');
  await page.getByRole('button', { name: 'Make my poster' }).click();
  await expect(page.getByRole('alert')).toContainText('starts with https://');
  await expect(page.getByLabel('Link the code opens')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Link the code opens')).toHaveValue('http://example.com/');
  await expectAccessible(page);
});

test('every file a tool page links downloads, and each preview loads', async ({ page }) => {
  for (const path of [
    '/visitor-sign-in-sheet',
    '/visitor-policy-template',
    '/visitor-health-questionnaire',
  ]) {
    await page.goto(path);
    const links = await page
      .locator('a[download]')
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href') ?? ''));
    expect(links.length, path).toBeGreaterThan(0);
    for (const href of links) {
      // Type and cache headers are the API's (tools.test.ts); here, that each is the real file.
      const res = await page.request.get(href);
      expect(res.status(), href).toBe(200);
      const head = (await res.body()).subarray(0, 4).toString('latin1');
      expect(head, href).toBe(href.endsWith('.pdf') ? '%PDF' : 'PK\u0003\u0004');
    }
    for (const img of await page.locator('main img').all()) {
      await img.scrollIntoViewIfNeeded();
      await expect
        .poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
        .toBe(true);
    }
  }
});

test('the trial link from a tool opens sign-up as usual, keeping nothing of ?from=', async ({
  page,
}) => {
  await page.goto('/visitor-sign-in-sheet');
  const trial = page.getByRole('link', { name: 'Start free trial' }).last();
  expect(await trial.getAttribute('href')).toMatch(/\/signup\?from=visitor-sign-in-sheet$/);
  await trial.click();
  await expect(page).toHaveURL(/\/signup\?from=visitor-sign-in-sheet$/);
  await expect(page.getByRole('button').first()).toBeVisible();
  const stored = await page.evaluate(() => {
    const all = [document.cookie];
    for (const store of [localStorage, sessionStorage])
      for (let n = 0; n < store.length; n++) {
        const key = store.key(n) ?? '';
        all.push(key, store.getItem(key) ?? '');
      }
    return all.join('\n');
  });
  expect(stored).not.toContain('visitor-sign-in-sheet');
});
