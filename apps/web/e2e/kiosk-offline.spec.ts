// A kiosk tablet with no signal (decision 0090): a sign-in finishes, is kept
// on the tablet with its own id, and is sent in order when the signal is back,
// stored once. The tablet's On site now shows who is not yet sent, and its roll
// call warns about them. A screening answer is never written to the tablet.
import { mkdirSync, readFileSync } from 'node:fs';
import type { BrowserContext, Page, Route } from '@playwright/test';
import type { EntryPointInfo, Language, VisitSummary } from '@app/shared';
import { expect, test } from './test.ts';
import {
  ENTRY_WORKER,
  openInApp,
  servedWithNoNetwork,
  workerKeepsThePage,
} from './offline-worker.ts';
import { expectNoScreeningKept } from './kept-storage.ts';
import { signUpSiteByRequest } from './accounts.ts';
import {
  answer,
  answerAll,
  dayFromToday,
  fillContact,
  giveDocuments,
  screenIsSound,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { kioskEn } from '../src/i18n/kiosk-en.ts';
import { videoEn } from '../src/i18n/video-en.ts';
import { videoEs } from '../src/i18n/video-es.ts';
import { kioskEs } from '../src/i18n/kiosk-es.ts';

const KIOSK = { en: kioskEn, es: kioskEs } as const;
const VIDEO = { en: videoEn, es: videoEs } as const;
const pack = PACKS.find((p) => p.id === 'starter');
const guest = pack?.visitorTypes.find((t) => t.key === 'guest');
if (!guest) throw new Error('starter pack has no guest');
const screening = guest.questions.filter((q) => q.type === 'yes_no' && q.allowedAnswer);
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname, fullPage: true });
}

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

/** The tablet opened with signal: its form is kept, so it can sign people in with none. */
async function openWithSignal(page: Page, path: string, language: Language = 'en') {
  // The screens it may need with no signal: the kiosk fetches them at once. Watched on
  // the network, not in performance entries, which a test's fake clock replaces.
  const documentStep = page.waitForResponse((r) => /\/DocumentStep-[^/]+\.js$/.test(r.url()));
  await page.goto(path);
  await expect(
    page.getByRole('heading', { name: CATALOG[language]['entry.chooseType'] }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith('entrisa:kiosk:config:')),
      ),
    )
    .toBe(true);
  await documentStep;
  // ...with everything they import: nothing still on its way when the signal goes.
  await page.waitForLoadState('networkidle');
}

/** One visitor through the tablet, screening passed. */
async function signIn(
  page: Page,
  first: string,
  { language = 'en' }: { language?: Language } = {},
) {
  if (!guest) throw new Error('no guest');
  const m = CATALOG[language];
  await page.getByRole('button', { name: guest.name[language] }).click();
  await page.getByLabel(m['details.firstName']).fill(first);
  await page.getByLabel(m['details.lastName']).fill('Gate');
  await fillContact(page, language);
  await answerAll(page, guest.questions, language);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, guest.documents, language);
  for (let i = 0; i < guest.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
}

/** Everything the tablet keeps: localStorage, sessionStorage and every IndexedDB store. */
async function everythingKept(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const parts: string[] = [];
    for (const s of [localStorage, sessionStorage])
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i) ?? '';
        parts.push(`${k}=${s.getItem(k) ?? ''}`);
      }
    for (const info of await indexedDB.databases()) {
      if (!info.name) continue;
      const name = info.name;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => {
          resolve(r.result);
        };
        r.onerror = () => {
          reject(new Error('open'));
        };
      });
      for (const store of [...db.objectStoreNames]) {
        const all = await new Promise<unknown[]>((resolve) => {
          const r = db.transaction(store).objectStore(store).getAll();
          r.onsuccess = () => {
            resolve(r.result as unknown[]);
          };
        });
        const keys = await new Promise<unknown[]>((resolve) => {
          const r = db.transaction(store).objectStore(store).getAllKeys();
          r.onsuccess = () => {
            resolve(r.result);
          };
        });
        parts.push(`${name}/${store}:${JSON.stringify(keys)}=${JSON.stringify(all)}`);
      }
      db.close();
    }
    return parts.join('\n');
  });
}

const queued = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('entrisa:kiosk:queue:'))
      .flatMap((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as unknown[]),
  );

