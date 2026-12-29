// Files sent on slow, dead and hanging lines (decision 0125), on every device.
// The line is made in a server, not with Chrome's DevTools, so it runs on the
// iPhone (WebKit) too: the test bucket (scripts/e2e-s3.ts) reads one file's
// PUT slowly, kills it partway or never answers it, chosen by the file's exact
// size; the preview server (scripts/e2e-slow-line.ts) reads one site's
// requests to the API slowly, chosen by its link. The tests beside them are
// not slowed.
//
// The rule they hold: a send is given up only once it is silent for longer
// than the bytes it reported would take to arrive at 16 KB/s, plus 8 seconds
// (src/bounded.ts), never for taking long, and never past its cap.
import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import type { EntryPointInfo, VisitSummary } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSite, signUpSiteByRequest } from './accounts.ts';
import {
  answerAll,
  dayFromToday,
  fillContact,
  giveDocuments,
  screenIsSound,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { MP4 } from './safety-video-setup.ts';
import { kioskEn } from '../src/i18n/kiosk-en.ts';

const BUCKET = 'http://127.0.0.1:4900';
/** The floor speed of the stall rule (FLOOR_BYTES_PER_S in src/bounded.ts). */
const FLOOR = 16 * 1024;
const KB = 1024;
const MB = 1024 * KB;
const m = CATALOG.en;
const found = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'contractor',
);
if (!found) throw new Error('starter pack has no contractor');
const contractor = found;

/** A size no other file in this run has, so only this test's PUT is slowed, killed or held. */
const uniqueSize = (base: number) => base + 1 + Math.floor(Math.random() * 60_000);

/** A PDF scan of exactly `size` bytes. */
function scanOf(size: number): Buffer {
  const head = '%PDF-1.4\n% a scanned certificate of insurance\n';
  const tail = '\n%%EOF\n';
  return Buffer.from(head + '0'.repeat(size - head.length - tail.length) + tail, 'latin1');
}

/** The page's PUTs to the bucket, each with when it left. */
const bucketPuts = (page: Page): { request: Request; at: number }[] => {
  const seen: { request: Request; at: number }[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().startsWith(`${BUCKET}/`))
      seen.push({ request, at: Date.now() });
  });
  return seen;
};

/**
 * How the browser reported each send over 1 MB going out, for the line a
 * test prints: its progress events, as (ms since the send, bytes).
 */
async function recordProgress(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { sendProgress: [number, number][][] };
    w.sendProgress = [];
    const send = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'send')?.value as (
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) => void;
    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body) {
      const size = body instanceof Blob ? body.size : typeof body === 'string' ? body.length : 0;
      if (size > 1024 * 1024) {
        const seen: [number, number][] = [];
        w.sendProgress.push(seen);
        const t0 = performance.now();
        this.upload.addEventListener('progress', (e) => {
          seen.push([Math.round(performance.now() - t0), e.loaded]);
        });
      }
      send.call(this, body);
    };
  });
}
const progressLine = async (page: Page) =>
  (
    await page.evaluate(() =>
      (window as unknown as { sendProgress: [number, number][][] }).sendProgress.map((seen) => {
        let gap = 0;
        for (let i = 1; i < seen.length; i++)
          gap = Math.max(gap, (seen[i]?.[0] ?? 0) - (seen[i - 1]?.[0] ?? 0));
        return `${String(seen.length)} events, first ${JSON.stringify(seen[0])}, last ${JSON.stringify(seen.at(-1))}, longest gap ${String(gap)} ms`;
      }),
    )
  ).join(' | ');

/** Prints and keeps a test's line: what happened and how long it took. */
function report(line: string) {
  console.log(line);
  test.info().annotations.push({ type: 'slow upload', description: line });
}

/** A contractor on their own phone, up to the document step. */
async function upToDocument(page: Page, qrPath: string, last: string) {
  await page.goto(qrPath);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill(last);
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
}

async function chooseScan(page: Page, scan: Buffer) {
  await page
    .getByLabel(m['document.file'])
    .setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: scan });
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
}

