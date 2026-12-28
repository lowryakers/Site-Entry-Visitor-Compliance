// The queue of sign-ins kept with no signal (kiosk-queue.ts, decisions 0090,
// 0120, 0124) always moves on: one kept sign-in the server will never take
// never holds back the ones behind it, a full device never stops a send half
// way, an answer that leaves a sign-in out never makes the tablet send in a
// tight loop, and no kept file outlives the 7 days. And the page's service
// workers never keep a page that is not the app (a Wi-Fi login page) as the
// page to open with no signal, and never wait without end for the network.
import type { BrowserContext, Page, Route } from '@playwright/test';
import type { EntryPointInfo, VisitSummary } from '@app/shared';
import { DOCUMENT_MAX_BYTES } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { answerAll, fillContact, giveDocuments, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { kioskEn } from '../src/i18n/kiosk-en.ts';

const m = CATALOG.en;
const starter = PACKS.find((p) => p.id === 'starter');
const guest = starter?.visitorTypes.find((t) => t.key === 'guest');
const contractor = starter?.visitorTypes.find((t) => t.key === 'contractor');
if (!guest || !contractor) throw new Error('starter pack has no guest or contractor');

/** A site, its owner signed in on this browser, and its tablet link. */
async function tablet(page: Page, label: string): Promise<string> {
  await signUpSiteByRequest(page, label);
  const origin = new URL(test.info().project.use.baseURL ?? '').origin;
  const made = await page.request.post('/api/staff/entry-points/kiosk', { headers: { origin } });
  expect(made.status()).toBe(200);
  const url = ((await made.json()) as EntryPointInfo[]).find((p) => p.kind === 'kiosk')?.url;
  if (!url) throw new Error('no tablet link');
  return new URL(url).pathname;
}

/** The tablet opened with signal: its form and every screen it needs with none, kept. */
async function openWithSignal(page: Page, path: string) {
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
}

/** One visitor through the tablet with no signal, kept: a guest, or a contractor with a photo. */
async function keepOne(page: Page, first: string, type: 'guest' | 'contractor') {
  const vt = type === 'guest' ? guest : contractor;
  if (!vt) throw new Error('no type');
  await page.getByRole('button', { name: vt.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill(first);
  await page.getByLabel(m['details.lastName']).fill('Gate');
  await fillContact(page, 'en');
  await answerAll(page, vt.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, vt.documents, 'en');
  for (let i = 0; i < vt.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByText(kioskEn['kiosk.saved.body'])).toBeVisible();
  await page.getByRole('button', { name: m['kiosk.done.button'] }).click();
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
}

interface Kept {
  request: { clientId: string; person: { firstName: string }; recordedAt: string };
  refused?: string;
}
const queued = (page: Page) =>
  page.evaluate(
    () =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('entrisa:kiosk:queue:'))
        .flatMap((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as unknown[]) as Kept[],
  );

/** Each kept sign-in as "First" or "First (refused: code)", oldest first. */
const queueState = async (page: Page) =>
  (await queued(page)).map(
    (k) => `${k.request.person.firstName}${k.refused ? ` (refused: ${k.refused})` : ''}`,
  );

const onSite = async (page: Page) =>
  ((await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[])
    .map((v) => v.visitorName)
    .sort();

/** No signal for the tablet's own requests: every one fails, as with the Wi-Fi gone. */
async function noSignal(context: BrowserContext) {
  const abort = (route: Route) => route.abort('internetdisconnected');
  await context.route('**/api/**', abort);
  return async () => {
    await context.unroute('**/api/**', abort);
  };
}

/** The browser says the signal is back. */
const online = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

/** Rewrites the kept sign-ins on this tablet. */
async function editQueue(page: Page, edit: (list: Kept[]) => Kept[]) {
  const key = await page.evaluate(
    () => Object.keys(localStorage).find((k) => k.startsWith('entrisa:kiosk:queue:')) ?? '',
  );
  const list = edit(await queued(page));
  await page.evaluate(
    ([k, v]) => {
      localStorage.setItem(k, v);
    },
    [key, JSON.stringify(list)] as const,
  );
}

/** The keys of every file kept in the tablet's IndexedDB. */
const keptFileKeys = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const r = indexedDB.open('entrisa-kiosk', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('files');
        };
        r.onerror = () => {
          reject(new Error('open'));
        };
        r.onsuccess = () => {
          const db = r.result;
          const keys = db.transaction('files').objectStore('files').getAllKeys();
          keys.onsuccess = () => {
            db.close();
            resolve(keys.result.map(String));
          };
        };
      }),
  );

/** Puts a file in the tablet's IndexedDB under a key, as `keep` does. */
const putKeptFile = (page: Page, key: string, data: string) =>
  page.evaluate(
    ([k, d]) =>
      new Promise<void>((resolve, reject) => {
        const r = indexedDB.open('entrisa-kiosk', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('files');
        };
        r.onerror = () => {
          reject(new Error('open'));
        };
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('files', 'readwrite');
          tx.objectStore('files').put(d, k);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            reject(new Error('put'));
          };
        };
      }),
    [key, data] as const,
  );