const onSite = async (page: Page) =>
  (await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[];

/** The tablet's sends of kept sign-ins are held back: as if they never reached the server. */
const holdSends = (context: BrowserContext) =>
  context.route('**/api/entry/*/offline-visits', (route) => route.abort());

for (const language of ['en', 'es'] as const) {
  test(`with no signal a sign-in is kept, shown as not yet sent, and stored once when the signal is back (${language})`, async ({
    page,
    context,
  }, info) => {
    const m = CATALOG[language];
    const k = KIOSK[language];
    await useLanguage(page, language);
    const path = await tablet(page, `kioff-${language}-${info.project.name}`);
    await openWithSignal(page, path, language);

    await context.setOffline(true);
    await signIn(page, 'Ana', { language });
    await expect(
      page.getByRole('heading', { name: m['kiosk.done.title'].replace('{name}', 'Ana') }),
    ).toBeVisible();
    await expect(page.getByText(k['kiosk.saved.body'])).toBeVisible();
    await screenIsSound(page);
    await shot(page, `kiosk-offline-saved-${language}-${info.project.name}`);

    await page.getByRole('button', { name: m['kiosk.done.button'] }).click();
    await expect(page.getByTestId('kiosk-queue')).toHaveText(k['kiosk.queue.one']);
    await screenIsSound(page);
    await shot(page, `kiosk-offline-waiting-${language}-${info.project.name}`);

    // The signal is back, but the sends do not get through yet: the tablet's own
    // On site now shows Ana, not yet sent; its roll call warns about her.
    await holdSends(context);
    await context.setOffline(false);
    await page.goto('/app');
    const notSent = page.getByTestId('not-yet-sent');
    await expect(notSent).toContainText('Ana Gate');
    await expect(notSent).toContainText(m['onSite.notSent']);
    await screenIsSound(page);
    await shot(page, `kiosk-offline-onsite-${language}-${info.project.name}`);
    await page.getByRole('link', { name: m['rollCall.start'] }).click();
    await expect(
      page.getByText(m['rollCall.notSent'].replace('{names}', 'Ana Gate'), { exact: true }),
    ).toBeVisible();
    await screenIsSound(page);
    await shot(page, `kiosk-offline-rollcall-${language}-${info.project.name}`);

    // The sends get through: the tablet sends Ana, once, and forgets her.
    await context.unrouteAll();
    await page.goto(path);
    await expect.poll(() => queued(page)).toEqual([]);
    await expect(page.getByTestId('kiosk-queue')).toHaveCount(0);
    expect((await onSite(page)).filter((v) => v.visitorName === 'Ana Gate')).toHaveLength(1);
    // Nothing of hers is left on the tablet.
    expect(await everythingKept(page)).not.toContain('Ana');
  });
}

test('a refusal with no signal: the answer is never written to the tablet, during or after', async ({
  page,
  context,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const path = await tablet(page, `kirefuse-${info.project.name}`);
  await openWithSignal(page, path);
  expect(screening.length).toBeGreaterThan(0);
  // Nothing of the screening questions beyond the exact kept form (kept-storage.ts).
  const noAnswerKept = () => expectNoScreeningKept(page, screening);

  await context.setOffline(true);
  await page.getByRole('button', { name: guest.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Bo');
  await page.getByLabel(m['details.lastName']).fill('Gate');
  await fillContact(page, 'en');
  for (const q of guest.questions) {
    if (q.type === 'yes_no' && q.allowedAnswer) {
      await page
        .getByRole('group', { name: q.label.en })
        .getByRole('radio', {
          name: q.allowedAnswer === 'yes' ? m['questions.no'] : m['questions.yes'],
        })
        .check();
    } else if (!q.showIf) await answer(page, q, 'en');
  }
  await noAnswerKept();
  // The answer is checked as the visitor continues (decision 0091); with no
  // signal, on the tablet, from the questions it loaded: a stop ends it here.
  const leaving = page.getByRole('button', { name: m['common.continue'] }).click();
  // During: while the check runs, nothing of the answer is kept.
  await noAnswerKept();
  await leaving;
  await expect(page.getByRole('heading', { name: m['blocked.title'] })).toBeVisible();
  // After: only "stopped" is kept, with the name, as a refusal online is recorded.
  await noAnswerKept();
  const [kept] = (await queued(page)) as {
    request: { screening: string; answers: object; signatures: unknown[] };
  }[];
  expect(kept?.request).toMatchObject({ screening: 'stopped', answers: {}, signatures: [] });

  // Sent when the signal is back: a refusal on the server, with no answer, and no visit.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => queued(page)).toEqual([]);
  await noAnswerKept();
  const refusals = (await (await page.request.get('/api/staff/refusals')).json()) as {
    visitorName: string;
  }[];
  expect(refusals.map((r) => r.visitorName)).toEqual(['Bo Gate']);
  expect(await onSite(page)).toEqual([]);
});

test('reloaded with no answer from the server, the tablet keeps its form and its queue', async ({
  page,
  context,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const path = await tablet(page, `kireload-${info.project.name}`);
  await openWithSignal(page, path);
  // The server cannot be reached; the page itself still loads.
  await context.route('**/api/**', (route) => route.abort());
  await signIn(page, 'Cy');
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  await page.reload();
  // The kept form, at once: not the paper-sheet screen (decision 0072).
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  await expect(page.getByTestId('kiosk-queue')).toHaveText(KIOSK.en['kiosk.queue.one']);
  // And a second visitor signs in from it.
  await signIn(page, 'Di');
  await page.getByRole('button', { name: m['kiosk.done.button'] }).click();
  await expect(page.getByTestId('kiosk-queue')).toHaveText(
    KIOSK.en['kiosk.queue.other'].replace('{n}', '2'),
  );
  await context.unrouteAll();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => queued(page)).toEqual([]);
  const names = (await onSite(page)).map((v) => v.visitorName).sort();
  expect(names).toEqual(['Cy Gate', 'Di Gate']);
});

test.describe('with its page kept by the service worker', () => {
  test.use({ serviceWorkers: 'allow' });
  test('the tablet reloads with no signal at all and still has its queue', async ({
    page,
    context,
    browserName,
  }, info) => {
    // WebKit cannot reload a page with the network off in Playwright (as decision 0071's test).
    test.skip(browserName === 'webkit', 'WebKit cannot reload offline under Playwright');
    await useLanguage(page, 'en');
    const path = await tablet(page, `kisw-${info.project.name}`);
    await openWithSignal(page, path);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    // Controlled from here on: every file the page needs passes through the worker.
    await page.reload();
    await expect(page.getByRole('heading', { name: CATALOG.en['entry.chooseType'] })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
      .toBe(true);

    await context.setOffline(true);
    await signIn(page, 'Ed');
    await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: CATALOG.en['entry.chooseType'] })).toBeVisible();
    await expect(page.getByTestId('kiosk-queue')).toHaveText(KIOSK.en['kiosk.queue.one']);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => queued(page)).toEqual([]);
    expect((await onSite(page)).map((v) => v.visitorName)).toEqual(['Ed Gate']);
  });

  // The same with no reload, so it runs in WebKit too (e2e/offline-worker.ts).
  test('with no signal at all and no reload, the worker serves the tablet and it keeps its queue', async ({
    page,
    context,
  }, info) => {
    await useLanguage(page, 'en');
    const path = await tablet(page, `kiswnr-${info.project.name}`);
    await openWithSignal(page, path);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    // Controlled from here on: every file the page needs passes through the worker.
    await page.reload();
    await expect(page.getByRole('heading', { name: CATALOG.en['entry.chooseType'] })).toBeVisible();
    await workerKeepsThePage(page, ENTRY_WORKER);

    await context.setOffline(true);
    expect(await servedWithNoNetwork(page, ENTRY_WORKER)).toEqual({
      controlled: true,
      pageKept: true,
      missing: [],
    });
    await signIn(page, 'Ed');
    await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
    await page.getByRole('button', { name: CATALOG.en['kiosk.done.button'] }).click();
    // The start screen again, opened in the app: the queue is still there and said.
    await openInApp(page, '/');
    await openInApp(page, path);
    await expect(page.getByRole('heading', { name: CATALOG.en['entry.chooseType'] })).toBeVisible();
    await expect(page.getByTestId('kiosk-queue')).toHaveText(KIOSK.en['kiosk.queue.one']);
    expect(await queued(page)).toHaveLength(1);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => queued(page)).toEqual([]);
    expect((await onSite(page)).map((v) => v.visitorName)).toEqual(['Ed Gate']);
  });
});

