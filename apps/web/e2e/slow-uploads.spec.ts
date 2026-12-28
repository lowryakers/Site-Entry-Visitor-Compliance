// Files sent on a slow or hanging line (decision 0125). The line is made in
// the test bucket itself (scripts/e2e-s3.ts): it reads one file's PUT slowly,
// or never answers it, chosen by the file's exact size so the tests beside it
// are not slowed. Made in the server, not with Chrome's DevTools, so it runs
// on the iPhone (WebKit) too.
//
// - A visitor's 6 MB scan at Slow 4G's upload speed takes over a minute. It
//   arrives on the first try: a PUT is given up only once it stops moving,
//   never for taking long (before, a flat 60 seconds cut it off on every try).
// - The owner's safety video, sent to a bucket that never answers, is given
//   up and offers Try again, rather than "Uploading…" without end.
import type { Page, Request } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite, signUpSiteByRequest } from './accounts.ts';
import { answerAll, dayFromToday, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { MP4 } from './safety-video-setup.ts';

const BUCKET = 'http://127.0.0.1:4900';
/** Chrome DevTools' "Slow 4G" upload: 750 kbps at 90% (as slow-connection.spec.ts). */
const SLOW_4G_UP = Math.round(((750 * 1000) / 8) * 0.9);

/** A size no other file in this run has, so only this test's PUT is slowed or held. */
const uniqueSize = (base: number) => base + 1 + Math.floor(Math.random() * 60_000);

const bucketPuts = (page: Page): Request[] => {
  const seen: Request[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().startsWith(`${BUCKET}/`)) seen.push(r);
  });
  return seen;
};

test('a 6 MB scan on a line at Slow 4G upload speed arrives on the first try', async ({
  page,
}, info) => {
  // The file itself takes about 75 seconds to go at this speed.
  test.setTimeout(240_000);
  const m = CATALOG.en;
  const contractor = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
    (t) => t.key === 'contractor',
  );
  if (!contractor) throw new Error('starter pack has no contractor');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `slow-scan-${info.project.name}`);

  const size = uniqueSize(6 * 1024 * 1024);
  const head = '%PDF-1.4\n% a scanned certificate of insurance\n';
  const tail = '\n%%EOF\n';
  const scan = Buffer.from(head + '0'.repeat(size - head.length - tail.length) + tail, 'latin1');
  expect(scan.length).toBe(size);
  const slow = await page.request.post(
    `${BUCKET}/__throttle?size=${String(size)}&rate=${String(SLOW_4G_UP)}`,
  );
  expect(slow.status()).toBe(204);
  const puts = bucketPuts(page);
  // How the browser reported the file going out, for the line printed below:
  // each large send's progress events, as (ms since send, bytes).
  await page.addInitScript(() => {
    const w = window as unknown as { putProgress: [number, number][][] };
    w.putProgress = [];
    const send = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'send')?.value as (
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) => void;
    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body) {
      if (body instanceof Blob && body.size > 1024 * 1024) {
        const seen: [number, number][] = [];
        w.putProgress.push(seen);
        const t0 = performance.now();
        this.upload.addEventListener('progress', (e) => {
          seen.push([Math.round(performance.now() - t0), e.loaded]);
        });
      }
      send.call(this, body);
    };
  });

  await page.goto(site.qrPath);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill(`Scan${String(info.workerIndex)}`);
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();

  const started = Date.now();
  await page
    .getByLabel(m['document.file'])
    .setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: scan });
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
  const status = page.getByTestId('upload-status');
  // Over twice the time the file needs: a cut-off and a resend would still be under way.
  await expect(status).toHaveAttribute('data-phase', /saved|failed/, { timeout: 180_000 });
  const seconds = (Date.now() - started) / 1000;
  const progress = await page.evaluate(() =>
    (window as unknown as { putProgress: [number, number][][] }).putProgress.map((seen) => {
      let gap = 0;
      for (let i = 1; i < seen.length; i++)
        gap = Math.max(gap, (seen[i]?.[0] ?? 0) - (seen[i - 1]?.[0] ?? 0));
      return `${String(seen.length)} events, first ${JSON.stringify(seen[0])}, last ${JSON.stringify(seen.at(-1))}, longest gap ${String(gap)} ms`;
    }),
  );
  const line = `6 MB scan (${String(size)} bytes) at ${String(SLOW_4G_UP)} B/s: ${await status.getAttribute('data-phase')} after ${seconds.toFixed(1)} s, ${String(puts.length)} PUT(s); progress per PUT: ${progress.join(' | ')}`;
  console.log(line);
  info.annotations.push({ type: 'slow upload', description: line });
  await expect(status).toHaveAttribute('data-phase', 'saved');
  expect(Number(await status.getAttribute('data-size'))).toBe(size);
  // One PUT: never cut off and sent again from the start.
  expect(puts).toHaveLength(1);
  // It really went at the slow line's speed (the throttle took hold).
  expect(seconds).toBeGreaterThan((size / SLOW_4G_UP) * 0.8);
});

test('a safety video sent to a bucket that never answers offers Try again', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await signUpSiteByRequest(page, `hung-video-${info.project.name}`);
  // The fixture with bytes after its end: a size of its own, that the bucket holds.
  const video = Buffer.concat([MP4, Buffer.alloc(uniqueSize(0))]);
  const hold = await page.request.post(`${BUCKET}/__hold?size=${String(video.length)}`);
  expect(hold.status()).toBe(204);
  const puts = bucketPuts(page);

  await page.goto('/app/setup');
  const section = page.locator('#video');
  await expect(section.getByRole('heading', { name: m['video.setup.title'] })).toBeVisible();
  await section
    .getByTestId('video-file')
    .setInputFiles({ name: 'safety.mp4', mimeType: 'video/mp4', buffer: video });
  await expect.poll(() => puts.length).toBe(1);
  await expect(section.getByText(m['video.setup.uploading'].split('…')[0] ?? '')).toBeVisible();

  // Nothing moves: given up, said plainly, with Try again (not a spinner without end).
  const tryAgain = section.getByRole('button', { name: m['video.setup.tryAgain'] });
  await expect(tryAgain).toBeVisible({ timeout: 45_000 });
  await expect(section.getByTestId('video-error')).toContainText(m['video.setup.stalled']);
  await expect(section.getByText(m['video.setup.uploading'].split('…')[0] ?? '')).toHaveCount(0);
  await expect(section.getByText(m['video.setup.none'])).toBeVisible();
  // The message and Try again pass axe and fit the phone.
  await screenIsSound(page);

  // Try again sends the same file again.
  await tryAgain.click();
  await expect.poll(() => puts.length).toBe(2);
  expect(puts[1]?.postDataBuffer()?.length ?? video.length).toBe(video.length);
});
