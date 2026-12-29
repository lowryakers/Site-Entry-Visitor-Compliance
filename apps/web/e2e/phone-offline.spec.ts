// A second visit and a sign-out with no signal on a visitor's own phone
// (decision 0094). After the first scan the phone keeps the site's form; with
// no signal it signs in from it, shows its pass marked "Not sent yet", signs
// out the same way, and sends both, in order, when the signal is back. What
// the phone drops unsent (Safari clearing its data, 7 days without signal) is
// said on screen, never passed over. A screening answer is never kept: not in
// localStorage, sessionStorage, IndexedDB or the service worker's caches.
import { mkdirSync, readFileSync } from 'node:fs';
import type { BrowserContext, Page, Route } from '@playwright/test';
import type { Language, VisitSummary } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import {
  answer,
  answerAll,
  fillContact,
  screenIsSound,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { expectNoScreeningKept } from './kept-storage.ts';
import {
  ENTRY_WORKER,
  openInApp,
  expectServedWithNoNetwork,
  workerKeepsThePage,
} from './offline-worker.ts';
import { phoneEn } from '../src/i18n/phone-en.ts';
import { phoneEs } from '../src/i18n/phone-es.ts';

const PHONE = { en: phoneEn, es: phoneEs } as const;
const guest = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find((t) => t.key === 'guest');
if (!guest) throw new Error('starter pack has no guest');
// Every question of the starter pack: none may be kept with an answer.
const ALL_QUESTIONS = (PACKS.find((p) => p.id === 'starter')?.visitorTypes ?? [])
  .flatMap((t) => t.questions)
  .filter((q, i, all) => all.findIndex((x) => x.key === q.key) === i);
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({
    path: new URL(`${name}-${test.info().project.name}.png`, SHOTS).pathname,
    fullPage: true,
  });
}

// A visitor's own phone: the Android and iPhone projects, not the kiosk tablet.
test.beforeEach(() => {
  test.skip(test.info().project.name === 'tablet-kiosk', 'a visitor’s own phone');
});

/** The first visit, with signal, in full: the phone keeps the form for next time. */
async function firstVisit(page: Page, qrPath: string, language: Language) {
  const m = CATALOG[language];
  await page.goto(qrPath);
  await page.getByRole('button', { name: guest?.name[language] ?? '' }).click();
  await page.getByLabel(m['details.firstName']).fill('Ana');
  await page.getByLabel(m['details.lastName']).fill('Phone');
  await fillContact(page, language);
  await answerAll(page, guest?.questions ?? [], language);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await signAgreements(page, language);
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith('entrisa:kiosk:config:')),
      ),
    )
    .toBe(true);
}

async function signAgreements(page: Page, language: Language) {
  const m = CATALOG[language];
  for (let i = 0; i < (guest?.agreements.length ?? 0); i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
}

async function signOut(page: Page, language: Language) {
  const m = CATALOG[language];
  await page.getByRole('button', { name: m['pass.signOut'] }).click();
  await page.getByRole('button', { name: m['pass.confirmSignOut'] }).click();
  await expect(page.getByRole('heading', { name: m['pass.signedOut'] })).toBeVisible();
}

/** "Welcome back", the questions answered fresh, every agreement signed: the pass. */
async function secondVisit(page: Page, language: Language) {
  const m = CATALOG[language];
  await expect(
    page.getByRole('heading', { name: m['welcome.title'].replace('{name}', 'Ana') }),
  ).toBeVisible();
  await answerAll(page, guest?.questions ?? [], language);
  await page.getByRole('button', { name: m['welcome.signIn'] }).click();
  // With no signal nothing can be said to be covered: each agreement is signed.
  await signAgreements(page, language);
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
}

/** The server cannot be reached; the page and its files still load (as from the worker, tested below). */
const noSignal = (context: BrowserContext) =>
  context.route('**/api/**', (route) => route.abort('internetdisconnected'));

/** Everything the phone keeps: both storages, every IndexedDB store, and every cached response. */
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
        parts.push(`${name}/${store}=${JSON.stringify(all)}`);
      }
      db.close();
    }
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        parts.push(`cache ${name} ${request.url}=${(await response?.text()) ?? ''}`);
      }
    }
    return parts.join('\n');
  });
}

/**
 * No answer anywhere on the phone: the kept form is exactly the server's and
 * nothing else in either storage names a question (kept-storage.ts); no
 * IndexedDB store or cached response holds one; and the queue keeps only
 * "passed" or "stopped", never which question.
 */
async function noAnswerKept(page: Page) {
  await expectNoScreeningKept(page, ALL_QUESTIONS);
  // Beyond what kept-storage.ts reads: the service worker's caches hold no question.
  const cached = (await everythingKept(page))
    .split('\n')
    .filter((line) => line.startsWith('cache '))
    .join('\n');
  for (const q of ALL_QUESTIONS) expect(cached).not.toContain(`"${q.key}"`);
}

/** Every sign-in kept on the phone, as stored. */
const keptSignIns = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('entrisa:kiosk:queue:'))
      .flatMap(
        (k) =>
          JSON.parse(localStorage.getItem(k) ?? '[]') as {
            request: { screening: string; clientId: string; passToken?: string };
            refused?: string;
          }[],
      ),
  );

const waitingOnPhone = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage).filter(
      (k) => k.startsWith('entrisa:kiosk:queue:') || k.startsWith('entrisa:phone:signouts:'),
    ),
  );

/** The site's spreadsheet of visits: header and rows, each a list of cells. */
async function visitsSheet(page: Page) {
  const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const csv = await (
    await page.request.get(`/api/staff/exports/visits.csv?from=${from}&to=${to}`)
  ).text();
  const cells = (line: string) =>
    [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1] ?? '');
  const [head = '', ...rows] = csv
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter(Boolean);
  return { head: cells(head), rows: rows.map(cells) };
}

/**
 * The sends of what the phone kept, once the signal is back, as the route sees
 * them: each sign-in by its id, each sign-out by its pass. A send already on
 * its way when the browser says "online" is given up and sent again (decision
 * 0120), and the server answers a resend from what it stored, so the same id
 * may be sent more than once. What must hold is checked by `inOrder`.
 */
