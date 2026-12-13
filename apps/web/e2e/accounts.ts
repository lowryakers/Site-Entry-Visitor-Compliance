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
  // DIAGNOSTIC ONLY: what the page fetched and when, printed if sign-up stalls.
  const t0 = Date.now();
  const net: string[] = [];
  page.on('request', (r) => { if (/\/api\/|\.js$/.test(r.url())) net.push(`+${Date.now() - t0}ms start ${r.method()} ${new URL(r.url()).pathname}`); });
  page.on('response', (r) => { if (/\/api\/|\.js$/.test(r.url())) net.push(`+${Date.now() - t0}ms end ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  page.on('requestfailed', (r) => net.push(`+${Date.now() - t0}ms FAILED ${r.url()} ${r.failure()?.errorText}`));
  page.on('console', (c) => net.push(`+${Date.now() - t0}ms console.${c.type()} ${c.text().slice(0, 200)}`));
  page.on('pageerror', (e) => net.push(`+${Date.now() - t0}ms PAGEERROR ${e.message}`));
  const mark = (what: string) => net.push(`+${Date.now() - t0}ms TEST ${what}`);
  await page.goto('/signup');
  await page.getByLabel(m['signup.company']).fill(company);
  await page.getByLabel(m['signup.location']).fill('Plant 1');
  await page.getByRole('radio', { name: pack.name.en }).check();
  const lean = page.getByRole('radio', { name: m['signup.setup.full'] });
  if (await lean.isVisible()) await lean.check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill(email);
  mark('before click');
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  mark('clicked');
  try {
    await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  } catch (err) {
    const state = await page.evaluate(() => ({
      url: location.href,
      fields: [...document.querySelectorAll('input,select,button')].map((e) => {
        const el = e as HTMLInputElement;
        const label = el.labels?.[0]?.textContent ?? el.textContent ?? '';
        return `${el.tagName}${el.type ? `[${el.type}]` : ''} "${label.trim().slice(0, 40)}" value=${JSON.stringify(el.type === 'radio' ? el.value : el.value?.slice(0, 50))}${el.checked ? ' checked' : ''}${el.disabled ? ' DISABLED' : ''}${el.getAttribute('aria-invalid') ? ' INVALID' : ''}`;
      }),
      notices: [...document.querySelectorAll('[role=alert],[role=status],.text-danger,[id$=-error]')].map((e) => e.textContent?.trim()).filter(Boolean),
      headings: [...document.querySelectorAll('h1,h2')].map((e) => e.textContent),
    }));
    console.log(`\n######## SIGNUP STALL ${label}\n${JSON.stringify(state, null, 1)}\n${net.join('\n')}\n########`);
    throw err;
  }
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await page.getByRole('link', { name: m['nav.qr'], exact: true }).click();
  const url = await page.locator('code').first().textContent();
  if (!url) throw new Error('no QR link');
  return { email, qrPath: new URL(url).pathname };
}
