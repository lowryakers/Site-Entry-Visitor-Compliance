// The optional mobile number at sign-up (decision 0023): hidden until phone
// capture is switched on, last on the form, and sent only with the ticked box.
import { SMS_CONSENT } from '@app/shared/leads';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;

async function fillRequired(page: Page) {
  const starter = PACKS.find((p) => p.id === 'starter');
  await page.getByLabel(m['signup.company']).fill('Phone Foods');
  await page.getByRole('radio', { name: starter?.name.en ?? '' }).check();
  const full = page.getByRole('radio', { name: m['signup.setup.full'] });
  if (await full.isVisible()) await full.check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill('sam@example.com');
}

/** Answers sign-up itself, and hands back what the form sent. */
async function captureSignUp(page: Page) {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/signup', async (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ json: { sent: true } });
  });
  return sent;
}

test('the phone field stays hidden while phone capture is off', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.goto('/signup');
  await expect(page.getByLabel(m['signup.email'])).toBeVisible();
  await expect(page.getByLabel(new RegExp(m['signup.phone']))).toHaveCount(0);
});

test('with phone capture on: last, optional, and sent only with the ticked box', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await page.route('**/api/leads/config', (route) =>
    route.fulfill({ json: { phoneCapture: true } }),
  );
  const sent = await captureSignUp(page);
  await page.goto('/signup');
  const phone = page.getByLabel(new RegExp(m['signup.phone']));
  await expect(phone).toBeVisible();
  await expect(page.getByText(m['signup.phoneHint'])).toBeVisible();
  // Last on the form: after the email.
  const fields = page.locator('form#signup input:not([type=radio]):not([type=checkbox])');
  await expect(fields.last()).toHaveAttribute('type', 'tel');

  // The box appears only once a number is typed, and is never pre-ticked.
  const box = page.getByRole('checkbox', { name: SMS_CONSENT.text.en });
  await expect(box).toHaveCount(0);
  await fillRequired(page);
  await phone.fill('(801) 555-0123');
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  await screenIsSound(page);

  // A number without the box is not sent at all.
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).not.toHaveProperty('phone');
  expect(sent[0]).not.toHaveProperty('smsConsent');
});

test('with the box ticked, the number and the consent version are sent', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.route('**/api/leads/config', (route) =>
    route.fulfill({ json: { phoneCapture: true } }),
  );
  const sent = await captureSignUp(page);
  await page.goto('/signup');
  await fillRequired(page);
  await page.getByLabel(new RegExp(m['signup.phone'])).fill('801 555 0123');
  await page.getByRole('checkbox', { name: SMS_CONSENT.text.en }).check();
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({
    phone: '801 555 0123',
    smsConsent: { granted: true, textVersion: SMS_CONSENT.version },
  });
});

test('a number we cannot text, with the box ticked, is caught on the form', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.route('**/api/leads/config', (route) =>
    route.fulfill({ json: { phoneCapture: true } }),
  );
  const sent = await captureSignUp(page);
  await page.goto('/signup');
  await fillRequired(page);
  await page.getByLabel(new RegExp(m['signup.phone'])).fill('020 7946 0958');
  await page.getByRole('checkbox', { name: SMS_CONSENT.text.en }).check();
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect(page.getByText(m['signup.phoneInvalid'])).toBeVisible();
  expect(sent).toEqual([]);
  await screenIsSound(page);
});