test('a tablet clock an hour behind: the record shows the tablet’s time and the time received', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const path = await tablet(page, `kiclock-${info.project.name}`);
  const hour = 60 * 60_000;
  await page.clock.setSystemTime(new Date(Date.now() - hour));
  await openWithSignal(page, path);
  await context.setOffline(true);
  await signIn(page, 'Fay');
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => queued(page)).toEqual([]);

  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const csv = await (
    await page.request.get(`/api/staff/exports/visits.csv?from=${yesterday}&to=${tomorrow}`)
  ).text();
  const [head = '', row = ''] = csv.replace(/^\uFEFF/, '').split('\r\n');
  expect(head).toContain('Recorded offline (the device’s clock)');
  // A row's times in sheet form: the first is when it was signed in (received),
  // the only other is the tablet's clock when it was finished.
  const [signedIn = '', recorded = ''] = row.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/g) ?? [];
  expect(recorded).not.toBe('');
  const apart = (Date.parse(`${signedIn}Z`) - Date.parse(`${recorded}Z`)) / 60_000;
  // Both times, an hour apart: what the tablet's clock said, and when the server got it.
  expect(apart).toBeGreaterThanOrEqual(59);
  expect(apart).toBeLessThanOrEqual(62);
});

test('200 sign-ins kept with no signal, a reload, then a flaky signal: 0 lost, 0 doubled, in order', async ({
  page,
  context,
}, info) => {
  test.setTimeout(180_000);
  await useLanguage(page, 'en');
  const path = await tablet(page, `ki200-${info.project.name}`);
  await openWithSignal(page, path);
  await context.route('**/api/**', (route) => route.abort());
  await signIn(page, 'Gus');
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  // 199 more, as the tablet keeps them: each its own id, name and minute.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('entrisa:kiosk:queue:')) ?? '';
    const [first] = JSON.parse(localStorage.getItem(key) ?? '[]') as {
      request: { clientId: string; recordedAt: string; person: { firstName: string } };
    }[];
    if (!first) throw new Error('nothing kept');
    first.request.recordedAt = new Date(
      Date.parse(first.request.recordedAt) - 201_000,
    ).toISOString();
    const all = [first];
    for (let n = 1; n < 200; n++)
      all.push({
        ...first,
        request: {
          ...first.request,
          clientId: crypto.randomUUID(),
          // A second apart after the first, the last a moment ago.
          recordedAt: new Date(Date.parse(first.request.recordedAt) + n * 1000).toISOString(),
          person: { ...first.request.person, firstName: `Gus${String(n).padStart(3, '0')}` },
        },
      });
    localStorage.setItem(key, JSON.stringify(all));
  });
  await page.reload();
  await expect(page.getByTestId('kiosk-queue')).toHaveText(
    KIOSK.en['kiosk.queue.other'].replace('{n}', '200'),
  );
  await context.unrouteAll();

  // A flaky signal: every third send reaches the server but its answer is lost,
  // every third never leaves. The tablet sends again; the server keeps one of each.
  let sends = 0;
  const order: string[] = [];
  await context.route('**/api/entry/*/offline-visits', async (route) => {
    const n = ++sends;
    const body = route.request().postDataJSON() as { signIns: { person: { firstName: string } }[] };
    if (n % 3 === 1) return route.abort();
    const response = await route.fetch();
    order.push(...body.signIns.map((s) => s.person.firstName));
    if (n % 3 === 2) return route.abort();
    return route.fulfill({ response });
  });
  // Each poll is a moment the signal comes back (the tablet also tries every 15 seconds).
  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        return (await queued(page)).length;
      },
      { timeout: 120_000 },
    )
    .toBe(0);

  const names = (await onSite(page)).map((v) => v.visitorName);
  expect(names).toHaveLength(200);
  expect(new Set(names).size).toBe(200);
  // Sent oldest first: each name reached the server no earlier than the one kept before it.
  const firstSent = [...new Set(order)];
  expect(firstSent).toEqual(
    [...firstSent].sort((a, b) => (a === 'Gus' ? -1 : b === 'Gus' ? 1 : a.localeCompare(b))),
  );
});

