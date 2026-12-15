// A tablet at the door: each visitor gets a fresh sign-in, and nobody ever sees
// the person before them.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, giveDocuments, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, entryUrl, kioskUrl, PACKS } from './packs.ts';

const m = CATALOG.en;
const pack = PACKS.find((p) => p.id === 'starter');
const guest = pack?.visitorTypes.find((t) => t.key === 'guest');

async function signIn(page: Page, first: string, extras = true) {
  if (!guest) throw new Error('starter pack has no guest');
  await page.getByRole('button', { name: guest.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill(first);
  await page.getByLabel(m['details.lastName']).fill('Kiosk');
  await fillContact(page, 'en');
  if (extras) await page.getByLabel(m['details.company']).fill(`${first} Electric`);
  await answerAll(page, guest.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, guest.documents, 'en');
  for (let i = 0; i < guest.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
}

test('the tablet confirms, then resets on Done with nothing of the last visitor', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await page.goto(kioskUrl('starter'));
  await signIn(page, 'Ana');
  await expect(
    page.getByRole('heading', { name: m['kiosk.done.title'].replace('{name}', 'Ana') }),
  ).toBeVisible();
  await screenIsSound(page);
  await page.getByRole('button', { name: m['kiosk.done.button'] }).click();

  // Back to the start, for the next person: no pass, no names, no "signed in here".
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  await expect(page.getByText('Ana')).toHaveCount(0);
  await page.getByRole('button', { name: guest?.name.en ?? '' }).click();
  await expect(page.getByLabel(m['details.firstName'])).toHaveValue('');
  // Nothing remembered on a shared tablet: every field is empty.
  for (const field of ['details.phone', 'details.email', 'details.company'] as const)
    await expect(page.getByLabel(m[field])).toHaveValue('');
  await expect(page.getByText(/Ana/)).toHaveCount(0);

  // Opening the tablet link again never shows the last visitor's pass.
  await page.goto(kioskUrl('starter'));
  await expect(page.getByRole('heading', { name: m['entry.alreadySignedIn'] })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
});

test('the tablet resets on its own about ten seconds after a sign-in', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.clock.install();
  await page.goto(kioskUrl('starter'));
  await signIn(page, 'Bo', false);
  await expect(
    page.getByRole('heading', { name: m['kiosk.done.title'].replace('{name}', 'Bo') }),
  ).toBeVisible();
  await page.clock.runFor(11_000);
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
  await expect(page.getByText(/Bo/)).toHaveCount(0);
});

test('on someone’s own phone, starting over is a button, not a small link', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.goto(entryUrl('starter'));
  await signIn(page, 'Cy');
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await page.goto(entryUrl('starter'));
  await page.getByRole('button', { name: m['entry.someoneElse'] }).click();
  // "Welcome back" (decision 0081) has it too; here, the full form's.
  await page.getByRole('button', { name: m['welcome.change'] }).click();
  await page.getByRole('button', { name: guest?.name.en ?? '' }).click();
  const startOver = page.getByRole('button', {
    name: m['details.notYou'].replace('{name}', 'Cy Kiosk'),
  });
  await expect(startOver).toBeVisible();
  await startOver.click();
  await expect(page.getByLabel(m['details.firstName'])).toHaveValue('');
});

test('an owner creates the tablet link from the QR page, and it opens the kiosk sign-in', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `tablet-${info.project.name}`);
  await page.goto('/app/qr');
  await expect(page.getByRole('heading', { name: m['tablet.title'] })).toBeVisible();
  await page.getByRole('button', { name: m['tablet.create'] }).click();
  const link = page.getByLabel(m['tablet.link']);
  await expect(link).toHaveValue(/\/e\/[A-Za-z0-9_-]+$/);
  await screenIsSound(page);
  await page.goto(new URL(await link.inputValue()).pathname);
  await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
});
