// A roll call started with no signal (decision 0071): from the "On site now"
// list saved on the phone, marked with no signal, sent when the signal is back,
// and kept on the server as the same record.
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import type { RollCall, VisitSummary } from '@app/shared';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
// For review: each screen with no signal, on each device (CI keeps these).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const person = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name}\\b`) });
const counted = (n: number, total: number) =>
  m['rollCall.count'].replace('{n}', String(n)).replace('{total}', String(total));
/** The running count ("n of total accounted for"), in either language. */
const tally = (page: Page, l: (typeof CATALOG)['en' | 'es'] = m) =>
  page.getByRole('status').filter({
    hasText: new RegExp(`^${l['rollCall.count'].replace(/\{n\}|\{total\}/g, '\\d+')}$`),
  });
/** The words before the time: the notice that the roll call is working from a saved list. */
const fromSaved = (page: Page) => page.getByText(m['rollCall.fromSaved'].split('{time}')[0] ?? '');

/** On site now, loaded with signal: the phone keeps this list. */
async function onSiteLoaded(page: Page, n: number) {
  await page.goto('/app');
  await expect(page.getByRole('status').first()).toContainText(
    m['onSite.count'].replace('{n}', String(n)),
  );
}

async function openRollCall(page: Page) {
  await page.getByRole('link', { name: m['rollCall.start'] }).click();
  await expect(page.getByRole('button', { name: m['rollCall.begin'] })).toBeVisible();
}

const current = async (page: Page) =>
  (await (await page.request.get('/api/staff/roll-calls/current')).json()) as RollCall | null;
/** Who the server has marked, and by whom, once the phone has sent its taps. */
const marksOnServer = (page: Page) =>
  expect.poll(async () => (await current(page))?.people.map((p) => [p.visitorName, p.accountedBy]));

