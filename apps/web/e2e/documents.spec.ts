// A contractor's certificate of insurance: given once from their phone, offered
// again on the next visit while current, and visible to the site's staff.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import {
  answerAll,
  dayFromToday,
  fillContact,
  giveDocuments,
  screenIsSound,
  toFullForm,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;
const contractor = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'contractor',
);

async function upToDocuments(page: Page, qrPath: string, last: string, returning = false) {
  if (!contractor) throw new Error('starter pack has no contractor');
  await page.goto(qrPath);
  // Still signed in from the last visit on this phone: start a new sign-in.
  if (returning) await page.getByRole('button', { name: m['entry.someoneElse'] }).click();
  // A visitor this phone remembers takes Edit on "Welcome back": a new name here.
  await toFullForm(page, 'en', page.getByRole('button', { name: contractor.name.en }));
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill(last);
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
}

async function signAll(page: Page) {
  for (let i = 0; i < (contractor?.agreements.length ?? 0); i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
}

test('a contractor gives their insurance once, and the site sees it', async ({ page }, info) => {
  if (!contractor) throw new Error('starter pack has no contractor');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `docs-${info.project.name}`);
  const last = `Docs${info.workerIndex}`;

  await upToDocuments(page, site.qrPath, last);
  // Continuing without a file says what is missing.
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByText(m['document.fileRequired'], { exact: true })).toBeVisible();
  await giveDocuments(page, contractor.documents, 'en', { check: true });
  await signAll(page);

  // Next visit on the same phone: the certificate on file is offered, not asked for.
  await upToDocuments(page, site.qrPath, last, true);
  await expect(page.getByRole('status')).toContainText(
    m['document.onFile'].split('{date}')[0] ?? '',
  );
  await screenIsSound(page);
  await page.getByRole('button', { name: m['document.useOnFile'] }).click();
  await signAll(page);

  // The site's staff see it on file, and can open it.
  await page.goto('/app/visits');
  await page
    .getByRole('link', { name: new RegExp(`Rosa ${last}`) })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: m['documents.title'] })).toBeVisible();
  await expect(page.getByText(/^On file, good until/)).toBeVisible();
  await expect(page.getByRole('link', { name: m['documents.open'] })).toHaveAttribute(
    'href',
    /^\/api\/staff\/documents\/[0-9a-f-]{36}$/,
  );
  await screenIsSound(page);
});

test('an expired date is flagged before the visitor goes on', async ({ page }, info) => {
  if (!contractor) throw new Error('starter pack has no contractor');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `expired-${info.project.name}`);
  await upToDocuments(page, site.qrPath, `Late${info.workerIndex}`);
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(-2));
  await expect(page.getByText(m['document.expiredWarn'])).toBeVisible();
  await screenIsSound(page);
  // Without it, at a site that lets them in, they can still go on; staff are told.
  await page.getByRole('button', { name: m['document.skip'] }).click();
  await signAll(page);
  await page.goto('/app');
  await expect(page.getByText(m['documents.flag.missing'])).toBeVisible();
});