test('the signal drops right after the file reached the bucket: sent again, the visit has it once', async ({
  page,
  context,
}, info) => {
  const contractor = pack?.visitorTypes.find((t) => t.key === 'contractor');
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const path = await tablet(page, `kifile-${info.project.name}`);
  await openWithSignal(page, path);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill('Gate');
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
  await page.getByLabel(m['document.file']).setInputFiles({
    name: 'certificate.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.4\n% certificate of insurance\n${'0'.repeat(60_000)}\n%%EOF\n`),
  });
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
  // The file is in the bucket...
  await expect(page.getByTestId('upload-status')).toHaveAttribute('data-phase', 'saved', {
    timeout: 30_000,
  });
  await page.getByRole('button', { name: m['common.continue'] }).click();
  // ...and then the signal drops, before the last signature.
  await context.setOffline(true);
  for (let i = 0; i < contractor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  const [kept] = (await queued(page)) as { files: { kind: string; uploadId?: string }[] }[];
  expect(kept?.files).toEqual([{ kind: 'insurance', uploadId: expect.any(String) as unknown }]);

  // Back: the first send reaches the server but its answer is lost, so the tablet sends it again.
  let sends = 0;
  await context.route('**/api/entry/*/offline-visits', async (route) => {
    const response = await route.fetch();
    if (++sends === 1) return route.abort();
    return route.fulfill({ response });
  });
  await context.setOffline(false);
  await expect
    .poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      return (await queued(page)).length;
    })
    .toBe(0);
  expect(sends).toBeGreaterThanOrEqual(2);

  const rosa = (await onSite(page)).filter((v) => v.visitorName === 'Rosa Gate');
  expect(rosa).toHaveLength(1);
  const detail = (await (
    await page.request.get(`/api/staff/visits/${rosa[0]?.id ?? ''}`)
  ).json()) as {
    documents: { kind: string; documentId: string | null; status: string; source: string }[];
  };
  expect(detail.documents).toEqual([
    expect.objectContaining({ kind: 'insurance', status: 'current', source: 'sign_in' }),
  ]);
  expect(detail.documents[0]?.documentId).toEqual(expect.any(String));
});

