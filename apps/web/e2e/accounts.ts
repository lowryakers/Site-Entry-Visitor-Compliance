// Signing up a site through the browser, the way a customer does.
import { expect, type Page } from '@playwright/test';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;

export interface Site {
  email: string;
  /** Path of the site's QR link, e.g. /e/abc… */
  qrPath: string;
}

export async function signUpSite(
  page: Page,
  label: string,
  packId = 'starter',
  company = `Site ${label}`,
): Promise<Site> {
  const pack = PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error(`no pack ${packId}`);
  const email = `owner-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await page.goto('/signup');
  await page.getByLabel(m['signup.company']).fill(company);
  await page.getByLabel(m['signup.location']).fill('Plant 1');
  await page.getByRole('radio', { name: pack.name.en }).check();
  const lean = page.getByRole('radio', { name: m['signup.setup.full'] });
  if (await lean.isVisible()) await lean.check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill(email);
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await page.getByRole('link', { name: m['nav.qr'], exact: true }).click();
  const url = await page.locator('code').first().textContent();
  if (!url) throw new Error('no QR link');
  return { email, qrPath: new URL(url).pathname };
}