async function watchSends(context: BrowserContext) {
  const sends: { what: 'sign-in' | 'sign-out'; id: string }[] = [];
  await context.route('**/api/entry/*/offline-visits', (route) => {
    const body = route.request().postDataJSON() as { signIns: { clientId: string }[] };
    for (const s of body.signIns) sends.push({ what: 'sign-in', id: s.clientId });
    return route.fallback();
  });
  await context.route('**/api/entry/*/passes/*/offline-sign-out', (route) => {
    const pass = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    sends.push({ what: 'sign-out', id: pass });
    return route.fallback();
  });
  return sends;
}

/**
 * Sent in order: only the kept sign-in's own id and the kept sign-out's own
 * pass, each at least once, and no sign-out before its sign-in's first send.
 * Sent once is the server's: exactly one visit for it (checked by the caller).
 */
function inOrder(
  sends: { what: 'sign-in' | 'sign-out'; id: string }[],
  kept: { clientId: string; passToken: string },
) {
  expect([...new Set(sends.filter((s) => s.what === 'sign-in').map((s) => s.id))]).toEqual([
    kept.clientId,
  ]);
  expect([...new Set(sends.filter((s) => s.what === 'sign-out').map((s) => s.id))]).toEqual([
    kept.passToken,
  ]);
  const firstIn = sends.findIndex((s) => s.what === 'sign-in');
  const firstOut = sends.findIndex((s) => s.what === 'sign-out');
  expect(firstIn).toBeGreaterThanOrEqual(0);
  expect(firstOut).toBeGreaterThan(firstIn);
}