for (const language of ['en', 'es'] as const) {
  test(`a site with a safety video, no signal: the sign-in is kept, the visitor is sent to the front desk, staff see it, and the next sign-in asks for the video (${language})`, async ({
    page,
    context,
  }, info) => {
    const m = CATALOG[language];
    const k = KIOSK[language];
    const device = info.project.name;
    await useLanguage(page, language);
    const path = await tablet(page, `kivideo-${language}-${device}`);
    // The site's safety video, shown at the gate (decision 0089).
    const origin = new URL(info.project.use.baseURL ?? '').origin;
    const mp4 = readFileSync(new URL('../../api/test/fixtures/safety-video.mp4', import.meta.url));
    const ticket = await page.request.post('/api/staff/safety-video/uploads', {
      headers: { origin },
      data: { contentType: 'video/mp4', size: mp4.length },
    });
    expect(ticket.status(), await ticket.text()).toBe(200);
    const t = (await ticket.json()) as {
      uploadId: string;
      url: string;
      headers: Record<string, string>;
    };
    expect((await page.request.put(t.url, { headers: t.headers, data: mp4 })).status()).toBe(200);
    const saved = await page.request.post('/api/staff/safety-video', {
      headers: { origin },
      data: { uploadId: t.uploadId },
    });
    expect(saved.status(), await saved.text()).toBe(200);

    // (a) No signal: the sign-in is kept, and the visitor is told to see the front desk.
    await openWithSignal(page, path, language);
    await context.setOffline(true);
    await signIn(page, 'Hal', { language });
    await expect(page.getByRole('heading', { name: k['kiosk.video.title'] })).toBeVisible();
    await expect(page.getByText(k['kiosk.video.body'], { exact: true })).toBeVisible();
    await expect(page.locator('video')).toHaveCount(0);
    // No name on a screen left for the next person.
    await expect(page.getByText(/Hal/)).toHaveCount(0);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `kiosk-offline-video-${language}-${device}`);
    expect(await queued(page)).toHaveLength(1);

    await context.setOffline(false);
    await expect
      .poll(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        return (await queued(page)).length;
      })
      .toBe(0);
    const [hal] = (await onSite(page)).filter((v) => v.visitorName === 'Hal Gate');
    expect(hal?.videoNotWatched).toBe('offline');

    // Staff see it on the visit log and on the visit.
    await page.goto('/app/visits');
    await expect(page.getByTestId('video-offline')).toHaveText(m['visit.videoOffline']);
    await screenIsSound(page);
    await shot(page, `staff-offline-video-flag-list-${language}-${device}`);
    await page.goto(`/app/visits/${hal?.id ?? ''}`);
    await expect(page.getByTestId('video-offline')).toHaveText(m['visit.videoOffline']);
    await screenIsSound(page);
    await shot(page, `staff-offline-video-flag-${language}-${device}`);

    // (b) With signal again, the same visitor is asked for the video as usual: no watch was kept.
    await page.goto(path);
    await page.getByRole('button', { name: guest.name[language] }).click();
    await page.getByLabel(m['details.firstName']).fill('Hal');
    await page.getByLabel(m['details.lastName']).fill('Gate');
    await fillContact(page, language);
    await answerAll(page, guest.questions, language);
    await page.getByRole('button', { name: m['common.continue'] }).click();
    await giveDocuments(page, guest.documents, language);
    await expect(page.getByRole('heading', { name: VIDEO[language]['video.title'] })).toBeVisible();
  });
}

