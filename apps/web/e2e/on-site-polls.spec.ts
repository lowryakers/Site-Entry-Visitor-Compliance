// "On site now" refreshes itself every 30 seconds and after each sign-out by
// staff, so two loads can be on their way at once. Only the latest one asked
// is applied (decision 0128): an older answer never brings back someone signed
// out since, nor is saved for a roll call started with no signal (decision
// 0071). A sign-out that does not go through is said until it is dismissed or
// tried again; the next refresh does not clear it.
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const row = (page: Page, name: string) => page.getByRole('link', { name: new RegExp(name) });

/** The list this phone saved for a roll call with no signal: its people's names. */
const savedNames = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.includes('on-site:'))
      .flatMap(
        (k) =>
          (JSON.parse(localStorage.getItem(k) ?? 'null') as { people: { visitorName: string }[] })
            .people,
      )
      .map((p) => p.visitorName),
  );

/** Lets the page finish what it does with an answer it has: a few turns of its event loop. */
const settled = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 10; i++)
      await new Promise<void>((done) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          done();
        };
        channel.port2.postMessage(0);
      });
  });

async function signOutFromList(page: Page, name: string, language: 'en' | 'es' = 'en') {
  const s = CATALOG[language];
  await page
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('button', { name: `${s['onSite.signOut']}: ${name}`, exact: true })
    .click();
  await page
    .getByRole('button', { name: s['onSite.confirmSignOut'].replace('{name}', name) })
    .click();
}

test('an older answer that arrives late never brings back someone signed out since', async ({
  page,
  context,
}, info) => {
  const s = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `polls-${info.project.name}`);
  await driverArrives(page, site.qrPath, 'Rosa');
  await page.clock.install();
  await page.goto('/app');
  await page.clock.runFor(3_000);
  await expect(row(page, 'Rosa Muster')).toBeVisible();

  // The 30-second refresh leaves while Rosa is on site; its answer is held.
  let held: { route: Route; list: Awaited<ReturnType<Route['fetch']>> } | null = null;
  let holding = true;
  await context.route('**/api/staff/on-site', async (route) => {
    if (!holding) return route.continue();
    holding = false;
    held = { route, list: await route.fetch() };
  });
  await page.clock.runFor(30_000);
  await expect.poll(() => held !== null).toBe(true);

  // Staff sign her out meanwhile: the list after it is empty, and saved so.
  await signOutFromList(page, 'Rosa Muster');
  await expect(page.getByText(s['onSite.empty'])).toBeVisible();
  await expect.poll(() => savedNames(page)).toEqual([]);

  // The held answer, from before the sign-out, arrives now: it is ignored.
  const late = page.waitForEvent('requestfinished', (r) => r.url().endsWith('/api/staff/on-site'));
  const stale = held as { route: Route; list: Awaited<ReturnType<Route['fetch']>> } | null;
  await stale?.route.fulfill({ response: stale.list });
  await late;
  await settled(page);
  await expect(row(page, 'Rosa Muster')).toHaveCount(0);
  await expect(page.getByText(s['onSite.empty'])).toBeVisible();
  expect(await savedNames(page)).toEqual([]);
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: a sign-out that does not go through stays said until tried again or dismissed`, async ({
    page,
    context,
  }, info) => {
    const s = CATALOG[language];
    await useLanguage(page, 'en');
    const site = await signUpSiteByRequest(page, `signout-err-${language}-${info.project.name}`);
    await driverArrives(page, site.qrPath, 'Rosa');
    await driverArrives(page, site.qrPath, 'Ben');
    await useLanguage(page, language);
    await page.goto('/app');
    await expect(row(page, 'Rosa Muster')).toBeVisible();

    // No signal for the sign-out; the list's own refresh after it comes back fine.
    const noSignal = (route: Route) => route.abort('internetdisconnected');
    await context.route('**/api/staff/visits/*/sign-out', noSignal);
    const refreshed = page.waitForResponse((r) => r.url().endsWith('/api/staff/on-site'));
    await signOutFromList(page, 'Rosa Muster', language);
    await refreshed;
    await settled(page);
    // Something is said after the refresh (until now the refresh cleared it)…
    await expect(page.getByRole('alert')).toHaveCount(1);
    // …and it is this sign-out, by name.
    const said = page
      .getByRole('alert')
      .filter({ hasText: s['onSite.signOutFailed'].replace('{name}', 'Rosa Muster') });
    await expect(said).toBeVisible();
    // Still on site, and still said after the refresh.
    await expect(row(page, 'Rosa Muster')).toBeVisible();
    await screenIsSound(page);

    // Tried again with signal: she is signed out, and the note goes.
    await context.unroute('**/api/staff/visits/*/sign-out', noSignal);
    await said.getByRole('button', { name: s['onSite.signOutRetry'] }).click();
    await expect(row(page, 'Rosa Muster')).toHaveCount(0);
    await expect(said).toHaveCount(0);

    // Again for Ben, then dismissed: the note goes, and he is still on site.
    await context.route('**/api/staff/visits/*/sign-out', noSignal);
    await signOutFromList(page, 'Ben Muster', language);
    const saidBen = page
      .getByRole('alert')
      .filter({ hasText: s['onSite.signOutFailed'].replace('{name}', 'Ben Muster') });
    await expect(saidBen).toBeVisible();
    await saidBen.getByRole('button', { name: s['onSite.signOutDismiss'] }).click();
    await expect(saidBen).toHaveCount(0);
    await expect(row(page, 'Ben Muster')).toBeVisible();
  });
}