/** The site's record of the kept visit: one row with the phone's times, signed out offline. */
async function storedOnce(page: Page) {
  const sheet = await visitsSheet(page);
  expect(sheet.rows).toHaveLength(2);
  const recorded = sheet.head.findIndex((h) => h.startsWith('Recorded offline'));
  const out = sheet.head.findIndex((h) => h.startsWith('Signed out offline'));
  const kept = sheet.rows.filter((r) => r[recorded] !== '');
  expect(kept).toHaveLength(1);
  expect(kept[0]?.[out]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  const onSite = (await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[];
  expect(onSite).toEqual([]);
}

/** The kept sign-in's id and pass, as stored on the phone. */
async function keptIds(page: Page) {
  const [k] = await keptSignIns(page);
  if (!k?.request.passToken) throw new Error('nothing kept');
  return { clientId: k.request.clientId, passToken: k.request.passToken };
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: a second visit and a sign-out with no signal, said plainly, then sent once and in order`, async ({
    page,
    context,
  }, info) => {
    const m = CATALOG[language];
    const p = PHONE[language];
    await useLanguage(page, language);
    const site = await signUpSiteByRequest(page, `phoff-${language}-${info.project.name}`);
    await firstVisit(page, site.qrPath, language);
    await signOut(page, language);

    // The next morning, at the gate, with no signal: the poster scanned again.
    await noSignal(context);
    await page.goto(site.qrPath);
    await secondVisit(page, language);
    const waiting = page.getByTestId('phone-waiting');
    await expect(waiting).toContainText(p['phone.waiting.signIn']);
    await expect(waiting).toContainText(p['phone.waiting.keep']);
    // The pass, from what the phone kept: the visitor's own name, signed in now.
    await expect(page.getByTestId('pass-card')).toContainText('Ana Phone');
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `phone-offline-waiting-signin-${language}`);
    await noAnswerKept(page);

    // Leaving, still with no signal: signed out on the phone, also waiting.
    await signOut(page, language);
    await expect(waiting).toContainText(p['phone.waiting.signOut']);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `phone-offline-waiting-signout-${language}`);
    // Reloaded (still no signal for the server): both still there, still said.
    await page.reload();
    await expect(page.getByRole('heading', { name: m['pass.signedOut'] })).toBeVisible();
    await expect(waiting).toContainText(p['phone.waiting.signIn']);
    await expect(waiting).toContainText(p['phone.waiting.signOut']);

    // The signal is back: the sign-in, then the sign-out, stored once each.
    const ids = await keptIds(page);
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    const sends = await watchSends(context);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => waitingOnPhone(page)).toEqual([]);
    await expect(waiting).toHaveCount(0);
    inOrder(sends, ids);
    // The address no longer says anything is kept.
    await expect.poll(() => new URL(page.url()).search).toBe('');

    // The site's record (the owner's spreadsheet, in English): two visits, the second
    // with the phone's times beside the server's: the kept one stored once.
    await storedOnce(page);
    await noAnswerKept(page);
  });
}

// The race that made two sends of one sign-in (CI, December 28): the phone is
// woken (focus) just as the signal comes back, its send leaves, and the
// browser's "online" gives that send up and sends again (decision 0120). Here
// the woken send is held until after "online", then let through, so the
// server gets the same sign-in twice, every run: stored once, and in order.
test('woken just as the signal comes back: the kept sign-in may go twice, the site stores it once, in order', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phrace-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await signOut(page, 'en');
  await noSignal(context);
  await page.goto(site.qrPath);
  await secondVisit(page, 'en');
  await signOut(page, 'en');
  const ids = await keptIds(page);
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  // The first send of the sign-in, the one the wake-up makes, is held on its way.
  let woken: Route | undefined;
  const leftOnWake = new Promise<void>((resolve) => {
    void context.route('**/api/entry/*/offline-visits', (route) => {
      if (woken) return route.fallback();
      woken = route;
      resolve();
    });
  });
  const sends = await watchSends(context);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await leftOnWake;
  const late = { url: woken?.request().url() ?? '', body: woken?.request().postData() ?? '' };
  // The browser says the signal is back while it is on its way: given up, sent again.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await woken?.abort('internetdisconnected').catch(() => undefined);
  await expect.poll(() => waitingOnPhone(page)).toEqual([]);
  // The given-up send reaches the site after all, late, as it can on weak Wi-Fi.
  const replay = await page.request.post(late.url, {
    headers: {
      'content-type': 'application/json',
      origin: new URL(info.project.use.baseURL ?? '').origin,
    },
    data: late.body,
  });
  expect(replay.status()).toBe(200);
  // Answered from what the site stored: the same visit, not a second one.
  expect(
    ((await replay.json()) as { results: { clientId: string; outcome?: string }[] }).results,
  ).toEqual([expect.objectContaining({ clientId: ids.clientId, outcome: 'signed_in' })]);
  // Twice from the phone, by the same id, and once more late; once at the site.
  expect(sends.filter((s) => s.what === 'sign-in').length).toBeGreaterThanOrEqual(2);
  inOrder(sends, ids);
  await storedOnce(page);
});

test('a stop answer with no signal: the stop screen from the kept rules, the refusal sent later without the answer', async ({
  page,
  context,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phstop-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await signOut(page, 'en');

  await noSignal(context);
  await page.goto(site.qrPath);
  await expect(
    page.getByRole('heading', { name: m['welcome.title'].replace('{name}', 'Ana') }),
  ).toBeVisible();
  for (const q of guest.questions) {
    if (q.type === 'yes_no' && q.allowedAnswer)
      await page
        .getByRole('group', { name: q.label.en })
        .getByRole('radio', {
          name: q.allowedAnswer === 'yes' ? m['questions.no'] : m['questions.yes'],
        })
        .check();
    else if (!q.showIf) await answer(page, q, 'en');
  }
  await noAnswerKept(page);
  await page.getByRole('button', { name: m['welcome.signIn'] }).click();
  // The stop ends the sign-in at the questions (decision 0091), from the kept rules.
  await expect(page.getByRole('heading', { name: m['blocked.title'] })).toBeVisible();
  await expect(page.getByLabel(m['agreement.typedOnly'])).toHaveCount(0);
  // Only "stopped" is kept, with the name, as a refusal online is recorded.
  await noAnswerKept(page);
  const [kept] = (await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('entrisa:kiosk:queue:'))
      .flatMap((k) => JSON.parse(localStorage.getItem(k) ?? '[]') as unknown[]),
  )) as {
    request: { screening: string; answers: object; signatures: unknown[]; passToken: string };
  }[];
  expect(kept?.request).toMatchObject({ screening: 'stopped', answers: {}, signatures: [] });
  // Only "stopped": never which question, and nothing beyond the name and contact.
  const allowed = [
    'answers',
    'clientId',
    'hostId',
    'hostName',
    'language',
    'passToken',
    'person',
    'recordedAt',
    'screening',
    'signatures',
    'visitorTypeId',
  ];
  expect(Object.keys(kept?.request ?? {}).filter((key) => !allowed.includes(key))).toEqual([]);

  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => waitingOnPhone(page)).toEqual([]);
  const refusals = (await (await page.request.get('/api/staff/refusals')).json()) as {
    visitorName: string;
  }[];
  expect(refusals.map((r) => r.visitorName)).toEqual(['Ana Phone']);
  await noAnswerKept(page);
});

test('the phone’s data cleared before sending (as Safari may): the pass page says it was not sent', async ({
  page,
  context,
}, info) => {
  const p = PHONE.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phclear-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await signOut(page, 'en');
  await noSignal(context);
  await page.goto(site.qrPath);
  await secondVisit(page, 'en');
  await expect(page.getByTestId('phone-waiting')).toContainText(p['phone.waiting.signIn']);
  expect(new URL(page.url()).search).toBe('?kept=in');

  // Everything this site kept on the phone is gone, as when Safari clears it.
  const clear = () =>
    page.evaluate(async () => {
      localStorage.clear();
      sessionStorage.clear();
      for (const db of await indexedDB.databases()) if (db.name) indexedDB.deleteDatabase(db.name);
      for (const name of await caches.keys()) await caches.delete(name);
    });
  await clear();

  // Still no signal: the phone cannot know whether it was sent, and says so.
  await page.reload();
  const notSent = page.getByTestId('phone-not-sent');
  await expect(notSent).toHaveText(p['phone.notSent.unknown']);
  await screenIsSound(page);
  await shot(page, 'phone-offline-not-sent-unknown-en');

  // Signal: the site does not have it. Said plainly, with Sign in again.
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await page.reload();
  await expect(notSent).toHaveText(p['phone.notSent.signIn.cleared']);
  await expect(page.getByRole('heading', { name: p['phone.notSent.title'] })).toBeVisible();
  await screenIsSound(page);
  await targetsFitTheDevice(page);
  await shot(page, 'phone-offline-not-sent-en');
  await page.getByRole('button', { name: p['phone.signInAgain'] }).click();
  await expect(page.getByRole('button', { name: guest.name.en })).toBeVisible();
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: a sign-out lost the same way: the pass says it was not sent and the visitor is still signed in`, async ({
    page,
    context,
  }, info) => {
    const m = CATALOG[language];
    const p = PHONE[language];
    await useLanguage(page, language);
    const site = await signUpSiteByRequest(page, `phclout-${language}-${info.project.name}`);
    await firstVisit(page, site.qrPath, language);
    // Leaving with no signal: kept on the phone.
    await noSignal(context);
    await signOut(page, language);
    await expect(page.getByTestId('phone-waiting')).toContainText(p['phone.waiting.signOut']);
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await page.reload();
    await expect(page.getByTestId('phone-not-sent')).toHaveText(p['phone.notSent.signOut.cleared']);
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `phone-offline-not-sent-signout-${language}`);
    // Signing out again works, with signal.
    await signOut(page, language);
    await expect(page.getByTestId('phone-not-sent')).toHaveCount(0);
  });
}

const SEVEN_DAYS_AND_A_MINUTE = 7 * 86_400_000 + 60_000;