test.describe('a scan sent to the bucket', () => {
  // 2 MB at 20 KB/s, to keep the suite's time down: the device's network
  // buffer takes more than that at once, so it is silent far past 8 seconds.
  for (const { mb, rate } of [
    { mb: 6, rate: 50 * KB },
    { mb: 2, rate: 20 * KB },
  ]) {
    const label = `${String(rate / KB)} KB/s`;
    test(`a ${String(mb)} MB scan at ${label} arrives on the first try`, async ({ page }, info) => {
      const expected = (mb * MB) / rate;
      // The file itself takes `expected` seconds; twice that, and set-up.
      test.setTimeout((2 * expected + 120) * 1000);
      await useLanguage(page, 'en');
      const site = await signUpSite(page, `slow-scan-${String(rate)}-${info.project.name}`);
      const size = uniqueSize(mb * MB);
      const slow = await page.request.post(
        `${BUCKET}/__throttle?size=${String(size)}&rate=${String(rate)}`,
      );
      expect(slow.status()).toBe(204);
      const puts = bucketPuts(page);
      await recordProgress(page);
      await upToDocument(page, site.qrPath, `Scan${String(info.workerIndex)}`);

      const started = Date.now();
      await chooseScan(page, scanOf(size));
      const status = page.getByTestId('upload-status');
      await expect(status).toHaveAttribute('data-phase', /saved|failed/, {
        timeout: 2 * expected * 1000,
      });
      const seconds = (Date.now() - started) / 1000;
      report(
        `${String(mb)} MB scan at ${label}: ${String(await status.getAttribute('data-phase'))} after ${seconds.toFixed(1)} s, ${String(puts.length)} PUT(s); progress: ${await progressLine(page)}`,
      );
      await expect(status).toHaveAttribute('data-phase', 'saved');
      expect(Number(await status.getAttribute('data-size'))).toBe(size);
      // One PUT: never cut off and sent again from the start.
      expect(puts).toHaveLength(1);
      // It really went at the slow line's speed (the throttle took hold).
      expect(seconds).toBeGreaterThan(expected * 0.8);
    });
  }

  test('a line that dies mid-upload is given up within the rule and sent again', async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `dead-scan-${info.project.name}`);
    const size = uniqueSize(600 * KB);
    // The first PUT is read for 100 KB, then never again and never answered.
    const kill = await page.request.post(
      `${BUCKET}/__kill?size=${String(size)}&after=${String(100 * KB)}`,
    );
    expect(kill.status()).toBe(204);
    const puts = bucketPuts(page);
    await upToDocument(page, site.qrPath, `Dead${String(info.workerIndex)}`);
    await chooseScan(page, scanOf(size));
    const status = page.getByTestId('upload-status');
    await expect(status).toHaveAttribute('data-phase', /saved|failed/, { timeout: 150_000 });
    const gap = puts.length > 1 ? ((puts[1]?.at ?? 0) - (puts[0]?.at ?? 0)) / 1000 : Infinity;
    // At most the whole file reported sent, so given up by its time at the
    // floor plus 8 s, then the 1 s retry wait.
    const bound = size / FLOOR + 8 + 1;
    report(
      `dead line, ${String(size)} bytes: ${String(await status.getAttribute('data-phase'))}, ${String(puts.length)} PUT(s), the second ${gap.toFixed(1)} s after the first (the rule allows ${bound.toFixed(1)} s)`,
    );
    await expect(status).toHaveAttribute('data-phase', 'saved');
    expect(puts).toHaveLength(2);
    // A few seconds for the request to show in the test (6e34f5a took 61).
    expect(gap).toBeLessThanOrEqual(bound + 5);
  });
});