/** Copies of the one kept guest, with their own ids and names, in this order. */
const copiesOf = (names: string[]) => (list: Kept[]) => {
  const [first] = list;
  if (!first) throw new Error('nothing kept');
  return names.map((name) => ({
    ...first,
    request: {
      ...first.request,
      clientId: crypto.randomUUID(),
      person: { ...first.request.person, firstName: name },
    },
  }));
};

test('a kept sign-in larger than the server takes (413: an 8 MB PDF and drawn signatures) is marked not sent, and the next one goes', async ({
  page,
  context,
}, info) => {
  // An 8 MB PDF, about 11.2 MB in base64, takes a moment to build and send.
  test.setTimeout(60_000);
  await useLanguage(page, 'en');
  const path = await tablet(page, `q413-${info.project.name}`);
  await openWithSignal(page, path);
  const signalBack = await noSignal(context);
  await keepOne(page, 'Kai', 'contractor');
  await keepOne(page, 'Lee', 'guest');
  expect(await queueState(page)).toEqual(['Kai', 'Lee']);

  // Kai's kept file becomes a scanned 8 MB PDF (the largest a visitor can
  // give; a PDF is never shrunk), and his agreements are signed with
  // drawn signatures, each as long as a drawing may be. Sent, his sign-in
  // is over the server's limit for one sign-in's body: the server answers 413.
  const kai = (await queued(page))[0];
  const [fileKey] = await keptFileKeys(page);
  if (!kai || !fileKey) throw new Error('Kai is not kept with his file');
  await page.evaluate(
    ([key, bytes]) => {
      const pdf = new Uint8Array(bytes);
      for (let i = 0; i < pdf.length; i++) pdf[i] = 32 + ((i * 7) % 90);
      pdf.set(new TextEncoder().encode('%PDF-1.4\n'));
      let binary = '';
      for (let i = 0; i < pdf.length; i += 0x8000)
        binary += String.fromCharCode(...pdf.subarray(i, i + 0x8000));
      return new Promise<void>((resolve, reject) => {
        const r = indexedDB.open('entrisa-kiosk', 1);
        r.onerror = () => {
          reject(new Error('open'));
        };
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('files', 'readwrite');
          tx.objectStore('files').put(btoa(binary), key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      });
    },
    [fileKey, DOCUMENT_MAX_BYTES] as const,
  );
  // A drawing at its longest (100,000 characters of M and L commands).
  const stroke = 'L123.4 56.7 ';
  const drawing = `M0 0 ${stroke.repeat(Math.floor((100_000 - 5) / stroke.length))}`.trim();
  await editQueue(page, (list) =>
    list.map((k) => {
      if (k.request.clientId !== kai.request.clientId) return k;
      const request = k.request as Kept['request'] & {
        signatures: { revisionId: string; signedName: string }[];
      };
      const [signature] = request.signatures;
      if (!signature) throw new Error('Kai signed nothing');
      return {
        ...k,
        request: {
          ...request,
          signatures: [1, 2, 3].map(() => ({ ...signature, drawing, typedOnly: false })),
        },
      };
    }),
  );

  // Its body, as the tablet would send it, is over the server's limit: the
  // server answers 413, or, through a proxy that sees it close the connection
  // early, 502 or a cut connection (the preview's proxy does both). Either
  // way the tablet must not send it again and again ahead of Lee.
  const sent: number[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/offline-visits')) sent.push(r.postData()?.length ?? 0);
  });
  await signalBack();
  await online(page);
  // Lee is sent; Kai stays on the tablet, marked as refused, not sent again.
  await expect.poll(() => onSite(page), { timeout: 20_000 }).toEqual(['Lee Gate']);
  await expect.poll(() => queueState(page)).toEqual(['Kai (refused: too_large)']);
  const sentSoFar = sent.length;
  await online(page);
  await expect.poll(() => onSite(page)).toEqual(['Lee Gate']);
  expect(sent).toHaveLength(sentSoFar);
  // The tablet says one is waiting, as for any kept sign-in the site refused.
  await expect(page.getByTestId('kiosk-queue')).toHaveText(kioskEn['kiosk.queue.one']);
});