/** The "Not sent" page: its one heading, the message on the page, Sign in again. */
async function notSentPage(page: Page, language: Language, message: string) {
  const p = PHONE[language];
  await expect(page.getByRole('heading', { name: p['phone.notSent.title'] })).toBeVisible();
  // One heading: not a banner saying it again above the page.
  await expect(page.getByText(p['phone.notSent.title'], { exact: true })).toHaveCount(1);
  const body = page.getByRole('main').getByTestId('phone-not-sent');
  await expect(body).toContainText(message.split('{time}')[0] ?? '');
  await expect(body).toContainText((message.split(/\{\w+\}/).at(-1) ?? '').trim());
  await expect(page.getByRole('button', { name: p['phone.signInAgain'] })).toBeVisible();
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: a sign-in that waited 7 days and a minute is deleted unsent, and the page says so`, async ({
    page,
    context,
  }, info) => {
    const p = PHONE[language];
    await useLanguage(page, language);
    const site = await signUpSiteByRequest(page, `phexp-${language}-${info.project.name}`);
    await countKeptReads(page);
    // The phone's clock, at the real time, before its first page. Set for the
    // first time on an open page, Playwright's clock reads 0 (1970) until the
    // time is set, and a send on its way then (sent "before it was made") is
    // one the site refuses: "could not accept it", never this test's 7 days.
    await page.clock.install();
    await firstVisit(page, site.qrPath, language);
    await signOut(page, language);
    await noSignal(context);
    await page.goto(site.qrPath);
    await secondVisit(page, language);
    const [k] = await keptSignIns(page);
    // Still no signal 7 days and a minute later, by the phone's clock: opened
    // again. Only the phone's own 7 days can end it, and its cleanup is done.
    await page.clock.setSystemTime(Date.now() + SEVEN_DAYS_AND_A_MINUTE);
    await page.reload();
    await settled(page);
    await notSentPage(page, language, p['phone.notSent.signIn.expired']);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `phone-offline-not-sent-expired-${language}`);
    // Nothing of it is left, and nothing reached the site.
    const kept = await everythingKept(page);
    expect(kept).not.toContain(k?.request.clientId ?? 'none');
    expect(kept).not.toContain(k?.request.passToken ?? 'none');
    expect(kept).not.toContain('Ana Phone');
    // The signal back: nothing is left to send, nothing reaches the site, the note stays.
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await settled(page);
    await notSentPage(page, language, p['phone.notSent.signIn.expired']);
    expect((await visitsSheet(page)).rows).toHaveLength(1);
    // Sign in again: the form, and the note is gone.
    await page.getByRole('button', { name: p['phone.signInAgain'] }).click();
    await expect(
      page.getByRole('heading', {
        name: CATALOG[language]['welcome.title'].replace('{name}', 'Ana'),
      }),
    ).toBeVisible();
    await expect(page.getByTestId('phone-not-sent')).toHaveCount(0);
  });
}

test('a sign-in the site refused is deleted at 7 days and a minute all the same, with nothing left of it', async ({
  page,
  context,
}, info) => {
  const p = PHONE.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phrefused-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await signOut(page, 'en');
  await noSignal(context);
  await page.goto(site.qrPath);
  await secondVisit(page, 'en');
  // Signed out too, with no signal: both kept.
  await signOut(page, 'en');
  // The kept sign-in's wording hash is wrong (it could not have come from the
  // form): the site refuses it when the signal is back, and the phone keeps it, marked.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((x) => x.startsWith('entrisa:kiosk:queue:')) ?? '';
    const list = JSON.parse(localStorage.getItem(key) ?? '[]') as {
      request: { signatures: { contentHash: string }[] };
    }[];
    for (const s of list[0]?.request.signatures ?? []) s.contentHash = '0'.repeat(64);
    localStorage.setItem(key, JSON.stringify(list));
  });
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await keptSignIns(page))[0]?.refused).toBe('invalid_request');
  await expect(page.getByTestId('phone-not-sent')).toContainText(
    p['phone.notSent.signIn.refused'].split('{time}')[1]?.trim().slice(0, 30) ?? '',
  );
  const [k] = await keptSignIns(page);
  // 7 days and a minute later by the phone's clock, opened again.
  await page.clock.setSystemTime(Date.now() + SEVEN_DAYS_AND_A_MINUTE);
  await page.reload();
  await notSentPage(page, 'en', p['phone.notSent.signIn.refused']);
  const kept = await everythingKept(page);
  expect(kept).not.toContain(k?.request.clientId ?? 'none');
  expect(kept).not.toContain(k?.request.passToken ?? 'none');
  expect(kept).not.toContain('Ana Phone');
  expect(await waitingOnPhone(page)).toEqual([]);
  expect((await visitsSheet(page)).rows).toHaveLength(1);
});

test('a sign-out kept on the phone is deleted at 7 days and a minute, with its pass, and the page says so', async ({
  page,
  context,
}, info) => {
  const p = PHONE.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phoutexp-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  const passToken = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  // Leaving with no signal, and none for 7 days and a minute.
  await noSignal(context);
  await signOut(page, 'en');
  await page.clock.setSystemTime(Date.now() + SEVEN_DAYS_AND_A_MINUTE);
  await page.reload();
  await expect(page.getByTestId('phone-not-sent')).toContainText(
    p['phone.notSent.signOut.expired'].split('{time}')[0] ?? '',
  );
  const kept = await everythingKept(page);
  expect(kept).not.toContain(passToken);
  expect(kept).not.toContain('Ana Phone');
  expect(await waitingOnPhone(page)).toEqual([]);
});

/** What the phone keeps as given up unsent, as stored: what and why. */
const unsentOnPhone = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('entrisa:phone:unsent:'))
      .flatMap(
        (k) => JSON.parse(localStorage.getItem(k) ?? '[]') as { what: string; why: string }[],
      )
      .map((u) => `${u.what} ${u.why}`),
  );

/**
 * Waits until every IndexedDB write the phone queued before now has finished
 * and the code waiting on it has run: two writes of its own on the kept files'
 * store, which IndexedDB runs after every earlier one.
 */
const filesSettled = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 2; i++) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open('entrisa-kiosk', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => {
          resolve(r.result);
        };
        r.onerror = () => {
          reject(new Error('open'));
        };
      });
      await new Promise<void>((resolve) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').delete('none');
        tx.oncomplete = () => {
          resolve();
        };
      });
      db.close();
    }
  });

test('focus, pageshow and visibilitychange at once: each expired sign-in is said once (decision 0128)', async ({
  page,
  context,
}, info) => {
  const p = PHONE.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phwake-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await signOut(page, 'en');
  await noSignal(context);
  await page.goto(site.qrPath);
  await secondVisit(page, 'en');
  // A second sign-in kept from an earlier day with no signal: two waiting.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((x) => x.startsWith('entrisa:kiosk:queue:')) ?? '';
    const list = JSON.parse(localStorage.getItem(key) ?? '[]') as {
      request: { clientId: string; passToken: string; recordedAt: string };
    }[];
    const first = list[0];
    if (!first) throw new Error('nothing kept');
    const earlier = structuredClone(first);
    earlier.request.clientId = crypto.randomUUID();
    earlier.request.passToken = `${first.request.passToken.slice(0, -4)}AAAA`;
    earlier.request.recordedAt = new Date(
      Date.parse(first.request.recordedAt) - 60_000,
    ).toISOString();
    localStorage.setItem(key, JSON.stringify([earlier, first]));
  });
  expect(await keptSignIns(page)).toHaveLength(2);
  // 7 days and a minute later, the phone is picked up again: the browser says
  // focus, pageshow and visibilitychange together, as a phone does on waking.
  await page.clock.setSystemTime(Date.now() + SEVEN_DAYS_AND_A_MINUTE);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => keptSignIns(page)).toEqual([]);
  await filesSettled(page);
  // Each of the two said once: no line twice.
  expect(await unsentOnPhone(page)).toEqual(['signIn expired', 'signIn expired']);
  const lines = page
    .getByTestId('phone-not-sent')
    .getByText(p['phone.notSent.signIn.expired'].split('{time}')[0] ?? '');
  await expect(lines).toHaveCount(2);
});

test('a kept sign-in the site says is past 7 days is said on the phone, not dropped silently (decision 0094)', async ({
  page,
  context,
}, info) => {
  const p = PHONE.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phsrvexp-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  const firstPass = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  await signOut(page, 'en');
  await noSignal(context);
  await page.goto(site.qrPath);
  await secondVisit(page, 'en');
  // Signed out too, with no signal: a sign-in and its sign-out kept.
  await signOut(page, 'en');
  // Kept just under 7 days by the phone's clock; by the time it reaches the
  // site it is past them (its answer: offline_expired).
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.route('**/api/entry/*/offline-visits', async (route) => {
    const body = route.request().postDataJSON() as { signIns: { clientId: string }[] };
    await route.fulfill({
      json: {
        results: body.signIns.map((s) => ({
          clientId: s.clientId,
          error: { code: 'offline_expired', message: 'This was kept for more than 7 days' },
        })),
      },
    });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => waitingOnPhone(page)).toEqual([]);
  // Said once, as the phone's own 7 days are: the sign-in, and nothing for its sign-out.
  await expect.poll(() => unsentOnPhone(page)).toEqual(['signIn expired']);
  const notSent = page.getByTestId('phone-not-sent').first();
  await expect(notSent).toContainText(p['phone.notSent.signIn.expired'].split('{time}')[0] ?? '');
  await expect(notSent).not.toContainText(
    p['phone.notSent.signOut.expired'].split('{time}')[0] ?? '',
  );
  await screenIsSound(page);
  // Nothing of it is left on the phone. The first visit's pass, signed out
  // with signal, is kept with its sign-out time for 24 hours (decision 0130):
  // that copy, and only that one, may still name the visitor.
  const copy = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('entrisa:phone:pass:'));
    return key ? { key, value: localStorage.getItem(key) ?? '' } : null;
  });
  if (copy) {
    const held = JSON.parse(copy.value) as {
      passToken: string;
      pass: { signedOutAt: string | null };
    };
    expect(held.passToken).toBe(firstPass);
    expect(held.pass.signedOutAt).not.toBeNull();
  }
  const kept = await everythingKept(page);
  expect(copy ? kept.replace(`${copy.key}=${copy.value}`, '') : kept).not.toContain('Ana Phone');
});

test('the storage check finds an answer kept inside the kept form and one kept beside it', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phcheck-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await expectNoScreeningKept(page, ALL_QUESTIONS);
  // One answer inside the kept form: found.
  const form = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('entrisa:kiosk:config:')) ?? '';
    const before = localStorage.getItem(key) ?? '{}';
    const kept = JSON.parse(before) as Record<string, unknown>;
    localStorage.setItem(key, JSON.stringify({ ...kept, last: { illness: 'no' } }));
    return { key, before };
  });
  await expect(expectNoScreeningKept(page, ALL_QUESTIONS)).rejects.toThrow(
    /is not the served form/,
  );
  // The form as served again, and one answer beside it: found.
  await page.evaluate(({ key, before }) => {
    localStorage.setItem(key, before);
    localStorage.setItem('somewhere', JSON.stringify({ illness: 'no' }));
  }, form);
  await expect(expectNoScreeningKept(page, ALL_QUESTIONS)).rejects.toThrow(
    /somewhere names the question illness/,
  );
});

test.describe('with its pages kept by the service worker', () => {
  test.use({ serviceWorkers: 'allow' });
  test('the poster scanned again with no network at all: the second visit and the sign-out, kept and sent', async ({
    page,
    context,
    browserName,
  }, info) => {
    // WebKit cannot open a page with the network off under Playwright (as decisions 0071, 0090).
    test.skip(browserName === 'webkit', 'WebKit cannot load a page offline under Playwright');
    const m = CATALOG.en;
    await useLanguage(page, 'en');
    const site = await signUpSiteByRequest(page, `phsw-${info.project.name}`);
    await firstVisit(page, site.qrPath, 'en');
    // The worker, and every screen of a second visit and a sign-out, kept.
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const files = await caches.open('entrisa-entry-files');
          return (await files.keys()).map((r) => new URL(r.url).pathname.split('/').pop() ?? '');
        }),
      )
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^WelcomeBack-/),
          expect.stringMatching(/^PassPage-/),
          expect.stringMatching(/^PhoneOffline-/),
          expect.stringMatching(/^AgreementStep-/),
        ]),
      );
    await signOut(page, 'en');

    await context.setOffline(true);
    await page.goto(site.qrPath);
    await secondVisit(page, 'en');
    await expect(page.getByTestId('phone-waiting')).toContainText(PHONE.en['phone.waiting.signIn']);
    await page.reload();
    await expect(page.getByTestId('pass-card')).toContainText('Ana Phone');
    await signOut(page, 'en');
    await expect(page.getByTestId('phone-waiting')).toContainText(
      PHONE.en['phone.waiting.signOut'],
    );
    // The worker keeps the page's files and never an answer of the API.
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys())
        for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
      return urls;
    });
    expect(cached.filter((u) => u.startsWith('/api/'))).toEqual([]);
    expect(
      cached.every(
        (u) => u === '/e/' || /^\/(assets|brand)\//.test(u) || /^\/entry-early-v\d+\.js$/.test(u),
      ),
    ).toBe(true);
    await noAnswerKept(page);
    expect(await everythingKept(page)).not.toContain('"illness":');

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => waitingOnPhone(page)).toEqual([]);
    await expect(page.getByRole('heading', { name: m['pass.signedOut'] })).toBeVisible();
    const sheet = await visitsSheet(page);
    expect(sheet.rows).toHaveLength(2);
  });
});

// The same with no page load while offline, so it runs in WebKit too
// (e2e/offline-worker.ts): the poster's page and the pass are opened again in
// the app, where the test above opens them with the network off.
test.describe('with its pages kept by the service worker, and no page load with no signal', () => {
  test.use({ serviceWorkers: 'allow' });
  test('the second visit and the sign-out with no network at all: served by the worker, kept and sent', async ({
    page,
    context,
    browserName,
  }, info) => {
    const m = CATALOG.en;
    await useLanguage(page, 'en');
    const site = await signUpSiteByRequest(page, `phswnr-${info.project.name}`);
    await firstVisit(page, site.qrPath, 'en');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    // Controlled from here on: the pass opened again, with signal, through the worker.
    const passPath = new URL(page.url()).pathname;
    await page.reload();
    await expect(page.getByTestId('pass-card')).toContainText('Ana Phone');
    await workerKeepsThePage(page, ENTRY_WORKER);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const files = await caches.open('entrisa-entry-files');
          return (await files.keys()).map((r) => new URL(r.url).pathname.split('/').pop() ?? '');
        }),
      )
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^WelcomeBack-/),
          expect.stringMatching(/^PhoneOffline-/),
          expect.stringMatching(/^AgreementStep-/),
        ]),
      );
    await signOut(page, 'en');
    const webkit = browserName === 'webkit';
    if (webkit) {
      // With signal, the poster's page once in the app, so its code is loaded.
      await openInApp(page, site.qrPath);
      await expect(
        page.getByRole('heading', { name: m['welcome.title'].replace('{name}', 'Ana') }),
      ).toBeVisible();
      await openInApp(page, passPath);
      await expect(page.getByRole('heading', { name: m['pass.signedOut'] })).toBeVisible();
    }

    await context.setOffline(true);
    await expectServedWithNoNetwork(page, ENTRY_WORKER);
    // The poster's page again, opened in the app: the second visit from the kept form.
    await openInApp(page, site.qrPath);
    if (webkit) {
      // The app fetches a screen's file before each import (retryable-import.ts),
      // and Playwright's WebKit fails every page request with the network off,
      // even where the worker holds the file (Safari and Chromium take it from
      // the worker). So in WebKit the check ends at the kept form opening; the
      // sign-in and sign-out with no network run in Chromium, here and above.
      await expect(
        page.getByRole('heading', { name: m['welcome.title'].replace('{name}', 'Ana') }),
      ).toBeVisible();
      test.info().annotations.push({
        type: 'webkit',
        description: 'ends at the kept form: Playwright WebKit fails page requests offline',
      });
      return;
    }
    await secondVisit(page, 'en');
    await expect(page.getByTestId('phone-waiting')).toContainText(PHONE.en['phone.waiting.signIn']);
    // The pass opened again in the app: from what the phone kept.
    const keptPass = new URL(page.url());
    expect(keptPass.pathname).not.toBe(passPath);
    await openInApp(page, site.qrPath);
    await openInApp(page, keptPass.pathname + keptPass.search);
    await expect(page.getByTestId('pass-card')).toContainText('Ana Phone');
    await signOut(page, 'en');
    await expect(page.getByTestId('phone-waiting')).toContainText(
      PHONE.en['phone.waiting.signOut'],
    );
    // The worker keeps the page's files and never an answer of the API.
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys())
        for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
      return urls;
    });
    expect(cached.filter((u) => u.startsWith('/api/'))).toEqual([]);
    expect(
      cached.every(
        (u) => u === '/e/' || /^\/(assets|brand)\//.test(u) || /^\/entry-early-v\d+\.js$/.test(u),
      ),
    ).toBe(true);
    await noAnswerKept(page);
    expect(await everythingKept(page)).not.toContain('"illness":');

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => waitingOnPhone(page)).toEqual([]);
    await expect(page.getByRole('heading', { name: m['pass.signedOut'] })).toBeVisible();
    const sheet = await visitsSheet(page);
    expect(sheet.rows).toHaveLength(2);
  });
});

test('a sign-in with no answer in 8 seconds is kept on the phone, and a late answer makes it the site’s', async ({
  page,
  context,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `ph8s-${info.project.name}`);
  await page.clock.install();
  await page.goto(site.qrPath);
  await page.getByRole('button', { name: guest.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Ana');
  await page.getByLabel(m['details.lastName']).fill('Phone');
  await fillContact(page, 'en');
  await answerAll(page, guest.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  // The form is kept (the phone's offline part has arrived) before the last tap.
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage).some((k) => k.startsWith('entrisa:kiosk:config:')),
      ),
    )
    .toBe(true);
  const held: Route[] = [];
  await context.route('**/api/entry/*/visits', (route) => {
    held.push(route);
  });
  // The kept copy is sent at once through its own address: no signal there
  // either, until the test has seen it waiting.
  const noSignalForKept = (route: Route) => route.abort('internetdisconnected');
  await context.route('**/api/entry/*/offline-visits', noSignalForKept);
  await page.getByLabel(m['agreement.typedOnly']).check();
  await page.getByRole('button', { name: m['agreement.sign'] }).click();
  await page.getByLabel(m['agreement.typedOnly']).check();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await page.getByRole('button', { name: m['agreement.sign'] }).click({ force: true });
  await expect.poll(() => held.length).toBe(1);
  await page.clock.runFor(8_100);
  await page.clock.resume();
  // Kept, with its own pass: "Not sent yet", never the paper-sheet notice.
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect(page.getByTestId('phone-waiting')).toContainText(PHONE.en['phone.waiting.signIn']);
  await expect(page.getByTestId('send-fallback')).toHaveCount(0);
  // The held sign-in reaches the site after all: the kept copy goes, one visit.
  await context.unroute('**/api/entry/*/offline-visits', noSignalForKept);
  for (const r of held) await r.continue();
  await expect.poll(() => waitingOnPhone(page)).toEqual([]);
  await expect(page.getByTestId('phone-waiting')).toHaveCount(0);
  expect((await visitsSheet(page)).rows).toHaveLength(1);
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: a site with a safety video: with no signal the phone skips it and says to see the front desk`, async ({
    page,
    context,
  }, info) => {
    const p = PHONE[language];
    await useLanguage(page, language);
    const site = await signUpSiteByRequest(page, `phvideo-${language}-${info.project.name}`);
    await firstVisit(page, site.qrPath, language);
    await signOut(page, language);
    // The site adds its safety video (decision 0089); the phone opens the link
    // once with signal, so its kept form has it.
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
    await page.goto(site.qrPath);
    await expect
      .poll(() =>
        page.evaluate(() =>
          Object.keys(localStorage).some(
            (k) =>
              k.startsWith('entrisa:kiosk:config:') &&
              (localStorage.getItem(k) ?? '').includes('"safetyVideo":{'),
          ),
        ),
      )
      .toBe(true);

    await noSignal(context);
    await page.goto(site.qrPath);
    await secondVisit(page, language);
    await expect(page.locator('video')).toHaveCount(0);
    await expect(page.getByTestId('phone-video-missed')).toHaveText(p['phone.video.missed']);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `phone-offline-video-${language}`);

    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => waitingOnPhone(page)).toEqual([]);
    await expect(page.getByTestId('phone-video-missed')).toHaveCount(0);
    expect((await visitsSheet(page)).rows).toHaveLength(2);
  });
}