test.describe('a kiosk tablet sends a kept sign-in', () => {
  const RATE = 50 * KB;

  /** Sent once, with its file: Kai is on site with the insurance current. */
  async function kaiSent(page: Page, timeout: number) {
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              Object.keys(localStorage)
                .filter((k) => k.startsWith('entrisa:kiosk:queue:'))
                .flatMap((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as unknown[]).length,
          ),
        { timeout, intervals: [1_000] },
      )
      .toBe(0);
    const onSite = (await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[];
    const kai = onSite.filter((v) => v.visitorName === 'Kai Gate');
    expect(kai).toHaveLength(1);
    const detail = (await (
      await page.request.get(`/api/staff/visits/${kai[0]?.id ?? ''}`)
    ).json()) as { documents: { kind: string; status: string }[] };
    expect(detail.documents).toEqual([
      expect.objectContaining({ kind: 'insurance', status: 'current' }),
    ]);
  }

  // About 8 MB to send (the scan in base64): some 170 seconds at this speed.
  const expected = (6 * MB * (4 / 3)) / RATE;

  /**
   * Kai Gate signed in on a tablet with no signal (every request refused, as
   * on Wi-Fi with no internet), kept with a 6 MB scan, and this tablet's
   * sends to the API slowed to RATE. Returns the signal coming back.
   */
  async function keptWithScan(page: Page, context: BrowserContext, label: string) {
    await useLanguage(page, 'en');
    await signUpSiteByRequest(page, label);
    const origin = new URL(test.info().project.use.baseURL ?? '').origin;
    const made = await page.request.post('/api/staff/entry-points/kiosk', { headers: { origin } });
    expect(made.status()).toBe(200);
    const url = ((await made.json()) as EntryPointInfo[]).find((p) => p.kind === 'kiosk')?.url;
    if (!url) throw new Error('no tablet link');

    // The tablet opened with signal, so its form is kept. Its link names its entry token.
    const path = new URL(url).pathname;
    const token = path.split('/').filter(Boolean).at(-1) ?? '';
    const documentStep = page.waitForResponse((r) => /\/DocumentStep-[^/]+\.js$/.test(r.url()));
    await page.goto(path);
    await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          Object.keys(localStorage).some((k) => k.startsWith('entrisa:kiosk:config:')),
        ),
      )
      .toBe(true);
    await documentStep;
    await page.waitForLoadState('networkidle');

    // No signal: the sign-in is kept on the tablet, with its file.
    const noSignal = (route: Route) => route.abort();
    await context.route('**/*', noSignal);
    await page.getByRole('button', { name: contractor.name.en }).click();
    await page.getByLabel(m['details.firstName']).fill('Kai');
    await page.getByLabel(m['details.lastName']).fill('Gate');
    await fillContact(page, 'en');
    await answerAll(page, contractor.questions, 'en');
    await page.getByRole('button', { name: m['common.continue'] }).click();
    await giveDocuments(page, contractor.documents, 'en');
    for (let i = 0; i < contractor.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }
    await expect(page.getByText(kioskEn['kiosk.saved.body'])).toBeVisible();
    await keepAsScan(page, 6 * MB);

    // The signal back, on a line to the API at 50 KB/s for this tablet's link.
    const slow = await page.request.post(
      `/__slow-line?path=${encodeURIComponent(`/api/entry/${token}/offline-visits`)}&rate=${String(RATE)}`,
    );
    expect(slow.status()).toBe(204);
    return {
      signalBack: async () => {
        await context.unroute('**/*', noSignal);
      },
      /** The path the slow line slows, and counts the requests of. */
      line: `/api/entry/${token}/offline-visits`,
    };
  }

  test('a kept sign-in with a 6 MB scan at 50 KB/s arrives in its first send', async ({
    page,
    context,
  }, info) => {
    test.setTimeout((2 * expected + 120) * 1000);
    const { signalBack } = await keptWithScan(page, context, `kislow-batch-${info.project.name}`);
    const sends: number[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('/offline-visits')) sends.push(Date.now());
    });
    await signalBack();
    const started = Date.now();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    let outcome = 'not sent';
    try {
      await kaiSent(page, 2 * expected * 1000);
      outcome = 'sent';
    } finally {
      report(
        `kiosk batch, 6 MB scan at ${String(RATE / KB)} KB/s: ${outcome} after ${((Date.now() - started) / 1000).toFixed(1)} s, ${String(sends.length)} send(s)`,
      );
    }
    // One send: never cut off and started again while it was still moving.
    expect(sends).toHaveLength(1);
    expect((Date.now() - started) / 1000).toBeGreaterThan(expected * 0.8);
  });

  // The race of decision 0120's amendment, forced: the tablet's own 15-second
  // retry starts the send on the connection that works, its body is going
  // out, and only then does the browser say the signal is back. That send is
  // moving bytes, so "online" leaves it be: it was cut off and started again
  // from zero before, on every run. Counted where nothing can be missed: the
  // requests at the slow line, and the sends the page itself made.
  test('a kept 6 MB scan whose send the retry started just before "online" is never started again', async ({
    page,
    context,
  }, info) => {
    test.setTimeout((2 * expected + 120) * 1000);
    await recordProgress(page);
    const { signalBack, line } = await keptWithScan(page, context, `kirace-${info.project.name}`);
    /** The bytes each send of the body over 1 MB reported going out, in order. */
    const progress = () =>
      page.evaluate(() =>
        (window as unknown as { sendProgress: [number, number][][] }).sendProgress.map((seen) =>
          seen.map(([, bytes]) => bytes),
        ),
      );
    /** The sends of the body that reached the network: those that reported bytes. */
    const moved = async () =>
      (await progress()).flatMap((bytes, i) => (bytes.length > 0 ? [i] : []));
    await signalBack();
    // Nothing nudges the tablet: its 15-second retry sends, and its first
    // bytes are reported going out. Then, at once, the browser says so.
    await expect
      .poll(async () => (await moved()).length, { timeout: 30_000, intervals: [50] })
      .toBeGreaterThan(0);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const started = Date.now();
    const requests = async () =>
      (
        (await (
          await page.request.get(`/__slow-line?path=${encodeURIComponent(line)}`)
        ).json()) as {
          requests: number;
        }
      ).requests;
    let outcome = 'not sent';
    try {
      await kaiSent(page, 2 * expected * 1000);
      outcome = 'sent';
    } finally {
      report(
        `kiosk batch, retry just before "online", 6 MB scan at ${String(RATE / KB)} KB/s: ${outcome} after ${((Date.now() - started) / 1000).toFixed(1)} s, ${String(await requests())} request(s) at the server; progress: ${await progressLine(page)}`,
      );
    }
    // One upload: one request reached the server, one send of the body moved.
    expect(await requests()).toBe(1);
    const sends = await moved();
    expect(sends).toHaveLength(1);
    // Never started again from zero: the bytes reported only ever grew.
    const bytes = (await progress())[sends[0] ?? -1] ?? [];
    expect(bytes.every((b, i) => i === 0 || b >= (bytes[i - 1] ?? 0))).toBe(true);
    // It really went at the slow line's speed (the throttle took hold).
    expect((Date.now() - started) / 1000).toBeGreaterThan(expected * 0.8);
  });
});

