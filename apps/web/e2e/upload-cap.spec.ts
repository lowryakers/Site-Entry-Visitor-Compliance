// A site at its daily upload limit (decision 0048): the visitor is taken back
// to the document step, goes on without the file, and is signed in with their
// signatures kept. The server's own rules are covered by the API suite; here
// the limit is simulated by answering the first sign-in as the API does.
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

    // The first sign-in answers as a site at its limit; the retry goes through.
    const bodies: Record<string, unknown>[] = [];
    await page.route('**/api/entry/*/visits', async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      if (bodies.length === 1)
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'too_many_uploads',
              message: 'This site has taken all the documents it can today.',
              canContinue: true,
            },
          }),
        });
      else await route.continue();
    });

    await page.goto(site.qrPath);
    await page.getByRole('button', { name: contractor.name[language] }).click();
    await page.getByLabel(m['details.firstName']).fill('Rosa');
    await page.getByLabel(m['details.lastName']).fill(`Cap${language}`);
    await fillContact(page, language);
    await answerAll(page, contractor.questions, language);
    await page.getByRole('button', { name: m['common.continue'] }).click();
    await giveDocuments(page, ['insurance'], language);
    for (let i = 0; i < contractor.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }

    // Back on the document step, told why, with the way on.
    await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
    await expect(page.getByText(m['document.capReached'])).toBeVisible();
    await screenIsSound(page);
    await page.getByRole('button', { name: m['document.continueWithout'] }).click();

    // Signed in straight away: the signatures were kept.
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.documents).toHaveLength(1);
    expect(bodies[1]?.documents).toEqual([]);
    expect(bodies[1]?.uploadsRefused).toEqual(['insurance']);
    expect(bodies[1]?.signatures).toEqual(bodies[0]?.signatures);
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

    // Answered as the API answers a blocking site at its limit.
    let calls = 0;
    await page.route('**/api/entry/*/visits', async (route) => {
      calls += 1;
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
    for (let i = 0; i < contractor.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }

    await expect(page.getByText(m['document.capSeeStaff'])).toBeVisible();
    await expect(page.getByRole('button', { name: m['document.continueWithout'] })).toHaveCount(0);
    await expect(page.getByText(m['document.capReached'])).toHaveCount(0);
    await screenIsSound(page);
    expect(calls).toBe(1);
  });
}
