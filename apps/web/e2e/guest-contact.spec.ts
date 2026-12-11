// A visitor gives a way to be reached (decision 0044): an email or a mobile
// phone, one is enough. Nothing on the details screen is folded away.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { LANGUAGES } from '@app/shared/locale';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, entryUrl, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const driver = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find((t) => t.key === 'driver');

async function toDetails(page: Page, language: 'en' | 'es' = 'en') {
  if (!driver) throw new Error('starter pack has no driver');
  await page.goto(entryUrl('starter'));
  const again = page.getByRole('button', { name: CATALOG[language]['entry.someoneElse'] });
  const type = page.getByRole('button', { name: driver.name[language] });
  await expect(again.or(type).first()).toBeVisible();
  if (await again.isVisible()) await again.click();
  await type.click();
  await expect(page.getByLabel(CATALOG[language]['details.firstName'])).toBeVisible();
}

async function finish(page: Page) {
  if (!driver) throw new Error('starter pack has no driver');
  const m = CATALOG.en;
  await answerAll(page, driver.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < driver.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
}

test('with no email and no phone, Continue stops, says so and moves focus to the phone', async ({
  page,
}) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await toDetails(page);
  await page.getByLabel(m['details.firstName']).fill('Ana');
  await page.getByLabel(m['details.lastName']).fill('Ruiz');
  await page.getByRole('button', { name: m['common.continue'] }).click();

  // Announced at once, under the group's question.
  await expect(page.getByRole('alert')).toHaveText(m['details.contactRequired']);
  const phone = page.getByLabel(m['details.phone']);
  const email = page.getByLabel(m['details.email']);
  await expect(phone).toBeFocused();
  await expect(phone).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  // Each field points at the message that explains it.
  const alertId = await page.getByRole('alert').getAttribute('id');
  expect(await phone.getAttribute('aria-describedby')).toContain(alertId);
  expect(await email.getAttribute('aria-describedby')).toContain(alertId);
  await expect(page.getByRole('heading', { name: m['details.title'] })).toBeVisible();
  await screenIsSound(page);
});

test('with nothing filled in, focus goes to the first name', async ({ page }) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await toDetails(page);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByLabel(m['details.firstName'])).toBeFocused();
  await expect(page.getByText(m['details.contactRequired'])).toBeVisible();
});

test('a typed phone or email that is wrong is pointed out, never dropped', async ({ page }) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await toDetails(page);
  await page.getByLabel(m['details.firstName']).fill('Ana');
  await page.getByLabel(m['details.lastName']).fill('Ruiz');
  await fillContact(page, 'en', { phone: '12345', email: 'ana@example.com' });
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByText(m['details.phoneInvalid'])).toBeVisible();
  await expect(page.getByLabel(m['details.phone'])).toBeFocused();
  await expect(page.getByLabel(m['details.phone'])).toHaveValue('12345');

  await fillContact(page, 'en', { phone: '', email: 'ana@example' });
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByText(m['details.emailInvalid'])).toBeVisible();
  await expect(page.getByLabel(m['details.email'])).toBeFocused();
  await expect(page.getByLabel(m['details.email'])).toHaveValue('ana@example');
});

test('a phone alone is enough', async ({ page }) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await toDetails(page);
  await page.getByLabel(m['details.firstName']).fill('Pho');
  await page.getByLabel(m['details.lastName']).fill('Only');
  await fillContact(page, 'en', { phone: '+1 (435) 851-0275' });
  await finish(page);
});

test('an email alone is enough', async ({ page }) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await toDetails(page);
  await page.getByLabel(m['details.firstName']).fill('Em');
  await page.getByLabel(m['details.lastName']).fill('Only');
  await fillContact(page, 'en', { email: `em-${Date.now()}@example.com` });
  await finish(page);
});

for (const language of LANGUAGES) {
  test(`${language}: the details screen hides nothing, reads well and fits a 390px phone`, async ({
    page,
  }) => {
    const m = CATALOG[language];
    await page.setViewportSize({ width: 390, height: 844 });
    await useLanguage(page, language);
    await toDetails(page, language);
    // No folded "More details": every field is in view, company last.
    await expect(page.locator('details, summary')).toHaveCount(0);
    await expect(page.getByRole('group', { name: m['details.contactLegend'] })).toBeVisible();
    await expect(page.getByText(m['details.contactHint'])).toBeVisible();
    for (const field of ['details.phone', 'details.email', 'details.company'] as const)
      await expect(page.getByLabel(m[field])).toBeVisible();
    // Phone before email, both before the company.
    const top = async (key: 'details.phone' | 'details.email' | 'details.company') =>
      (await page.getByLabel(m[key]).boundingBox())?.y ?? 0;
    expect(await top('details.phone')).toBeLessThan(await top('details.email'));
    expect(await top('details.email')).toBeLessThan(await top('details.company'));
    // The keyboards that fit each field.
    await expect(page.getByLabel(m['details.phone'])).toHaveAttribute('inputmode', 'tel');
    await expect(page.getByLabel(m['details.email'])).toHaveAttribute('inputmode', 'email');
    await expect(page.getByLabel(m['details.email'])).toHaveAttribute('autocapitalize', 'none');
    await expect(page.getByLabel(m['details.email'])).toHaveAttribute('spellcheck', 'false');
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    // With the error showing too.
    await page.getByRole('button', { name: m['common.continue'] }).click();
    await expect(page.getByText(m['details.contactRequired'])).toBeVisible();
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  });
}