/** The tablet's kept file becomes a PDF of `size` bytes: a scan, which it never shrinks. */
async function keepAsScan(page: Page, size: number) {
  await page.evaluate(async (n) => {
    const bytes = new Uint8Array(n);
    for (let i = 0; i < bytes.length; i++) bytes[i] = 32 + ((i * 7) % 90);
    bytes.set(new TextEncoder().encode('%PDF-1.4\n'));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const pdf = btoa(binary);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('entrisa-kiosk');
      r.onsuccess = () => {
        resolve(r.result);
      };
      r.onerror = () => {
        reject(new Error('open'));
      };
    });
    const store = db.transaction('files', 'readwrite').objectStore('files');
    const keys = await new Promise<IDBValidKey[]>((resolve) => {
      const r = store.getAllKeys();
      r.onsuccess = () => {
        resolve(r.result);
      };
    });
    if (keys.length !== 1) throw new Error(`kept files: ${String(keys.length)}`);
    await new Promise<void>((resolve, reject) => {
      const tx = store.transaction;
      store.put(pdf, keys[0]);
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(new Error('put'));
      };
    });
    db.close();
  }, size);
}

test('a safety video sent to a bucket that never answers offers Try again', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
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
  expect(puts[1]?.request.postDataBuffer()?.length ?? video.length).toBe(video.length);
});