/** A contractor kept with no signal, with a file kept on the tablet; the server refuses it. */
async function keptAndRefused(page: Page, context: BrowserContext, label: string) {
  const contractor = pack?.visitorTypes.find((t) => t.key === 'contractor');
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const path = await tablet(page, label);
  await openWithSignal(page, path);
  // No signal from the start: the file is kept on the tablet, not sent to the bucket.
  // Every request fails rather than the browser's offline switch: under that
  // switch WebKit also refuses to read the chosen file ("could not be read"),
  // which a real phone with no signal does not (CI, December 17).
  const noSignal = (route: Route) => route.abort();
  await context.route('**/*', noSignal);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill('Expired');
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, contractor.documents, 'en');
  try {
    await expect(page.getByLabel(m['agreement.typedOnly'])).toBeVisible();
  } catch (e) {
    // Where it stopped, in the failure itself: WebKit's runs cannot be watched.
    const where = await page.evaluate(
      () =>
        `online=${String(navigator.onLine)} | ${document.querySelector('main')?.innerText.replace(/\s+/g, ' ') ?? ''}`,
    );
    throw new Error(`Not on the agreements: ${where}`, { cause: e });
  }
  for (let i = 0; i < contractor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  // The server refuses it for good: the tablet stops sending it and keeps it.
  await context.route('**/api/entry/*/offline-visits', (route) => {
    const body = route.request().postDataJSON() as { signIns: { clientId: string }[] };
    return route.fulfill({
      json: {
        results: body.signIns.map((s) => ({
          clientId: s.clientId,
          error: { code: 'invalid_request', message: 'Refused in this test' },
        })),
      },
    });
  });
  await context.unroute('**/*', noSignal);
  await expect
    .poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      return ((await queued(page)) as { refused?: string }[]).map((k) => k.refused);
    })
    .toEqual(['invalid_request']);
  const kept = await everythingKept(page);
  expect(kept).toContain('Rosa');
  // Its file is in IndexedDB too.
  expect(kept).toMatch(/entrisa-kiosk\/files:\["[0-9a-f-]{36}:insurance"\]/);
  return path;
}

/** Nothing of Rosa's on the tablet: no kept sign-in, no file. */
async function nothingKept(page: Page) {
  await expect.poll(() => queued(page)).toEqual([]);
  const kept = await everythingKept(page);
  expect(kept).not.toContain('Rosa');
  expect(kept).toContain('entrisa-kiosk/files:[]=[]');
}

const SEVEN_DAYS_AND_A_MINUTE = (7 * 24 * 60 + 1) * 60_000;

test('a kept sign-in the server refused is deleted from the tablet, with its file, after 7 days', async ({
  page,
  context,
}, info) => {
  await keptAndRefused(page, context, `kiexpire-${info.project.name}`);
  // Six days on, it is still kept: refused, but not old enough.
  await page.clock.setSystemTime(new Date(Date.now() + 6 * 24 * 60 * 60_000));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  expect(await queued(page)).toHaveLength(1);
  // Seven days and a minute: gone, file and all.
  await page.clock.setSystemTime(new Date(Date.now() + SEVEN_DAYS_AND_A_MINUTE));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await nothingKept(page);
});

