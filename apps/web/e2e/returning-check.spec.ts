// The returning check (decision 0035) when the site says "too many requests":
// that is no answer, so a returning visitor is never sent to re-sign on it. The
// phone waits and asks again; still limited, it says so and offers Try again.
// And a crew on one site's Wi-Fi, all from one address, are all covered.
import { mkdirSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import {
  alreadySigned,
  driverDetails,
  driverVisit,
  everyTwelveMonths,
  phone,
  rules,
} from './reuse.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname });
};

/** The site's "too many requests", as the API sends it: 429, rate_limited, Retry-After. */
const tooMany = (route: Route) =>
  route.fulfill({
    status: 429,
    headers: { 'retry-after': '1' },
    contentType: 'application/json',
    body: JSON.stringify({
      error: { code: 'rate_limited', message: 'Too many requests. Wait a moment and try again.' },
    }),
  });

test.skip(({ isMobile }) => !isMobile, 'a visitor’s own phone, not the tablet');

for (const language of ['en', 'es'] as const) {
  test(`${language}: still limited after waiting, it says so and offers Try again; never re-signing`, async ({
    page,
    browser,
  }, info) => {
    if (!rules) throw new Error('starter pack has no site rules');
    const l = CATALOG[language];
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `limited-${language}-${info.project.name}`);
    await everyTwelveMonths(page);
    const visitor = await phone(browser, info.project.use.baseURL ?? '', language);
    const person = { first: 'Ana', email: `ana-${language}-${String(Date.now())}@example.com` };
    await driverVisit(visitor, site.qrPath, language, person, true);

    // Every check answers 429: the one "Welcome back" makes as it opens
    // (decision 0075), then, at Continue, the first ask and three more after waiting.
    let asked = 0;
    await visitor.route('**/api/entry/*/returning', async (route) => {
      asked += 1;
      await tooMany(route);
    });
    await driverDetails(visitor, site.qrPath, language, person);
    await expect(visitor.getByRole('heading', { name: l['returning.checking'] })).toBeVisible();
    await shot(visitor, `${info.project.name}-returning-checking-${language}`);
    await expect(visitor.getByRole('heading', { name: l['returning.failedTitle'] })).toBeVisible();
    await expect(visitor.getByText(l['returning.failed'])).toBeVisible();
    expect(asked).toBe(1 + 4);
    await expect(visitor.getByRole('heading', { name: rules.title[language] })).toHaveCount(0);
    await screenIsSound(visitor);
    await shot(visitor, `${info.project.name}-returning-failed-${language}`);

    // The site answers again: Try again, and the site rules are covered.
    await visitor.unroute('**/api/entry/*/returning');
    await visitor.getByRole('button', { name: l['common.retry'] }).click();
    await expect(visitor.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    await expect(alreadySigned(visitor, language)).toBeVisible();
  });
}

test('one "too many requests", then an answer: covered, with no screen in between to act on', async ({
  page,
  browser,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `limited-once-${info.project.name}`);
  await everyTwelveMonths(page);
  const visitor = await phone(browser, info.project.use.baseURL ?? '', 'en');
  const person = { first: 'Ana', email: `ana-once-${String(Date.now())}@example.com` };
  await driverVisit(visitor, site.qrPath, 'en', person, true);
  let asked = 0;
  await visitor.route('**/api/entry/*/returning', async (route) => {
    asked += 1;
    if (asked === 1) await tooMany(route);
    else await route.continue();
  });
  await driverVisit(visitor, site.qrPath, 'en', person, false);
  await expect(alreadySigned(visitor, 'en')).toBeVisible();
  expect(asked).toBe(2);
});

// A crew at shift change on the site's Wi-Fi: one address for all fifteen,
// on purpose (the suite otherwise gives every phone its own). Each checks at
// once on their second visit; none is asked to re-sign, none told nothing is covered.
test('15 returning visitors on one Wi-Fi check at once: every one is covered', async ({
  page,
  browser,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `crew-${info.project.name}`);
  await everyTwelveMonths(page);
  const baseURL = info.project.use.baseURL ?? '';
  const wifi = `10.251.${String(info.workerIndex % 250)}.15`;
  const stamp = String(Date.now());
  const crew = await Promise.all(
    Array.from({ length: 15 }, async (_, i) => ({
      page: await phone(browser, baseURL, 'en', wifi),
      person: { first: `Crew${String(i)}`, email: `crew-${String(i)}-${stamp}@example.com` },
    })),
  );
  await Promise.all(crew.map((c) => driverVisit(c.page, site.qrPath, 'en', c.person, true)));

  const answers: number[] = [];
  for (const c of crew)
    c.page.on('response', (r) => {
      if (r.url().endsWith('/returning')) answers.push(r.status());
    });
  await Promise.all(crew.map((c) => driverVisit(c.page, site.qrPath, 'en', c.person, false)));
  for (const c of crew) await expect(alreadySigned(c.page, 'en')).toBeVisible();
  expect(answers).toEqual(crew.map(() => 200));
});
