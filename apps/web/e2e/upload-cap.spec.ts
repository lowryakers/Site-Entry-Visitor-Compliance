// A site at its daily upload limit (decision 0048): the visitor is told at the
// document step, goes on without the file, and is signed in. The server's own
// rules are covered by the API suite; here the limit is simulated where the
// API applies it. The browser tests send files straight to the bucket
// (decision 0058), so that is when the file is issued its upload
// (POST /api/entry/:token/uploads), before the visitor signs anything.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, giveDocuments, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const contractor = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'contractor',
);

for (const language of ['en', 'es'] as const) {
  test(`${language}: at the daily upload limit, the visitor continues without the file`, async ({
    page,
  }, info) => {
    if (!contractor) throw new Error('starter pack has no contractor');
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `cap-${language}-${String(info.workerIndex)}`);
    await useLanguage(page, language);

    // The file's upload answers as a site at its limit; the sign-in goes through.
    await page.route('**/api/entry/*/uploads', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'too_many_uploads',
            message: 'This site has taken all the documents it can today.',
            canContinue: true,
          },
        }),
      }),
    );
    const bodies: Record<string, unknown>[] = [];
    await page.route('**/api/entry/*/visits', async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.continue();
    });

    await page.goto(site.qrPath);
    await page.getByRole('button', { name: contractor.name[language] }).click();
    await page.getByLabel(m['details.firstName']).fill('Rosa');
    await page.getByLabel(m['details.lastName']).fill(`Cap${language}`);
    await fillContact(page, language);
    await answerAll(page, contractor.questions, language);
    await page.getByRole('button', { name: m['common.continue'] }).click();
    await giveDocuments(page, ['insurance'], language);

    // Still on the document step, told why, with the way on.
    await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
    await expect(page.getByText(m['document.capReached'])).toBeVisible();
    await screenIsSound(page);
    await page.getByRole('button', { name: m['document.continueWithout'] }).click();
    for (let i = 0; i < contractor.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }

    // Signed in, without the file, saying the site would not take it.
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.documents).toEqual([]);
    expect(bodies[0]?.uploadsRefused).toEqual(['insurance']);
  });
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: at a site that blocks missing documents, the visitor is sent to staff`, async ({
    page,
  }, info) => {
    if (!contractor) throw new Error('starter pack has no contractor');
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `capblock-${language}-${String(info.workerIndex)}`);
    const settings = await page.request.put('/api/staff/settings', {
      headers: { origin: new URL(page.url()).origin },
      data: { expiredDocuments: 'block', retentionYears: 2 },
    });
    expect(settings.status()).toBe(200);
    await useLanguage(page, language);

    // The upload answered as the API answers a blocking site at its limit.
    let calls = 0;
    await page.route('**/api/entry/*/visits', async (route) => {
      calls += 1;
      await route.continue();
    });
    await page.route('**/api/entry/*/uploads', async (route) => {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'too_many_uploads',
            message: 'This site has taken all the documents it can today.',
            canContinue: false,
          },
        }),
      });
    });

    await page.goto(site.qrPath);
    await page.getByRole('button', { name: contractor.name[language] }).click();
    await page.getByLabel(m['details.firstName']).fill('Rosa');
    await page.getByLabel(m['details.lastName']).fill(`Block${language}`);
    await fillContact(page, language);
    await answerAll(page, contractor.questions, language);
    await page.getByRole('button', { name: m['common.continue'] }).click();
    await giveDocuments(page, ['insurance'], language);

    await expect(page.getByText(m['document.capSeeStaff'])).toBeVisible();
    await expect(page.getByRole('button', { name: m['document.continueWithout'] })).toHaveCount(0);
    await expect(page.getByText(m['document.capReached'])).toHaveCount(0);
    await screenIsSound(page);
    // Nothing was signed in.
    expect(calls).toBe(0);
  });
}
