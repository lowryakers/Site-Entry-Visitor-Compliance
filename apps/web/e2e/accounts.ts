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
    // Everything inside the page, with no extra round trips between steps: every
    // input event, every value written to an input (React's writes included),
    // and any input added to or taken off the page.
    await page.addInitScript(() => {
      const log: string[] = [];
      (window as unknown as { __repro: string[] }).__repro = log;
      const now = () => String(Math.round(performance.now()));
      const name = (el: HTMLInputElement) =>
        el.labels?.[0]?.textContent.trim().slice(0, 20) ?? el.type;
      const proto = HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc?.set && desc.get) {
        const { get, set } = desc;
        Object.defineProperty(proto, 'value', {
          configurable: true,
          enumerable: desc.enumerable ?? false,
          get(this: HTMLInputElement) {
            return get.call(this) as string;
          },
          set(this: HTMLInputElement, v: string) {
            const before = get.call(this) as string;
            if (before !== v && this.type !== 'radio' && this.type !== 'checkbox') {
              const stack = (new Error().stack ?? '').split('\n').slice(2, 6).join(' | ');
              log.push(
                `${now()} set ${name(this)}: ${JSON.stringify(before)} -> ${JSON.stringify(v)} @ ${stack.slice(0, 400)}`,
              );
            }
            set.call(this, v);
          },
        });
      }
      document.addEventListener(
        'input',
        (e) => {
          const el = e.target as HTMLInputElement;
          log.push(`${now()} input ${name(el)}=${JSON.stringify(el.value)}`);
        },
        true,
      );
      new MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.removedNodes)
            if (n instanceof Element && (n.matches('input') || n.querySelector('input')))
              log.push(`${now()} removed ${n.tagName} with inputs`);
          for (const n of r.addedNodes)
            if (n instanceof Element && (n.matches('input') || n.querySelector('input')))
              log.push(`${now()} added ${n.tagName} with inputs`);
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto('/signup');
    events.push(`${at()} loaded`);
    await page.getByLabel(m['signup.company']).fill(`Site ${label}`);
    await page.getByLabel(m['signup.location']).fill('Plant 1');
    await page.getByRole('radio', { name: pack.name.en }).check();
    const lean = page.getByRole('radio', { name: m['signup.setup.full'] });
    if (await lean.isVisible()) await lean.check();
    await page.getByLabel(m['signup.name']).fill('Sam Lee');
    await page.getByLabel(m['signup.email']).fill(email);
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
    const inPage = await page
      .evaluate(() => (window as unknown as { __repro?: string[] }).__repro ?? [])
      .catch(() => ['(no log)']);
    const company = await page
      .getByLabel(m['signup.company'])
      .inputValue()
      .catch(() => '?');
    console.log(
      `REPRO ${JSON.stringify({ label, email, url: page.url(), company, events, inPage, text: text.slice(0, 600) })}`,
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