test('a kept sign-in the server fails on (500) stays kept, never refused, is tried again later, and never holds back the others', async ({
  page,
  context,
}, info) => {
  // Ben's next try comes after his wait and the tablet's 15-second retry.
  test.setTimeout(60_000);
  await useLanguage(page, 'en');
  const path = await tablet(page, `q500-${info.project.name}`);
  await openWithSignal(page, path);
  const signalBack = await noSignal(context);
  await keepOne(page, 'Ana', 'guest');
  await editQueue(page, copiesOf(['Ana', 'Ben', 'Cy']));
  const ben = (await queued(page))[1]?.request.clientId ?? '';
  await signalBack();
  // The server fails on Ben (a 500 for the whole request, as for any error
  // not on decision 0090's list of refusals): here by the test, keyed on his id.
  const bensSends: number[] = [];
  await context.route('**/api/entry/*/offline-visits', (route) => {
    if (!route.request().postData()?.includes(ben)) return route.fallback();
    bensSends.push(Date.now());
    return route.fulfill({
      status: 500,
      json: { error: { code: 'internal', message: 'Something went wrong on our side.' } },
    });
  });
  await online(page);
  // Ana and Cy are stored; Ben stays kept, waiting, not refused.
  await expect.poll(() => onSite(page)).toEqual(['Ana Gate', 'Cy Gate']);
  await expect.poll(() => queueState(page)).toEqual(['Ben']);
  // Someone kept after him goes on a later run, while Ben still waits his turn.
  await editQueue(page, (list) => [
    ...list,
    ...copiesOf(['Di'])(list).map((k) => ({
      ...k,
      request: { ...k.request, recordedAt: new Date().toISOString() },
    })),
  ]);
  await online(page);
  await expect.poll(() => onSite(page)).toEqual(['Ana Gate', 'Cy Gate', 'Di Gate']);
  expect(await queueState(page)).toEqual(['Ben']);
  // Ben is tried again after his wait (8 s, then the tablet's next try), never in a loop.
  const before = bensSends.length;
  await expect.poll(() => bensSends.length, { timeout: 30_000 }).toBeGreaterThan(before);
  expect(bensSends.length).toBeLessThanOrEqual(before + 2);
  expect(await queueState(page)).toEqual(['Ben']);
  // Staff on this tablet see him as not yet sent.
  await page.goto('/app');
  await expect(page.getByTestId('not-yet-sent')).toContainText('Ben Gate');
  await expect(page.getByTestId('not-yet-sent')).not.toContainText('Ana Gate');
});

for (const language of ['en', 'es'] as const)
  test(`staff on the tablet see a refused sign-in as not sent, with why, apart from one still waiting after a 500 (${language})`, async ({
    page,
    context,
  }, info) => {
    const l = CATALOG[language];
    await useLanguage(page, 'en');
    const path = await tablet(page, `qstaff-${language}-${info.project.name}`);
    await openWithSignal(page, path);
    const signalBack = await noSignal(context);
    await keepOne(page, 'Ana', 'guest');
    // Ana could not have come from the form: a visitor type this site does not
    // have, so the server refuses her. The server fails on Ben alone (500): he
    // stays kept and is sent again.
    await editQueue(page, (list) =>
      copiesOf(['Ana', 'Ben'])(list).map((k) =>
        k.request.person.firstName === 'Ana'
          ? { ...k, request: { ...k.request, visitorTypeId: crypto.randomUUID() } }
          : k,
      ),
    );
    const ben = (await queued(page))[1]?.request.clientId ?? '';
    await signalBack();
    await context.route('**/api/entry/*/offline-visits', (route) =>
      route.request().postData()?.includes(ben)
        ? route.fulfill({
            status: 500,
            json: { error: { code: 'internal', message: 'Something went wrong on our side.' } },
          })
        : route.fallback(),
    );
    await online(page);
    await expect.poll(() => queueState(page)).toEqual(['Ana (refused: invalid_request)', 'Ben']);

    // The tablet's own On site now, in the staff member's language.
    await useLanguage(page, language);
    await page.goto('/app');
    const waiting = page.getByTestId('not-yet-sent');
    const refused = page.getByTestId('not-sent-refused');
    await expect(waiting).toContainText('Ben Gate');
    await expect(waiting).toContainText(l['onSite.notSent']);
    await expect(waiting).not.toContainText('Ana Gate');
    await expect(refused).toContainText('Ana Gate');
    await expect(refused).toContainText(
      l['onSite.refused'].replace('{reason}', l['onSite.refused.reason.form']),
    );
    // Never said to be sent when the signal is back.
    await expect(refused).not.toContainText(l['onSite.notSent']);
    await expect(refused).not.toContainText(
      l['onSite.notSentNote'].split('{time}')[1]?.trim() ?? 'never',
    );
    await screenIsSound(page);
  });

