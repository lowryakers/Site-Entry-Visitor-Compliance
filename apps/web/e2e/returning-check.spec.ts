// The returning check (decision 0035) when the site says "too many requests":
// that is no answer, so a returning visitor is never sent to re-sign on it. The
// phone waits and asks again; still limited, it says so and offers Try again.
// And a crew on one site's Wi-Fi, all from one address, are all covered.
import { mkdirSync } from 'node:fs';
import type { Page, Route } from '@playwright/test';
import type { EntryConfig, SignInRequest, SignInResponse } from '@app/shared';
import { shownQuestions } from '@app/shared/rules';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import {
  alreadySigned,
  driver,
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
    // (decision 0081), then, at Continue, the first ask and three more after waiting.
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
//
// Their first visits, also all at once from that address, are sent to the site
// as each phone sends them (the same request, its Origin, its Wi-Fi address),
// and each phone keeps the returning token the site gave it, as the app does.
// The rule is the second visit, which runs in fifteen browsers at once: fifteen
// full first visits as well doubled the browser work on a busy runner for
// nothing the rule needs (on one, a first visit's pass did not show in time).
test('15 returning visitors on one Wi-Fi check at once: every one is covered', async ({
  page,
  browser,
}, info) => {
  const driverKey = driver?.key;
  if (!driverKey) throw new Error('starter pack has no driver');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `crew-${info.project.name}`);
  await everyTwelveMonths(page);
  const baseURL = info.project.use.baseURL ?? '';
  const entryToken = site.qrPath.split('/').pop() ?? '';
  const wifi = `10.251.${String(info.workerIndex % 250)}.15`;
  const stamp = String(Date.now());
  const crew = await Promise.all(
    Array.from({ length: 15 }, async (_, i) => ({
      page: await phone(browser, baseURL, 'en', wifi),
      person: { first: `Crew${String(i)}`, email: `crew-${String(i)}-${stamp}@example.com` },
    })),
  );

  // The site as the phones see it: the driver, its questions and agreements.
  const config = (await (await page.request.get(`/api/entry/${entryToken}`)).json()) as EntryConfig;
  const type = config.visitorTypes.find((v) => v.key === driverKey);
  if (!type) throw new Error('the site has no driver');
  expect(type.agreements.some((a) => a.reusable)).toBe(true);
  const answers: Record<string, string> = {};
  for (const q of type.questions)
    if (shownQuestions(type.questions, answers).includes(q))
      answers[q.key] =
        q.type === 'yes_no'
          ? (q.allowedAnswer ?? 'no')
          : q.type === 'choice'
            ? (q.options[0]?.value ?? '')
            : 'Line 3';

  const firstVisits = await Promise.all(
    crew.map(async (c) => {
      const request: SignInRequest = {
        visitorTypeId: type.id,
        language: 'en',
        person: { firstName: c.person.first, lastName: 'Muster', email: c.person.email },
        answers,
        signatures: type.agreements.map((a) => ({
          revisionId: a.revisionId,
          contentHash: a.contentHash.en ?? '',
          signedName: `${c.person.first} Muster`,
        })),
        documents: [],
      };
      const response = await c.page.request.post(`/api/entry/${entryToken}/visits`, {
        data: request,
        headers: { origin: new URL(baseURL).origin },
      });
      return { c, status: response.status(), body: (await response.json()) as SignInResponse };
    }),
  );
  expect(firstVisits.map((v) => v.status)).toEqual(crew.map(() => 200));
  for (const { c, body: visit } of firstVisits) {
    if (visit.outcome !== 'signed_in' || !visit.returningToken)
      throw new Error(`${c.person.first}'s first visit gave no returning token`);
    // What the phone keeps after a sign-in (src/entry/pass-store.ts).
    await c.page.addInitScript(
      ([key, token]) => {
        localStorage.setItem(key, token);
      },
      [`returning:${entryToken}`, visit.returningToken] as const,
    );
  }

  const checks: number[] = [];
  for (const c of crew)
    c.page.on('response', (r) => {
      if (r.url().endsWith('/returning')) checks.push(r.status());
    });
  await Promise.all(crew.map((c) => driverVisit(c.page, site.qrPath, 'en', c.person, false)));
  for (const c of crew) await expect(alreadySigned(c.page, 'en')).toBeVisible();
  expect(checks).toEqual(crew.map(() => 200));
});
