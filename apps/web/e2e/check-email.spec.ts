// "Check your email" is never a dead end: the link can be sent again, or the
// email corrected.
import { expect, test } from './test.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { emailCount } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;

test('after sign-up the link can be sent again, once every 30 seconds, or the email changed', async ({
  page,
}, info) => {
  const starter = PACKS.find((p) => p.id === 'starter');
  await useLanguage(page, 'en');
  const email = `again-${info.project.name}-${Date.now()}@example.com`;
  await page.goto('/signup');
  await page.getByLabel(m['signup.company']).fill('Again Foods');
  await page.getByLabel(m['signup.location']).fill('Plant 1');
  await page.getByRole('radio', { name: starter?.name.en ?? '' }).check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill(email);
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  await expect.poll(() => emailCount(email)).toBe(1);
  await screenIsSound(page);

  const resend = page.getByRole('button', { name: m['checkEmail.resend'] });
  await resend.click();
  await expect(page.getByRole('status')).toHaveText(m['checkEmail.sentAgain']);
  await expect(resend).toBeDisabled();
  await expect.poll(() => emailCount(email)).toBe(2);

  await page.getByRole('button', { name: m['checkEmail.startAgain'] }).click();
  await expect(page.getByRole('heading', { name: m['signup.title'] })).toBeVisible();
});
