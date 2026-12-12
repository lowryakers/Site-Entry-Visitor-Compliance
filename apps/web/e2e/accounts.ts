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

export async function signUpSite(page: Page, label: string, packId = 'starter'): Promise<Site> {
  const pack = PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error(`no pack ${packId}`);
  const email = `owner-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  // DIAGNOSTIC (claude/iphone-signup-repro only): what happened around the submit.
  const events: string[] = [];
  const at = () => new Date().toISOString().slice(11, 23);
  const onReq = (r: import('@playwright/test').Request) => {
    if (r.url().includes('/api/'))
      events.push(`${at()} > ${r.method()} ${new URL(r.url()).pathname}`);
  };
  const onRes = (r: import('@playwright/test').Response) => {
    if (r.url().includes('/api/'))
      events.push(`${at()} < ${String(r.status())} ${new URL(r.url()).pathname}`);
  };
  const onFail = (r: import('@playwright/test').Request) => {
    events.push(`${at()} x ${new URL(r.url()).pathname} ${r.failure()?.errorText ?? ''}`);
  };
  const onConsole = (msg: import('@playwright/test').ConsoleMessage) => {
    if (msg.type() === 'error' || msg.type() === 'warning')
      events.push(`${at()} console.${msg.type()} ${msg.text().slice(0, 300)}`);
  };
  page.on('request', onReq);
  page.on('response', onRes);
  page.on('requestfailed', onFail);
  page.on('console', onConsole);
  try {
    await page.goto('/signup');
    events.push(`${at()} loaded`);
    const company = page.getByLabel(m['signup.company']);
    const note = async (step: string) => {
      const v = await company.inputValue().catch(() => '?');
      const same = await company
        .evaluate((e) => (e as HTMLElement).dataset.repro === '1')
        .catch(() => false);
      events.push(`${at()} ${step}: company=${JSON.stringify(v)} sameInput=${String(same)}`);
    };
    await company.fill(`Site ${label}`);
    await company.evaluate((e) => {
      (e as HTMLElement).dataset.repro = '1';
    });
    await note('company filled');
    await page.getByLabel(m['signup.location']).fill('Plant 1');
    await note('location filled');
    await page.getByRole('radio', { name: pack.name.en }).check();
    await note('pack chosen');
    const lean = page.getByRole('radio', { name: m['signup.setup.full'] });
    if (await lean.isVisible()) await lean.check();
    await note('setup chosen');
    await page.getByLabel(m['signup.name']).fill('Sam Lee');
    await page.getByLabel(m['signup.email']).fill(email);
    await note('email filled');
    events.push(`${at()} submitting`);
    await page.getByRole('button', { name: m['signup.submit'] }).click();
    events.push(`${at()} clicked`);
    await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  } catch (error) {
    const text = (
      await page
        .locator('body')
        .innerText()
        .catch(() => '?')
    ).replace(/\s+/g, ' ');
    console.log(
      `REPRO ${JSON.stringify({ label, email, url: page.url(), events, text: text.slice(0, 1200) })}`,
    );
    throw error;
  } finally {
    page.off('request', onReq);
    page.off('response', onRes);
    page.off('requestfailed', onFail);
    page.off('console', onConsole);
  }
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await page.getByRole('link', { name: m['nav.qr'], exact: true }).click();
  const url = await page.locator('code').first().textContent();
  if (!url) throw new Error('no QR link');
  return { email, qrPath: new URL(url).pathname };
}
