// A roll call's sends are never waited for without end, and an answer that is
// not a refusal never drops what the phone has (decision 0122).
//
// - One send with no answer (weak signal in a parking lot: a request can hang
//   rather than fail) held back every later sync until the page was reloaded.
//   Now it is given up when the browser says the signal is back, or once
//   nothing has moved for 8 seconds, as the kiosk queue's sends are (decision
//   0120), and sent again.
// - A roll call started with no signal was dropped, with every tap, on any
//   answer to its start but "no answer": a sign-in that ended while the phone
//   had no signal (401), a rate limit (429). Now only a refusal drops it.
import type { RollCall, RollCallSummary } from '@app/shared';
import type { BrowserContext, Page, Route, TestInfo } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { emailCount, latestLinkTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
/** How often the roll call syncs on its own (RollCallPage's SYNC_MS). */
const SYNC_MS = 4_000;
/** How long a send may go without moving before it is given up (decision 0120). */
const STALL_MS = 8_000;

const person = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name}\\b`) });
const counted = (n: number, total: number) =>
  m['rollCall.count'].replace('{n}', String(n)).replace('{total}', String(total));
const tally = (page: Page) =>
  page.getByRole('status').filter({
    hasText: new RegExp(`^${m['rollCall.count'].replace(/\{n\}|\{total\}/g, '\\d+')}$`),
  });
const fromSaved = (page: Page) => page.getByText(m['rollCall.fromSaved'].split('{time}')[0] ?? '');
const current = async (page: Page) =>
  (await (await page.request.get('/api/staff/roll-calls/current')).json()) as RollCall | null;
/** Who the server has marked, and by whom. */
const marksOnServer = (page: Page) =>
  expect.poll(async () => (await current(page))?.people.map((p) => [p.visitorName, p.accountedBy]));
const bothMarked = [
  ['Ana Muster', 'Sam Lee'],
  ['Bo Muster', 'Sam Lee'],
];
/** The roll call and its taps, as this phone keeps them (offline.ts), by key. */
const keptOnPhone = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('entrisa:roll-call:') || k.startsWith('rollcall:'))
      .map((k) => k.replace(/:.*/, ''))
      .toSorted(),
  );

/** Two on site, the list kept on the phone, the roll call open with signal. */
async function twoOnSite(page: Page, info: TestInfo, label: string) {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `${label}-${info.project.name}`);
  await driverArrives(page, site.qrPath, 'Ana');
  await driverArrives(page, site.qrPath, 'Bo');
  await page.goto('/app');
  const count = m['onSite.count'].replace('{n}', '2');
  await expect(page.getByRole('status').filter({ hasText: count })).toContainText(count);
  await page.getByRole('link', { name: m['rollCall.start'] }).click();
  await expect(page.getByRole('button', { name: m['rollCall.begin'] })).toBeVisible();
  return site;
}

/** A roll call started with signal; the first mark sent is never answered. */
async function firstMarkHangs(page: Page, context: BrowserContext) {
  await page.getByRole('button', { name: m['rollCall.begin'] }).click();
  await expect(tally(page)).toHaveText(counted(0, 2));
  let marks = 0;
  await context.route('**/api/staff/roll-calls/*/marks', (route) =>
    ++marks === 1 ? new Promise<void>(() => undefined) : route.fallback(),
  );
  await person(page, 'Ana Muster').click();
  await expect.poll(() => marks).toBe(1);
  // Tapped while Ana's send hangs: it waits for that send to end.
  await person(page, 'Bo Muster').click();
  await expect(tally(page)).toHaveText(counted(2, 2));
}

/** Started with no signal, both marked: on this phone only. */
async function startedWithNoSignal(page: Page, context: BrowserContext) {
  await context.setOffline(true);
  await page.getByRole('button', { name: m['rollCall.begin'] }).click();
  await expect(fromSaved(page)).toBeVisible();
  await person(page, 'Ana Muster').click();
  await person(page, 'Bo Muster').click();
  await expect(tally(page)).toHaveText(counted(2, 2));
}

/** Both taps still on screen, the roll call and its taps still on the phone, nothing said dropped. */
async function stillKept(page: Page) {
  await expect(page.getByText(m['rollCall.notKept'])).toBeHidden();
  await expect(fromSaved(page)).toBeVisible();
  await expect(person(page, 'Ana Muster')).toHaveAttribute('aria-pressed', 'true');
  await expect(person(page, 'Bo Muster')).toHaveAttribute('aria-pressed', 'true');
  await expect(tally(page)).toHaveText(counted(2, 2));
  expect(await keptOnPhone(page)).toEqual(['entrisa', 'rollcall']);
}

/** Started with no signal and both marked; the sign-in ends, then the signal is back. */
async function signedOutWithTaps(page: Page, context: BrowserContext) {
  await startedWithNoSignal(page, context);
  await context.clearCookies();
  await context.setOffline(false);
  // The answer is on screen: before this fix, the roll call was dropped and said so.
  const signedOut = page.getByText(m['rollCall.signedOut']);
  await expect(signedOut.or(page.getByText(m['rollCall.notKept']))).toBeVisible();
  await stillKept(page);
  await expect(signedOut).toBeVisible();
}

/** Signs in by the emailed link, from the sign-in page. Nothing is tapped after the link. */
async function signInByEmail(page: Page, email: string) {
  await expect(page.getByRole('heading', { name: m['login.title'] })).toBeVisible();
  const before = emailCount(email);
  await page.getByLabel(m['login.email']).fill(email);
  await page.getByRole('button', { name: m['login.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  await page.goto(await latestLinkTo(email, before));
}

/** Signed in again as the same person: on Roll call at once, and the taps go by themselves. */
async function landsOnRollCallAndSends(page: Page) {
  await expect(page).toHaveURL(/\/app\/roll-call$/);
  await marksOnServer(page).toEqual(bothMarked);
  await expect(page.getByText(m['rollCall.signedOut'])).toBeHidden();
  await oneRecord(page);
  expect(await keptOnPhone(page)).toEqual([]);
}

/** One roll call in the record, both accounted for, finished. */
async function oneRecord(page: Page) {
  await expect(fromSaved(page)).toBeHidden();
  await page.getByRole('button', { name: m['rollCall.finish'] }).click();
  await expect(page.getByText(/· 2 of 2 · started by Sam Lee$/)).toBeVisible();
  const history = (await (
    await page.request.get('/api/staff/roll-calls')
  ).json()) as RollCallSummary[];
  expect(history.map((h) => [h.total, h.accounted])).toEqual([[2, 2]]);
}

test('a mark held with no answer does not hold back later marks once the signal is back', async ({
  page,
  context,
}, info) => {
  await twoOnSite(page, info, 'rchang');
  await firstMarkHangs(page, context);
  // The browser says the signal is back, once; nothing else nudges the phone
  // before the 8 seconds a stalled send is given.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await marksOnServer(page).toEqual(bothMarked);
  await expect(page.getByText(m['rollCall.offline'])).toBeHidden();
});

test('a mark held with no answer is given up after 8 seconds, with no word from the browser', async ({
  page,
  context,
}, info) => {
  // Wi-Fi with no internet: the browser never says "online". The page's clock
  // moves on, so the test does not wait the 8 seconds itself.
  if (!process.env.FAKETIME) await page.clock.install();
  await twoOnSite(page, info, 'rcstall');
  await firstMarkHangs(page, context);
  await page.clock.fastForward(STALL_MS);
  await marksOnServer(page).toEqual(bothMarked);
});

test('a 401 while offline keeps the roll call and its taps, and they send after sign-in', async ({
  page,
  context,
}, info) => {
  const site = await twoOnSite(page, info, 'rc401');
  // The sign-in ends while the phone has no signal.
  await signedOutWithTaps(page, context);
  await screenIsSound(page);
  const again = page.getByRole('link', { name: m['rollCall.signInAgain'] });
  await again.click();
  await expect(page.getByRole('heading', { name: m['login.title'] })).toBeVisible();
  // Opened again before signing in: the app sends them to sign in, and the roll call stays.
  await page.goto('/app/roll-call');
  await expect(page.getByRole('heading', { name: m['login.title'] })).toBeVisible();
  expect(await keptOnPhone(page)).toEqual(['entrisa', 'rollcall']);

  await signInByEmail(page, site.email);
  await landsOnRollCallAndSends(page);
});

test('after a 401, signing in again lands on Roll call and both taps send with no tap from the user', async ({
  page,
  context,
}, info) => {
  const site = await twoOnSite(page, info, 'rcland');
  await signedOutWithTaps(page, context);
  await page.getByRole('link', { name: m['rollCall.signInAgain'] }).click();
  await signInByEmail(page, site.email);
  await landsOnRollCallAndSends(page);
});

test('after a 401, someone else signing in on the phone lands as usual, and the kept roll call is gone', async ({
  page,
  context,
}, info) => {
  await useLanguage(page, 'en');
  // A coworker, invited while signed in; the invitation's link signs them in.
  const email = `pat-${info.project.name}-${String(Date.now())}@example.com`;
  await twoOnSite(page, info, 'rcother');
  await page.goto('/app/setup');
  await page.getByLabel(m['team.name']).fill('Pat Lee');
  await page.getByLabel(m['team.email']).fill(email);
  await page.getByRole('button', { name: m['team.invite'] }).click();
  await expect(page.getByText(m['team.sent'].replace('{email}', email))).toBeVisible();
  await page.goto('/app/roll-call');
  await expect(page.getByRole('button', { name: m['rollCall.begin'] })).toBeVisible();

  await signedOutWithTaps(page, context);
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await expect(page).toHaveURL(/\/app$/);
  expect(await keptOnPhone(page)).toEqual([]);
  // Nothing of Sam's was sent under Pat's name, or at all.
  expect(await current(page)).toBeNull();
});

for (const status of [429, 503] as const) {
  test(`a ${String(status)} to a start made with no signal keeps it, and it is sent again`, async ({
    page,
    context,
  }, info) => {
    if (!process.env.FAKETIME) await page.clock.install();
    await twoOnSite(page, info, `rc${String(status)}`);
    await startedWithNoSignal(page, context);
    let starts = 0;
    const answer = (route: Route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      starts++;
      return route.fulfill({
        status,
        json: {
          error: {
            code: status === 429 ? 'rate_limited' : 'internal',
            message: 'Answered in this test',
          },
        },
      });
    };
    await context.route('**/api/staff/roll-calls', answer);
    await context.setOffline(false);
    await expect.poll(() => starts).toBeGreaterThanOrEqual(1);
    // The next sync sends it again, so the first answer has been taken in.
    await page.clock.fastForward(SYNC_MS);
    await expect.poll(() => starts).toBeGreaterThanOrEqual(2);
    await stillKept(page);

    // The server answers again: the next sync sends the start, then the taps.
    await context.unroute('**/api/staff/roll-calls', answer);
    await page.clock.fastForward(SYNC_MS);
    await marksOnServer(page).toEqual(bothMarked);
    await oneRecord(page);
  });
}