test('a send the server answers 413 (too large) is split, and each sign-in in it is sent', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const path = await tablet(page, `q413b-${info.project.name}`);
  await openWithSignal(page, path);
  const signalBack = await noSignal(context);
  await keepOne(page, 'Ida', 'guest');
  await editQueue(page, copiesOf(['Ida', 'Jo']));
  await signalBack();
  // The first send is answered 413, as a proxy with a smaller limit would; the rest go through.
  let sends = 0;
  await context.route('**/api/entry/*/offline-visits', (route) =>
    ++sends === 1
      ? route.fulfill({
          status: 413,
          json: { error: { code: 'invalid_request', message: 'Request body is too large' } },
        })
      : route.fallback(),
  );
  await online(page);
  await expect.poll(() => onSite(page)).toEqual(['Ida Gate', 'Jo Gate']);
  await expect.poll(() => queueState(page)).toEqual([]);
});

test('a batch the server refuses whole (400) is split: the one bad sign-in is marked, the rest are sent', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const path = await tablet(page, `q400-${info.project.name}`);
  await openWithSignal(page, path);
  const signalBack = await noSignal(context);
  await keepOne(page, 'Ana', 'guest');
  // Four kept guests; the second could not have come from the form: its time is not a time.
  await editQueue(page, (list) =>
    copiesOf(['Ana', 'Ben', 'Cy', 'Di'])(list).map((k) =>
      k.request.person.firstName === 'Ben'
        ? { ...k, request: { ...k.request, recordedAt: 'not a time' } }
        : k,
    ),
  );
  const answers: number[] = [];
  page.on('response', (r) => {
    if (r.url().endsWith('/offline-visits')) answers.push(r.status());
  });
  await signalBack();
  await online(page);
  await expect.poll(() => onSite(page)).toEqual(['Ana Gate', 'Cy Gate', 'Di Gate']);
  await expect.poll(() => queueState(page)).toEqual(['Ben (refused: invalid_request)']);
  expect(answers[0]).toBe(400);
});

test('an answer that leaves a kept sign-in out: the tablet waits before sending again, never in a tight loop', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const path = await tablet(page, `qloop-${info.project.name}`);
  await openWithSignal(page, path);
  const signalBack = await noSignal(context);
  await keepOne(page, 'Eve', 'guest');
  await signalBack();
  // A server (or something on the way) that answers 200 with no result for it.
  let sends = 0;
  await context.route('**/api/entry/*/offline-visits', (route) => {
    sends++;
    return route.fulfill({ status: 200, json: { results: [] } });
  });
  await online(page);
  await expect.poll(() => sends).toBeGreaterThanOrEqual(1);
  // Three seconds: well inside the first wait (8 s) and the 15-second retry.
  await page.waitForTimeout(3_000);
  expect(sends).toBe(1);
  expect(await queueState(page)).toEqual(['Eve']);
});

test('the device full as a refusal is marked: the send goes on, and the sign-in the server took is forgotten', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const path = await tablet(page, `qfull-${info.project.name}`);
  await openWithSignal(page, path);
  const signalBack = await noSignal(context);
  await keepOne(page, 'Fay', 'guest');
  await editQueue(page, copiesOf(['Fay', 'Gus']));
  const [fay, gus] = await queued(page);
  if (!fay || !gus) throw new Error('not kept');
  // The server refuses Fay and takes Gus.
  let sends = 0;
  await context.route('**/api/entry/*/offline-visits', (route) => {
    sends++;
    return route.fulfill({
      status: 200,
      json: {
        results: [
          {
            clientId: fay.request.clientId,
            error: { code: 'invalid_request', message: 'Not from the form.' },
          },
          {
            clientId: gus.request.clientId,
            outcome: 'signed_in',
            receivedAt: new Date().toISOString(),
          },
        ],
      },
    });
  });
  // The device's storage is full: marking a refusal fails as it does on a full phone.
  await page.evaluate(() => {
    const setItem = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = (key: string, value: string) => {
      if (value.includes('"refused"'))
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      setItem(key, value);
    };
  });
  await signalBack();
  await online(page);
  // Gus is forgotten; Fay stays, and is not sent again and again.
  await expect
    .poll(async () => (await queued(page)).map((k) => k.request.person.firstName))
    .toEqual(['Fay']);
  const sentSoFar = sends;
  await online(page);
  await page.waitForTimeout(1_000);
  expect(sends).toBe(sentSoFar);
});

