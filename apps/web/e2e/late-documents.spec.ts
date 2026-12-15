// A contractor arrives without their certificate and sends it later. An owner
// or admin adds it to the visit from the staff app; staff cannot (decision 0045).
import type { Page } from '@playwright/test';
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { latestLinkTo } from './mailbox.ts';
import { answerAll, certificatePhoto, dayFromToday, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const en = CATALOG.en;
const contractor = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'contractor',
);
const before = (s: string) => s.split('{')[0] ?? s;

/** A contractor signs in on the site's QR link and skips the certificate. */
async function arrivesWithoutCertificate(page: Page, qrPath: string, last: string) {
  if (!contractor) throw new Error('starter pack has no contractor');
  await page.goto(qrPath);
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(en['details.firstName']).fill('Rosa');
  await page.getByLabel(en['details.lastName']).fill(last);
  // A way to reach them: required once decision 0044 lands, harmless before it,
  // where the phone sits in the folded "More details".
  const fold = page.locator('details:not([open]) > summary');
  if (await fold.count()) await fold.first().click();
  await page.getByLabel(en['details.phone']).fill('435 851 0275');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: en['common.continue'] }).click();
  await page.getByRole('button', { name: en['document.skip'] }).click();
  for (let i = 0; i < contractor.agreements.length; i++) {
    await page.getByLabel(en['agreement.typedOnly']).check();
    await page.getByRole('button', { name: en['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: en['pass.title'] })).toBeVisible();
}

async function openVisit(page: Page, last: string, language: Language) {
  await page.goto('/app/visits');
  await page
    .getByRole('link', { name: new RegExp(`Rosa ${last}`) })
    .first()
    .click();
  await expect(
    page.getByRole('heading', { name: CATALOG[language]['documents.title'] }),
  ).toBeVisible();
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: an owner adds a certificate the contractor sent later`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `late-${language}-${info.project.name}`);
    const last = `Late${language}${info.workerIndex}`;
    await arrivesWithoutCertificate(page, site.qrPath, last);

    await useLanguage(page, language);
    await openVisit(page, last, language);
    await expect(page.getByText(m['documents.missing'], { exact: true })).toBeVisible();

    // The panel opens in place; saving with nothing chosen says what is missing.
    await page.getByRole('button', { name: m['documents.add'] }).click();
    const panel = page.getByRole('form', { name: m['documents.addTitle'] });
    await expect(panel).toBeVisible();
    await screenIsSound(page);
    await panel.getByRole('button', { name: m['documents.addSave'] }).click();
    await expect(panel.getByText(m['documents.addNoFile'], { exact: true })).toBeVisible();
    await expect(panel.getByText(m['documents.addNoDate'], { exact: true })).toBeVisible();
    await screenIsSound(page);

    // An already-expired certificate is kept, and still shown as a problem.
    await panel.getByLabel(m['documents.addFile']).setInputFiles(certificatePhoto());
    await panel.getByLabel(m['documents.addExpires']).fill(dayFromToday(-3));
    await panel.getByRole('button', { name: m['documents.addSave'] }).click();
    await expect(panel).toHaveCount(0);
    const expired = page.getByText(
      new RegExp(`^${before(m['documents.addedLaterExpired'])}Sam Lee`),
    );
    await expect(expired).toBeVisible();
    await expect(page.getByText(m['documents.notGivenAtSignIn'])).toBeVisible();
    await expect(page.getByRole('button', { name: m['documents.add'] })).toBeVisible();

    // A current one replaces it on the page; how it stood at sign-in never changes.
    await page.getByRole('button', { name: m['documents.add'] }).click();
    await panel.getByLabel(m['documents.addFile']).setInputFiles(certificatePhoto());
    await panel.getByLabel(m['documents.addExpires']).fill(dayFromToday(365));
    await panel.getByRole('button', { name: m['documents.addSave'] }).click();
    await expect(
      page.getByText(new RegExp(`^${before(m['documents.addedLater'])}Sam Lee`)),
    ).toBeVisible();
    await expect(page.getByText(m['documents.notGivenAtSignIn'])).toBeVisible();
    await expect(page.getByRole('button', { name: m['documents.add'] })).toHaveCount(0);
    const open = page.getByRole('link', { name: m['documents.open'] });
    await expect(open).toHaveAttribute('href', /^\/api\/staff\/documents\/[0-9a-f-]{36}$/);
    const href = await open.getAttribute('href');
    const file = await page.request.get(href ?? '');
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toMatch(/^image\//);
    await screenIsSound(page);

    // It stays after a reload: it was saved, not just drawn.
    await page.reload();
    await expect(
      page.getByText(new RegExp(`^${before(m['documents.addedLater'])}Sam Lee`)),
    ).toBeVisible();
  });
}

test('staff see a missing certificate, but cannot add one', async ({ page, browser }, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `late-staff-${info.project.name}`);
  const last = `Staffview${info.workerIndex}`;
  await arrivesWithoutCertificate(page, site.qrPath, last);

  const email = `late-staff-${info.project.name}-${Date.now()}@example.com`;
  await page.goto('/app/setup');
  await page.getByLabel(en['team.name']).fill('Lee Staff');
  await page.getByLabel(en['team.email']).fill(email);
  await page.getByRole('button', { name: en['team.invite'] }).click();
  await expect(page.getByText(en['team.sent'].replace('{email}', email))).toBeVisible();

  const theirs = await browser.newContext({ baseURL: info.project.use.baseURL ?? '' });
  const phone = await theirs.newPage();
  await phone.addInitScript(() => {
    localStorage.setItem('language', 'en');
  });
  await phone.goto(await latestLinkTo(email));
  await expect(phone.getByRole('heading', { name: en['onSite.title'] })).toBeVisible();
  await openVisit(phone, last, 'en');
  await expect(phone.getByText(en['documents.missing'], { exact: true })).toBeVisible();
  await expect(phone.getByRole('button', { name: en['documents.add'] })).toHaveCount(0);
  await screenIsSound(phone);
  await theirs.close();
});

// The day a file was added is the viewer's day, like every time on the page: a
// file added at 6 pm in Denver on Dec 11 is 01:00 UTC on Dec 12, and says Dec 11.
test.describe('in Denver', () => {
  test.use({ timezoneId: 'America/Denver' });
  const ADDED_AT = '2026-12-12T01:00:00.000Z';
  const expected = { en: 'Dec 11, 2026', es: '11 dic 2026' } as const;

  for (const language of ['en', 'es'] as const) {
    test(`${language}: the added-later date is the day in the viewer's time zone`, async ({
      page,
    }, info) => {
      const m = CATALOG[language];
      await useLanguage(page, 'en');
      const site = await signUpSite(page, `late-tz-${language}-${info.project.name}`);
      const last = `Tz${language}${info.workerIndex}`;
      await arrivesWithoutCertificate(page, site.qrPath, last);

      await useLanguage(page, language);
      await openVisit(page, last, language);
      await page.getByRole('button', { name: m['documents.add'] }).click();
      const panel = page.getByRole('form', { name: m['documents.addTitle'] });
      await panel.getByLabel(m['documents.addFile']).setInputFiles(certificatePhoto());
      await panel.getByLabel(m['documents.addExpires']).fill(dayFromToday(365));
      await panel.getByRole('button', { name: m['documents.addSave'] }).click();
      await expect(panel).toHaveCount(0);

      // The server stamps the real time; pin it to 18:00 Denver on Dec 11.
      await page.route(/\/api\/staff\/visits\/[0-9a-f-]{36}$/, async (route) => {
        const response = await route.fetch();
        const visit = (await response.json()) as {
          documents: { source: string; addedAt: string | null }[];
        };
        for (const d of visit.documents) if (d.source === 'staff_later') d.addedAt = ADDED_AT;
        await route.fulfill({ response, json: visit });
      });
      await page.reload();
      const prefix = m['documents.addedLater'].split('{name}')[0] ?? '';
      await expect(
        page.getByText(`${prefix}Sam Lee, ${expected[language]}.`, { exact: false }),
      ).toBeVisible();
      await screenIsSound(page);
    });
  }
});
