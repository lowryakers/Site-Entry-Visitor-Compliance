// Setup → the site's color and welcome line: a live preview, a refusal with a
// suggestion for a color nobody could read, and what is saved reaching the
// site's own visitors.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, staffNav, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

test('an owner picks a readable color and a welcome line, and visitors see them', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `brand-${info.project.name}`);
  await (await staffNav(page)).getByRole('link', { name: m['nav.setup'], exact: true }).click();
  const hex = page.getByLabel(m['branding.color.hex']);
  await expect(hex).toBeVisible();
  await expect(hex).toHaveValue('');

  // A color nobody could read: refused, with a suggestion, and Save stays off.
  await hex.fill('#FF0000');
  await expect(
    page.getByText(m['branding.color.fail'].replace('{suggested}', '#FF0A0A')),
  ).toBeVisible();
  const saveColor = page.getByRole('button', { name: m['branding.color.save'] });
  await expect(saveColor).toBeDisabled();
  // Even showing a refused color, the page itself stays accessible.
  await screenIsSound(page);
  await page
    .getByRole('button', {
      name: m['branding.color.useSuggested'].replace('{suggested}', '#FF0A0A'),
    })
    .click();
  await expect(hex).toHaveValue('#FF0A0A');

  // A good one: the preview and the contrast line, then saved.
  await hex.fill('1a73e8');
  await expect(
    page.getByText(
      m['branding.color.pass']
        .replace('{ratio}', '4.5')
        .replace('{text}', m['branding.color.textWhite']),
    ),
  ).toBeVisible();
  const preview = page.getByRole('group', { name: m['branding.preview'] }).first();
  await expect(preview).toBeVisible();
  await screenIsSound(page);
  await expect(saveColor).toBeEnabled();
  await saveColor.click();
  // Saved, said quietly beside the button, which waits for the next change.
  await expect(saveColor.locator('xpath=../..').getByRole('status')).toHaveText(m['setup.saved']);
  await expect(saveColor).toBeDisabled();
  await expect(page.getByRole('button', { name: m['branding.color.reset'] })).toBeVisible();

  // The welcome line: plain text only, counted, previewed, saved.
  const english = page
    .getByRole('group', { name: m['branding.welcome.title'] })
    .getByLabel(m['setup.english']);
  await english.fill('<b>Welcome</b>');
  await expect(page.getByText(m['branding.welcome.plain'])).toBeVisible();
  await english.fill('Welcome to the plant. Hard hats past the yellow line.');
  await expect(page.getByText('53/140')).toBeVisible();
  await page
    .getByRole('group', { name: m['branding.welcome.title'] })
    .getByLabel(m['setup.spanish'])
    .fill('Bienvenido a la planta.');
  await expect(page.getByText(m['branding.welcome.legal'])).toBeVisible();
  await screenIsSound(page);
  await page.getByRole('button', { name: m['branding.welcome.save'] }).click();
  await expect(page.getByRole('button', { name: m['branding.welcome.remove'] })).toBeVisible();

  // The site's own visitors: the bar in its color, and the welcome line.
  await page.goto(site.qrPath);
  await expect(
    page.getByText('Welcome to the plant. Hard hats past the yellow line.'),
  ).toBeVisible();
  expect(
    await page
      .locator('header')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe('rgb(26, 115, 232)');
  await screenIsSound(page);
});

test('the first-run checklist keeps the logo only', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `brand-firstrun-${info.project.name}`);
  await page.goto('/app');
  await expect(page.getByText(m['start.logo'])).toBeVisible();
  await expect(page.getByLabel(m['branding.color.hex'])).toHaveCount(0);
});