test('a roll call starts with no signal and the server keeps the same record', async ({
  page,
  context,
  browser,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `rcoff-${info.project.name}`);
  await driverArrives(page, site.qrPath, 'Ana');
  await driverArrives(page, site.qrPath, 'Bo');
  await onSiteLoaded(page, 2);
  await openRollCall(page);

  await context.setOffline(true);
  await page.getByRole('button', { name: m['rollCall.begin'] }).click();
  // Plainly from the saved list, and plainly maybe missing people.
  await expect(fromSaved(page)).toBeVisible();
  await expect(tally(page)).toHaveText(counted(0, 2));
  await screenIsSound(page);
  await person(page, 'Ana Muster').click();
  await person(page, 'Bo Muster').click();
  await expect(tally(page)).toHaveText(counted(2, 2));

  // Meanwhile someone signs in at the gate on their own phone, after the start.
  const gate = await browser.newPage();
  await driverArrives(gate, site.qrPath, 'Cy');

  await context.setOffline(false);
  await expect(fromSaved(page)).toBeHidden();
  await expect(page.getByText(m['rollCall.offline'])).toBeHidden();
  await expect(tally(page)).toHaveText(counted(2, 2));

  // The server's list is who was signed in at the phone's start time: Cy came later.
  await marksOnServer(page).toEqual([
    ['Ana Muster', 'Sam Lee'],
    ['Bo Muster', 'Sam Lee'],
  ]);
  const record = await current(page);
  const onSite = (await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[];
  const cy = onSite.find((v) => v.visitorName === 'Cy Muster');
  expect(Date.parse(record?.startedAt ?? '')).toBeLessThan(Date.parse(cy?.signedInAt ?? ''));

  await page.getByRole('button', { name: m['rollCall.finish'] }).click();
  await expect(page.getByText(/· 2 of 2 · started by Sam Lee$/)).toBeVisible();
  await gate.context().close();
});

test('two wardens with no signal end up on one roll call, the earlier one', async ({
  page,
  context,
  browser,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `rctwo-${info.project.name}`);
  for (const name of ['Ana', 'Bo', 'Cy']) await driverArrives(page, site.qrPath, name);

  // A second warden: a coworker, signed in on their own phone.
  const email = `warden-${info.project.name}-${Date.now()}@example.com`;
  await page.goto('/app/setup');
  await page.getByLabel(m['team.name']).fill('Pat Lee');
  await page.getByLabel(m['team.email']).fill(email);
  await page.getByRole('button', { name: m['team.invite'] }).click();
  await expect(page.getByText(m['team.sent'].replace('{email}', email))).toBeVisible();
  const theirs: BrowserContext = await browser.newContext({
    baseURL: info.project.use.baseURL ?? '',
    viewport: info.project.use.viewport ?? null,
  });
  const other = await theirs.newPage();
  await useLanguage(other, 'en');
  await other.goto(await latestLinkTo(email));

  await onSiteLoaded(page, 3);
  await onSiteLoaded(other, 3);
  await openRollCall(page);
  await openRollCall(other);
  await context.setOffline(true);
  await theirs.setOffline(true);

  // The first warden starts, then the second: neither phone can see the other.
  await page.getByRole('button', { name: m['rollCall.begin'] }).click();
  await expect(fromSaved(page)).toBeVisible();
  await other.getByRole('button', { name: m['rollCall.begin'] }).click();
  await expect(fromSaved(other)).toBeVisible();
  await person(page, 'Ana Muster').click();
  await person(other, 'Bo Muster').click();

  // The later one reaches the server first, then the earlier one: they join into the earlier.
  await theirs.setOffline(false);
  await expect(fromSaved(other)).toBeHidden();
  // Its start, then its tap: both on the server before the first phone is back.
  await marksOnServer(other).toEqual([
    ['Ana Muster', null],
    ['Bo Muster', 'Pat Lee'],
    ['Cy Muster', null],
  ]);
  await context.setOffline(false);
  await expect(fromSaved(page)).toBeHidden();
  await expect(tally(page)).toHaveText(counted(2, 3));

  // The second phone's next tap lands on the joined roll call, and it says so.
  await person(other, 'Cy Muster').click();
  await expect(other.getByText(m['rollCall.joined'])).toBeVisible();
  await expect(tally(other)).toHaveText(counted(3, 3));
  await screenIsSound(other);

  const mine = await current(page);
  const ours = await current(other);
  expect(ours?.id).toBe(mine?.id);
  expect(mine?.startedBy).toBe('Sam Lee');
  await marksOnServer(page).toEqual([
    ['Ana Muster', 'Sam Lee'],
    ['Bo Muster', 'Pat Lee'],
    ['Cy Muster', 'Pat Lee'],
  ]);

  await page.reload();
  await expect(tally(page)).toHaveText(counted(3, 3));
  await page.getByRole('button', { name: m['rollCall.finish'] }).click();
  // One roll call in the record, not two.
  await expect(page.getByText(/· 3 of 3 · started by Sam Lee$/)).toHaveCount(1);
  await expect(page.getByText(/started by Pat Lee$/)).toHaveCount(0);
  await theirs.close();
});

test.describe('with the service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('nothing is lost when the page is reloaded with no signal', async ({
    page,
    context,
    browserName,
  }, info) => {
    // Playwright's WebKit cannot load a page while offline, even one a service
    // worker answers from its cache ("WebKit encountered an internal error" at
    // reload, with the worker in control and its cache filled). Safari itself
    // does; this is the harness. Chromium checks the worker on every run.
    test.skip(
      browserName === 'webkit',
      'Playwright WebKit cannot reload offline through a service worker',
    );
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `rcreload-${info.project.name}`);
    await driverArrives(page, site.qrPath, 'Ana');
    await driverArrives(page, site.qrPath, 'Bo');
    await onSiteLoaded(page, 2);
    // The app's own files are kept on the phone, so it opens with no signal.
    await page.waitForFunction(async () => {
      if (!navigator.serviceWorker.controller) return false;
      const shell = await (await caches.open('entrisa-app-shell')).match('/app');
      const kept = (await (await caches.open('entrisa-app-files')).keys()).map((r) => r.url);
      const loaded = performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .filter((n) => n.startsWith(`${location.origin}/assets/`));
      return Boolean(shell) && loaded.every((u) => kept.includes(u));
    });
    await openRollCall(page);

    await context.setOffline(true);
    await page.getByRole('button', { name: m['rollCall.begin'] }).click();
    await person(page, 'Ana Muster').click();
    await expect(tally(page)).toHaveText(counted(1, 2));

    await page.reload();
    await expect(fromSaved(page)).toBeVisible();
    await expect(person(page, 'Ana Muster')).toHaveAttribute('aria-pressed', 'true');
    await expect(tally(page)).toHaveText(counted(1, 2));
    await person(page, 'Bo Muster').click();

    // On site now, with no signal: the saved list, dated.
    await page.goto('/app');
    await expect(page.getByText(m['onSite.saved'].split('{time}')[0] ?? '')).toBeVisible();
    await expect(page.getByText('Ana Muster')).toBeVisible();
    await screenIsSound(page);

    await page.goto('/app/roll-call');
    await context.setOffline(false);
    await expect(fromSaved(page)).toBeHidden();
    await expect(tally(page)).toHaveText(counted(2, 2));
    await marksOnServer(page).toEqual([
      ['Ana Muster', 'Sam Lee'],
      ['Bo Muster', 'Sam Lee'],
    ]);
  });
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: the screens with no signal pass WCAG 2.2 AA, and sign-out clears the phone`, async ({
    page,
    context,
    browser,
  }, info) => {
    const l = CATALOG[language];
    const shot = async (name: string) => {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({
        path: new URL(`${info.project.name}-${language}-${name}.png`, SHOTS).pathname,
        fullPage: true,
      });
    };
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `rcsound-${language}-${info.project.name}`);
    const gate = await browser.newPage();
    await useLanguage(gate, 'en');
    await driverArrives(gate, site.qrPath, 'Ana');
    await driverArrives(gate, site.qrPath, 'Bo');
    await gate.context().close();

    await useLanguage(page, language);
    await page.goto('/app');
    await expect(page.getByRole('status').first()).toContainText(
      l['onSite.count'].replace('{n}', '2'),
    );
    await page.getByRole('link', { name: l['rollCall.start'] }).click();
    await expect(page.getByRole('button', { name: l['rollCall.begin'] })).toBeVisible();

    // No signal: On site now shows the list saved on this phone, dated.
    await context.setOffline(true);
    await page.getByRole('link', { name: l['rollCall.back'] }).click();
    await expect(page.getByText(l['onSite.saved'].split('{time}')[0] ?? '')).toBeVisible();
    await expect(page.getByText('Bo Muster')).toBeVisible();
    await screenIsSound(page);
    await shot('on-site-saved');

    // The roll call says what a start will use.
    await page.getByRole('link', { name: l['rollCall.start'] }).click();
    await expect(page.getByText(l['rollCall.savedReady'].split('{time}')[0] ?? '')).toBeVisible();
    await screenIsSound(page);
    await shot('roll-call-saved-ready');

    await page.getByRole('button', { name: l['rollCall.begin'] }).click();
    await expect(page.getByText(l['rollCall.fromSaved'].split('{time}')[0] ?? '')).toBeVisible();
    await person(page, 'Ana Muster').click();
    await screenIsSound(page);
    await shot('roll-call-from-saved');

    // Meanwhile another phone, with signal, started one a minute earlier: this
    // phone's joins it when its signal is back, and says so.
    const earlier = await page.request.post('/api/staff/roll-calls', {
      headers: { origin: new URL(page.url()).origin },
      data: { id: randomUUID(), startedAt: new Date(Date.now() - 60_000).toISOString() },
    });
    expect(earlier.status()).toBe(200);
    await context.setOffline(false);
    await expect(page.getByText(l['rollCall.joined'])).toBeVisible();
    await expect(tally(page, l)).toHaveText(
      l['rollCall.count'].replace('{n}', '1').replace('{total}', '2'),
    );
    expect((await current(page))?.id).toBe(((await earlier.json()) as RollCall).id);
    await screenIsSound(page);
    await shot('roll-call-joined');

    // Signing out takes everything this staff member kept on the phone.
    await page.getByRole('button', { name: l['nav.signOut'] }).click();
    await expect(page).toHaveURL(/\/login/);
    expect(
      await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('entrisa:'))),
    ).toEqual([]);
  });
}