/** The pass this phone keeps for the link (decisions 0094, 0130), if any. */
const passKept = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('entrisa:phone:pass:')));
/** The sign-out time kept with that pass: set once the phone knows the visit ended (decision 0130). */
const keptSignedOutAt = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('entrisa:phone:pass:'));
    const copy = key
      ? (JSON.parse(localStorage.getItem(key) ?? 'null') as {
          pass: { signedOutAt: string | null };
        } | null)
      : null;
    return copy?.pass.signedOutAt ?? null;
  });
const DAY_AND_A_MINUTE = 24 * 3_600_000 + 60_000;

test('the kept pass is kept with the site’s sign-out time once the visitor’s own sign-out is sent, and goes 24 hours after it', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phpass-out-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await expect.poll(() => passKept(page)).toHaveLength(1);
  // Signed out with no signal: the pass stays until the sign-out is sent.
  await noSignal(context);
  await signOut(page, 'en');
  expect(await passKept(page)).toHaveLength(1);
  // Sent from the check-in page, not the pass: only the sending can delete it.
  await page.goto(site.qrPath);
  await expect(
    page.getByRole('heading', { name: CATALOG.en['welcome.title'].replace('{name}', 'Ana') }),
  ).toBeVisible();
  expect(await passKept(page)).toHaveLength(1);
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => waitingOnPhone(page)).toEqual([]);
  // Sent: kept, signed out, with the site's time (decision 0130).
  await expect.poll(() => keptSignedOutAt(page)).not.toBeNull();
  const out = new Date((await keptSignedOutAt(page)) ?? 0).getTime();
  await page.clock.setSystemTime(out + DAY_AND_A_MINUTE);
  await page.reload();
  await expect.poll(() => passKept(page)).toEqual([]);
  expect(await everythingKept(page)).not.toContain('Ana Phone');
});

