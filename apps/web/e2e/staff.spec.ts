// The site's side, end to end: sign up, confirm by the emailed link, see a
// visitor arrive, read exactly what they signed, sign them out, find them in
// the log, and sign in again by email. Every screen passes axe and fits a phone.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { answerAll, fillContact, screenIsSound, staffNav, useLanguage } from './flows.ts';
import { emailCount, latestLinkTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';
import { trackPageErrors } from './support.ts';

const m = CATALOG.en;
const starter = PACKS.find((p) => p.id === 'starter');

async function visitorSignsIn(page: Page, qrPath: string, name: { first: string; last: string }) {
  const driver = starter?.visitorTypes.find((t) => t.key === 'driver');
  if (!driver) throw new Error('starter pack has no driver type');
  await page.goto(qrPath);
  await page.getByRole('button', { name: driver.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill(name.first);
  await page.getByLabel(m['details.lastName']).fill(name.last);
  await fillContact(page, 'en');
  await page.getByLabel(m['details.company']).fill('Rapid Freight');
  await answerAll(page, driver.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < driver.agreements.length; i++) {
    await page.getByLabel(m['agreement.typeName']).fill(`${name.first} ${name.last}`);
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
}

test('a site signs up, sees a visitor arrive, checks what was signed, and signs them out', async ({
  page,
}, info) => {
  const errors = trackPageErrors(page);
  const email = `owner-${info.workerIndex}-${Date.now()}@example.com`;
  const company = `Acme Foods ${info.project.name}`;
  await useLanguage(page, 'en');

  // Sign up.
  await page.goto('/signup');
  await expect(page.getByRole('heading', { name: m['signup.title'] })).toBeVisible();
  await page.getByLabel(m['signup.company']).fill(company);
  await page.getByLabel(m['signup.location']).fill('Plant 1');
  await page.getByRole('radio', { name: starter?.name.en ?? '' }).check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill(email);
  await screenIsSound(page);
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  // Just signed up: told plainly to confirm, not "if this email has an account".
  await expect(page.getByText(m['checkEmail.confirm'].replace('{email}', email))).toBeVisible();

  // Confirm by the emailed link: lands on "on site now", empty.
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await expect(page.getByText(m['onSite.empty'])).toBeVisible();
  await screenIsSound(page);

  // The site's QR link.
  await (await staffNav(page)).getByRole('link', { name: m['nav.qr'], exact: true }).click();
  // The code itself, ready to scan, and whether it works yet.
  await expect(page.getByRole('img', { name: /^QR code for / })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: m['qr.live'] })).toBeVisible();
  const qrUrl = await page.locator('code').first().textContent();
  if (!qrUrl) throw new Error('no QR link shown');
  await screenIsSound(page);

  // A visitor arrives.
  const visitor = { first: `Dee${info.workerIndex}`, last: 'Okafor' };
  await visitorSignsIn(page, new URL(qrUrl).pathname, visitor);
  const fullName = `${visitor.first} ${visitor.last}`;

  // Staff see them on site, and what they signed.
  await page.goto('/app');
  await expect(page.getByText(m['onSite.count'].replace('{n}', '1'))).toBeVisible();
  await page.getByRole('link', { name: new RegExp(fullName) }).click();
  await expect(page.getByRole('heading', { name: fullName, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: m['visit.signatures'] })).toBeVisible();
  await expect(page.getByText(m['visit.typedOnly'])).toBeVisible();
  const purpose = starter?.visitorTypes
    .find((t) => t.key === 'driver')
    ?.questions.find((q) => q.type === 'choice');
  if (purpose?.type !== 'choice') throw new Error('driver has no choice question');
  await expect(page.getByText(purpose.options[0]?.label.en ?? '', { exact: true })).toBeVisible();
  await expect(page.locator('code')).toHaveText(/^[0-9a-f]{64}$/);
  await screenIsSound(page);

  // Staff sign them out.
  await (await staffNav(page)).getByRole('link', { name: m['nav.onSite'], exact: true }).click();
  await page.getByRole('button', { name: `${m['onSite.signOut']}: ${fullName}` }).click();
  await page
    .getByRole('button', { name: m['onSite.confirmSignOut'].replace('{name}', fullName) })
    .click();
  await expect(page.getByText(m['onSite.empty'])).toBeVisible();

  // The log finds them, and says who signed them out.
  await (await staffNav(page)).getByRole('link', { name: m['nav.log'], exact: true }).click();
  await page.getByLabel(m['log.search']).fill('rapid freight');
  await expect(page.getByText(m['status.host'].replace('{name}', 'Sam Lee'))).toBeVisible();
  await screenIsSound(page);

  // Sign out, and back in by email.
  await (await staffNav(page)).getByRole('button', { name: m['nav.signOut'] }).click();
  await expect(page.getByRole('heading', { name: m['login.title'] })).toBeVisible();
  const before = emailCount(email);
  await page.getByLabel(m['login.email']).fill(email);
  await screenIsSound(page);
  await page.getByRole('button', { name: m['login.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  const link = await latestLinkTo(email, before);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();

  // A used link does not work twice.
  await page.goto(link);
  await expect(page.getByRole('heading', { name: m['auth.invalid.title'] })).toBeVisible();
  await screenIsSound(page);
  expect(errors.filter((e) => !e.includes('400'))).toEqual([]);
});

test('the staff app sends anyone not signed in to the sign-in page', async ({ page }) => {
  await useLanguage(page, 'es');
  await page.goto('/app/visits');
  await expect(page.getByRole('heading', { name: CATALOG.es['login.title'] })).toBeVisible();
  await screenIsSound(page);
});