test('the 7-day cleanup runs as soon as the kiosk page opens', async ({ page, context }, info) => {
  const path = await keptAndRefused(page, context, `kiopen-${info.project.name}`);
  await page.clock.setSystemTime(new Date(Date.now() + SEVEN_DAYS_AND_A_MINUTE));
  await page.goto(path);
  await expect(page.getByRole('heading', { name: CATALOG.en['entry.chooseType'] })).toBeVisible();
  await nothingKept(page);
});

test('connected but nothing gets through: the photo cannot reach the bucket, so the tablet keeps it and goes on', async ({
  page,
  context,
}, info) => {
  const contractor = pack?.visitorTypes.find((t) => t.key === 'contractor');
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const path = await tablet(page, `kinonet-${info.project.name}`);
  await openWithSignal(page, path);
  // The tablet still says it is online (Wi-Fi with no internet, or WebKit under the
  // suite's offline switch): every request fails, the app's own files not yet
  // fetched included.
  await context.route('**/*', (route) => route.abort());
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Ida');
  await page.getByLabel(m['details.lastName']).fill('Gate');
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  // One Continue: the file is kept on the tablet and the agreements follow.
  await giveDocuments(page, contractor.documents, 'en');
  for (let i = 0; i < contractor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  const [kept] = (await queued(page)) as { files: { kind: string; expiresOn?: string }[] }[];
  expect(kept?.files).toEqual([{ kind: 'insurance', expiresOn: expect.any(String) as unknown }]);

  // Through again: sent with its file, once.
  await context.unrouteAll();
  await expect
    .poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      return (await queued(page)).length;
    })
    .toBe(0);
  const [ida] = (await onSite(page)).filter((v) => v.visitorName === 'Ida Gate');
  const detail = (await (await page.request.get(`/api/staff/visits/${ida?.id ?? ''}`)).json()) as {
    documents: { kind: string; status: string }[];
  };
  expect(detail.documents).toEqual([
    expect.objectContaining({ kind: 'insurance', status: 'current' }),
  ]);
});

/**
 * A contractor signed in with no signal and kept with its photo. With
 * `firstSendHangs`, the tablet's first send of it is never answered: as on weak
 * Wi-Fi, where a request can hang rather than fail. Returns the signal coming
 * back for everything else; a hanging send stays as it is (decision 0120).
 */
async function keptWithNoSignal(
  page: Page,
  context: BrowserContext,
  label: string,
  { firstSendHangs, onlineFirst = false }: { firstSendHangs: boolean; onlineFirst?: boolean },
) {
  const contractor = pack?.visitorTypes.find((t) => t.key === 'contractor');
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const path = await tablet(page, label);
  await openWithSignal(page, path);
  // The browser says "online" while nothing waits: a Wi-Fi blip at an empty tablet.
  if (onlineFirst) await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const noSignal = (route: Route) => route.abort();
  await context.route('**/*', noSignal);
  let sends = 0;
  await context.route('**/api/entry/*/offline-visits', (route) =>
    ++sends === 1 && firstSendHangs ? new Promise<void>(() => undefined) : route.fallback(),
  );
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
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  await expect.poll(() => sends).toBeGreaterThanOrEqual(1);
  expect(await queued(page)).toHaveLength(1);
  return async () => {
    await context.unroute('**/*', noSignal);
  };
}

/** Sent once, with its file: Kai is on site with the insurance current. */
async function kaiSentOnce(page: Page, { timeout = 5_000 }: { timeout?: number } = {}) {
  await expect.poll(async () => (await queued(page)).length, { timeout }).toBe(0);
  const kai = (await onSite(page)).filter((v) => v.visitorName === 'Kai Gate');
  expect(kai).toHaveLength(1);
  const detail = (await (
    await page.request.get(`/api/staff/visits/${kai[0]?.id ?? ''}`)
  ).json()) as { documents: { kind: string; status: string }[] };
  expect(detail.documents).toEqual([
    expect.objectContaining({ kind: 'insurance', status: 'current' }),
  ]);
}

test('a send that never gets an answer is given up when the signal is back, and the sign-in sent', async ({
  page,
  context,
}, info) => {
  const signalBack = await keptWithNoSignal(page, context, `kistuck-${info.project.name}`, {
    firstSendHangs: true,
  });
  await signalBack();
  // The browser says so once, as it does; nothing else nudges the tablet.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await kaiSentOnce(page);
});