// The send under way either fails once the signal is back, or is never answered
// at all, as on weak Wi-Fi: given up when the browser says so (decision 0120).
for (const kept of ['sign-in', 'sign-out'] as const)
  for (const late of ['fails', 'never answered'] as const)
    test(`the signal back while a kept ${kept} is on its way${late === 'fails' ? '' : ' and is never answered'}: sent again at once, not 15 seconds later`, async ({
      page,
      context,
    }, info) => {
      await useLanguage(page, 'en');
      const site = await signUpSiteByRequest(
        page,
        `phmid-${kept}-${late === 'fails' ? '' : 'hang-'}${info.project.name}`,
      );
      await firstVisit(page, site.qrPath, 'en');
      await expect.poll(() => passKept(page)).toHaveLength(1);
      if (kept === 'sign-in') {
        // Signed out with signal; the next visit with none.
        await signOut(page, 'en');
        await noSignal(context);
        await page.goto(site.qrPath);
        await secondVisit(page, 'en');
      } else {
        await noSignal(context);
        await signOut(page, 'en');
      }
      // The page opens with no signal and tries to send what is kept: held on its way.
      let held: Route | undefined;
      const onItsWay = new Promise<void>((resolve) => {
        void context.route(
          kept === 'sign-in'
            ? '**/api/entry/*/offline-visits'
            : '**/api/entry/*/passes/*/offline-sign-out',
          (route) => {
            if (held) return route.continue();
            held = route;
            resolve();
          },
        );
      });
      await page.goto(site.qrPath);
      await onItsWay;
      // The signal comes back while it is on its way. Everything before the
      // send is the phone's own storage, so once the page's tasks have run, the
      // browser's "online" has reached the send already under way.
      await context.unroute('**/api/**');
      await page.evaluate(async () => {
        window.dispatchEvent(new Event('online'));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      // That send had left before the signal came back: it fails, or never ends.
      if (late === 'fails') await held?.abort('internetdisconnected');
      // Sent again at once (the next retry would be 15 seconds away).
      await expect.poll(() => waitingOnPhone(page), { timeout: 5_000 }).toEqual([]);
      // Sent: the copy now holds the site's sign-out time (decision 0130).
      if (kept === 'sign-out')
        await expect.poll(() => keptSignedOutAt(page), { timeout: 5_000 }).not.toBeNull();
      await context.unrouteAll({ behavior: 'ignoreErrors' });
    });

test('the kept pass is kept with the time once the phone hears staff signed the visit out, and goes 24 hours after it', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phpass-staff-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await expect.poll(() => passKept(page)).toHaveLength(1);
  // The phone has no signal; staff sign the visit out meanwhile.
  await noSignal(context);
  const origin = new URL(info.project.use.baseURL ?? '').origin;
  const [visit] = (await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[];
  const out = await page.request.post(`/api/staff/visits/${visit?.id ?? ''}/sign-out`, {
    headers: { origin },
    data: {},
  });
  expect(out.status(), await out.text()).toBe(200);
  // Still nothing heard: still kept, to show and sign out with.
  await page.reload();
  await expect(page.getByTestId('pass-card')).toContainText('Ana Phone');
  expect(await passKept(page)).toHaveLength(1);
  // The phone reconnects and opens the poster: the pass check hears it ended.
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await page.goto(site.qrPath);
  await expect(
    page.getByRole('heading', { name: CATALOG.en['welcome.title'].replace('{name}', 'Ana') }),
  ).toBeVisible();
  await expect.poll(() => keptSignedOutAt(page)).not.toBeNull();
  const signedOut = new Date((await keptSignedOutAt(page)) ?? 0).getTime();
  await page.clock.setSystemTime(signedOut + DAY_AND_A_MINUTE);
  await page.reload();
  await expect.poll(() => passKept(page)).toEqual([]);
  expect(await everythingKept(page)).not.toContain('Ana Phone');
});

test('the kept pass is deleted 7 days and a minute after sign-in with no sign-out at all', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phpass-7d-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  await expect.poll(() => passKept(page)).toHaveLength(1);
  // No signal for 7 days and a minute: the page opens, and the cleanup runs without sending.
  await noSignal(context);
  await page.clock.setSystemTime(Date.now() + SEVEN_DAYS_AND_A_MINUTE);
  await page.reload();
  await expect.poll(() => passKept(page)).toEqual([]);
  expect(await everythingKept(page)).not.toContain('Ana Phone');
});

test('a kept sign-out past 7 days is deleted with no signal while a younger sign-in still waits', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phold-out-${info.project.name}`);
  await firstVisit(page, site.qrPath, 'en');
  const first = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  // Signed out with no signal (kept), then signed in again with none (kept too).
  await noSignal(context);
  await signOut(page, 'en');
  await page.goto(site.qrPath);
  await secondVisit(page, 'en');
  // The sign-out is 8 days old by the phone's clock; the sign-in is new.
  await page.evaluate((pass) => {
    const key =
      Object.keys(localStorage).find((k) => k.startsWith('entrisa:phone:signouts:')) ?? '';
    const list = JSON.parse(localStorage.getItem(key) ?? '[]') as {
      passToken: string;
      recordedAt: string;
    }[];
    for (const o of list)
      if (o.passToken === pass) o.recordedAt = new Date(Date.now() - 8 * 86_400_000).toISOString();
    localStorage.setItem(key, JSON.stringify(list));
  }, first);
  // Still no signal: the page opens, the sign-in cannot be sent, the old sign-out goes all the same.
  await page.reload();
  await expect.poll(() => everythingKept(page)).not.toContain(first);
  expect(await keptSignIns(page)).toHaveLength(1);
  await expect(page.getByTestId('phone-not-sent')).toContainText(
    PHONE.en['phone.notSent.signOut.expired'].split('{time}')[0] ?? '',
  );
});

/**
 * Counts the phone's reads of what it keeps (entrisa:kiosk:* and
 * entrisa:phone:*), from before the app starts: the work a timer would do.
 */
async function countKeptReads(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { keptReads: number };
    w.keptReads = 0;
    (window as unknown as { phoneReads: number }).phoneReads = 0;
    const get = Object.getOwnPropertyDescriptor(Storage.prototype, 'getItem')?.value as (
      this: Storage,
      key: string,
    ) => string | null;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (key.startsWith('entrisa:kiosk:') || key.startsWith('entrisa:phone:')) w.keptReads++;
      if (key.startsWith('entrisa:phone:'))
        (window as unknown as { phoneReads: number }).phoneReads++;
      return get.call(this, key);
    };
  });
}
const keptReads = (page: Page) =>
  page.evaluate(() => (window as unknown as { keptReads: number }).keptReads);
/**
 * Waits until the phone's offline code is running and its page-open pass is
 * done: it has read what it keeps, and the reads stop changing across a
 * second of the page's clock.
 */
async function settled(page: Page) {
  // The phone's own code has read what it keeps at least once.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { phoneReads: number }).phoneReads))
    .toBeGreaterThan(0);
  await expect
    .poll(async () => {
      const before = await keptReads(page);
      await page.clock.runFor(1_000);
      return (await keptReads(page)) - before;
    })
    .toBe(0);
}
const resetKeptReads = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { keptReads: number }).keptReads = 0;
  });

test('with nothing waiting, an open page does no work every 2 or 15 seconds, only the 15-minute cleanup', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phidle-${info.project.name}`);
  await countKeptReads(page);
  await page.clock.install();
  await firstVisit(page, site.qrPath, 'en');
  await expect.poll(() => passKept(page)).toHaveLength(1);
  // The pass page, open, nothing waiting: once its page-open pass is done, a
  // minute of its clock.
  await settled(page);
  await resetKeptReads(page);
  await page.clock.runFor(60_000);
  expect(await keptReads(page)).toBe(0);
  // The check-in page ("You're signed in here"), open, nothing waiting: the same.
  await page.goto(site.qrPath);
  await expect(
    page.getByRole('heading', { name: CATALOG.en['entry.alreadySignedIn'] }),
  ).toBeVisible();
  await settled(page);
  await resetKeptReads(page);
  await page.clock.runFor(60_000);
  expect(await keptReads(page)).toBe(0);
  // Within 15 minutes the slow cleanup runs.
  await page.clock.runFor(15 * 60_000);
  expect(await keptReads(page)).toBeGreaterThan(0);
});

test('a pass page left open past 7 days with nothing waiting deletes the expired pass within 15 minutes', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `phidle7d-${info.project.name}`);
  await countKeptReads(page);
  await page.clock.install();
  await firstVisit(page, site.qrPath, 'en');
  await expect.poll(() => passKept(page)).toHaveLength(1);
  // Ten minutes short of 7 days, the page still open and never touched: kept.
  await page.clock.fastForward(7 * 86_400_000 - 10 * 60_000);
  // The cleanup the jump set off has ended, so its next 15-minute timer is set
  // from this time, not from a later one inside the 15 minutes below.
  await settled(page);
  expect(await passKept(page)).toHaveLength(1);
  // The 7 days pass; within 15 minutes of that, it is gone.
  await page.clock.runFor(15 * 60_000);
  await expect.poll(() => passKept(page)).toEqual([]);
  expect(await everythingKept(page)).not.toContain('Ana Phone');
});
