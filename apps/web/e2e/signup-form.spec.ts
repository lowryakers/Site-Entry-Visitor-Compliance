// The sign-up form's smaller promises: the time zone is chosen from a list
// (the browser's own zone first chosen), a zone the server refuses is said on
// the field, and "Start again" is a clean form.
import { expect, test } from './test.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

test.use({ timezoneId: 'America/Chicago' });

test('the time zone is a list, set to the browser’s own zone', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.goto('/signup');
  const zone = page.getByLabel(m['signup.timezone']);
  await expect(zone).toHaveJSProperty('tagName', 'SELECT');
  await expect(zone).toHaveValue('America/Chicago');
  await expect.poll(() => zone.locator('option').count()).toBeGreaterThan(100);
  await zone.selectOption('Europe/Madrid');
  await expect(zone).toHaveValue('Europe/Madrid');
  await screenIsSound(page);
});

test('a time zone the server refuses is said on the field', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.route('**/api/signup', (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: 'bad_request', message: 'Unknown time zone' } },
    }),
  );
  await page.goto('/signup');
  await page.getByLabel(m['signup.company']).fill('Zone Foods');
  await page.getByRole('radio').first().check();
  const full = page.getByRole('radio', { name: m['signup.setup.full'] });
  if (await full.isVisible()) await full.check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill('zone@example.com');
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  const zone = page.getByLabel(m['signup.timezone']);
  await expect(zone).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(m['signup.timezoneUnknown'])).toBeVisible();
  // Choosing again clears it.
  await zone.selectOption('America/Denver');
  await expect(page.getByText(m['signup.timezoneUnknown'])).toHaveCount(0);
});

test('"Start again" after sending is a clean form', async ({ page }) => {
  await useLanguage(page, 'en');
  await page.route('**/api/signup', (route) => route.fulfill({ json: { sent: true } }));
  await page.goto('/signup');
  await page.getByLabel(m['signup.company']).fill('Again Foods');
  await page.getByLabel(m['signup.location']).fill('North Plant');
  await page.getByRole('radio').first().check();
  const full = page.getByRole('radio', { name: m['signup.setup.full'] });
  if (await full.isVisible()) await full.check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill('again@example.com');
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();

  await page.getByRole('button', { name: m['checkEmail.startAgain'] }).click();
  await expect(page.getByLabel(m['signup.company'])).toHaveValue('');
  await expect(page.getByLabel(m['signup.location'])).toHaveValue(m['signup.defaultLocation']);
  await expect(page.getByLabel(m['signup.name'])).toHaveValue('');
  await expect(page.getByLabel(m['signup.email'])).toHaveValue('');
  for (const radio of await page.getByRole('radio').all()) await expect(radio).not.toBeChecked();
  // Nothing is flagged as missing on a form nobody has submitted yet.
  await expect(page.getByText(m['common.required'])).toHaveCount(0);
});