test('an "online" with nothing waiting does not keep the next signal from giving up a send that hangs', async ({
  page,
  context,
}, info) => {
  const signalBack = await keptWithNoSignal(page, context, `kiblip-${info.project.name}`, {
    firstSendHangs: true,
    onlineFirst: true,
  });
  await signalBack();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await kaiSentOnce(page);
});

test('a send that never gets an answer is given up after 8 seconds, with no word from the browser', async ({
  page,
  context,
}, info) => {
  // Wi-Fi whose internet comes back says nothing: only the tablet's own timers move it.
  await page.clock.install();
  const signalBack = await keptWithNoSignal(page, context, `kistuck8-${info.project.name}`, {
    firstSendHangs: true,
  });
  await signalBack();
  // The send is given up at 8 seconds, and the next try is the 15-second one.
  await page.clock.fastForward(8_000 + 15_000);
  await kaiSentOnce(page);
});

test('a kept 3 MB PDF on Wi-Fi so slow its send takes about 18 seconds: still sent, once', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name === 'phone-iphone', 'upload throttling is Chromium only (CDP)');
  // The transfer itself takes about 18 seconds: the test waits for it.
  test.setTimeout(90_000);
  const signalBack = await keptWithNoSignal(page, context, `kislow-${info.project.name}`, {
    firstSendHangs: false,
  });
  // The kept file becomes a 3 MB PDF: a scan, which the tablet never shrinks.
  await page.evaluate(async () => {
    const bytes = new Uint8Array(3 * 1024 * 1024);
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
  });
  // About 4 MB to send (base64) at 230 KB/s.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 230 * 1024,
  });
  const sends: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/offline-visits')) sends.push(r.url());
  });
  await signalBack();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await kaiSentOnce(page, { timeout: 60_000 });
  // One send, never cut off and started again while it was still moving.
  expect(sends).toHaveLength(1);
});

test('the bucket never answers: after 8 seconds the tablet keeps the photo and goes on', async ({
  page,
  context,
}, info) => {
  const contractor = pack?.visitorTypes.find((t) => t.key === 'contractor');
  if (!contractor) throw new Error('starter pack has no contractor');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const path = await tablet(page, `kihang-${info.project.name}`);
  await openWithSignal(page, path);
  // Weak Wi-Fi: asking for the photo's upload hangs with no answer; everything else fails.
  await context.route('**/*', (route) =>
    /\/api\/entry\/[^/]+\/uploads$/.test(route.request().url())
      ? new Promise<void>(() => undefined)
      : route.abort(),
  );
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Jo');
  await page.getByLabel(m['details.lastName']).fill('Gate');
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, contractor.documents, 'en');
  await expect(page.getByLabel(m['agreement.typedOnly'])).toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < contractor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByText(KIOSK.en['kiosk.saved.body'])).toBeVisible();
  const [kept] = (await queued(page)) as { files: { kind: string; expiresOn?: string }[] }[];
  expect(kept?.files).toEqual([{ kind: 'insurance', expiresOn: expect.any(String) as unknown }]);
});

test('the storage check catches an answer inside the kept form or beside it', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const path = await tablet(page, `kicheck-${info.project.name}`);
  await openWithSignal(page, path);
  await expectNoScreeningKept(page, screening);
  const [question] = screening;
  if (!question) throw new Error('no screening question');
  const formKey = await page.evaluate(
    () => Object.keys(localStorage).find((k) => k.startsWith('entrisa:kiosk:config:')) ?? '',
  );
  const form = await page.evaluate((k) => localStorage.getItem(k) ?? '', formKey);
  // An answer hidden inside the kept form: it is no longer the served form.
  await page.evaluate(
    ([k, key]) => {
      const f = JSON.parse(localStorage.getItem(k) ?? '{}') as Record<string, unknown>;
      localStorage.setItem(k, JSON.stringify({ ...f, kept: { [key]: 'yes' } }));
    },
    [formKey, question.key] as const,
  );
  await expect(expectNoScreeningKept(page, screening)).rejects.toThrow(/not the served form/);
  await page.evaluate(
    ([k, v]) => {
      localStorage.setItem(k, v);
    },
    [formKey, form] as const,
  );
  await expectNoScreeningKept(page, screening);
  // An answer beside it.
  await page.evaluate((key) => {
    localStorage.setItem('entrisa:last', JSON.stringify({ [key]: 'yes' }));
  }, question.key);
  await expect(expectNoScreeningKept(page, screening)).rejects.toThrow(/names the question/);
});