test('a kept file no kept sign-in names is deleted, so no file outlives the 7 days', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const path = await tablet(page, `qorphan-${info.project.name}`);
  await openWithSignal(page, path);
  // A file whose sign-in was never written (the device filled up between the
  // two), or was removed while its file was not.
  await putKeptFile(page, `${crypto.randomUUID()}:insurance`, 'aGVsbG8=');
  expect(await keptFileKeys(page)).toHaveLength(1);
  // The next time the tablet's page opens (as every time its cleanup runs).
  await page.reload();
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  await expect.poll(() => keptFileKeys(page)).toEqual([]);
});

// The page's service workers (decisions 0071, 0090, 0124). Chromium only:
// Playwright's WebKit cannot load a page through a worker with no network.
test.describe('the service workers', () => {
  test.use({ serviceWorkers: 'allow' });
  test.skip(
    ({ browserName }) => browserName === 'webkit',
    'Playwright WebKit cannot load a page offline through a service worker',
  );

  /** Opens `path` until its worker controls it and has kept the page and its files. */
  async function controlled(page: Page, path: string, shell: string, files: string) {
    await page.goto(path);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);
    await expect.poll(() => cacheSizes(page, shell, files)).toEqual([1, expect.any(Number)]);
    expect((await cacheSizes(page, shell, files))[1]).toBeGreaterThan(0);
  }

  /** How many entries the worker's two caches hold: the page, and its files. */
  const cacheSizes = (page: Page, shell: string, files: string) =>
    page.evaluate(
      async ([s, f]) => [
        (await (await caches.open(s)).keys()).length,
        (await (await caches.open(f)).keys()).length,
      ],
      [shell, files] as const,
    );

  /** The page shown is the app's own: its entry file is one of the built /assets/. */
  const isTheApp = (page: Page) =>
    page.evaluate(() => document.querySelector('script[type="module"][src^="/assets/"]') !== null);

  const workers = [
    {
      name: 'the check-in page',
      shell: 'entrisa-entry-shell',
      files: 'entrisa-entry-files',
      open: async (page: Page) => {
        const path = await tablet(page, `sw-e-${test.info().project.name}`);
        return { path, match: (url: URL) => url.pathname === path };
      },
    },
    {
      name: 'the staff app',
      shell: 'entrisa-app-shell',
      files: 'entrisa-app-files',
      open: async (page: Page) => {
        await signUpSiteByRequest(page, `sw-a-${test.info().project.name}`);
        return { path: '/app', match: (url: URL) => url.pathname === '/app' };
      },
    },
  ];

  for (const w of workers) {
    test(`${w.name}: a Wi-Fi login page is shown but never kept, and the app still opens with no signal`, async ({
      page,
      context,
    }) => {
      await useLanguage(page, 'en');
      const { path, match } = await w.open(page);
      await controlled(page, path, w.shell, w.files);
      const [, filesBefore] = await cacheSizes(page, w.shell, w.files);
      // A captive portal answers every page with its own: 200, HTML, not the app.
      await context.route(
        (url) => match(url),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: '<!doctype html><title>Guest Wi-Fi</title><h1>Accept the terms to get online</h1>',
          }),
      );
      await page.goto(path);
      await expect(
        page.getByRole('heading', { name: 'Accept the terms to get online' }),
      ).toBeVisible();
      // Whatever the worker does with it, it is done before the next look.
      await page.waitForTimeout(500);
      await context.unrouteAll({ behavior: 'ignoreErrors' });
      // The kept page and its files are as they were.
      expect(await cacheSizes(page, w.shell, w.files)).toEqual([1, filesBefore]);
      await context.setOffline(true);
      await page.goto(path);
      expect(await isTheApp(page)).toBe(true);
      await context.setOffline(false);
    });

    for (const network of ['never answers', 'answers 502'] as const)
      test(`${w.name}: a page request that ${network} opens the kept page`, async ({
        page,
        context,
      }) => {
        await useLanguage(page, 'en');
        const { path, match } = await w.open(page);
        await controlled(page, path, w.shell, w.files);
        await context.route(
          (url) => match(url),
          (route) =>
            network === 'never answers'
              ? new Promise<void>(() => undefined)
              : route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }),
        );
        // The worker waits about 5 seconds for the network, then serves the kept page.
        await page.goto(path, { timeout: 10_000 });
        expect(await isTheApp(page)).toBe(true);
        await context.unrouteAll({ behavior: 'ignoreErrors' });
      });
  }
});
