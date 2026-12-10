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

// TEMPORARY DIAGNOSTIC: records what the sign-up page did with each fill.
async function trace(page: Page) {
  await page.addInitScript(() => {
    const t0 = performance.now();
    const log: string[] = [];
    (window as unknown as { __trace: string[] }).__trace = log;
    const at = () => `${String(Math.round(performance.now() - t0))}ms`;
    const who = (el: EventTarget | null) => {
      if (!(el instanceof Element)) return String(el);
      const id = el.id ? `#${el.id}` : '';
      const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      return `${el.tagName.toLowerCase()}${id}${label ? `(${label.textContent ?? ''})` : ''}`;
    };
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      log.push(`${at()} fetch start ${url}`);
      try {
        const res = await realFetch(input, init);
        log.push(`${at()} fetch done ${url} ${String(res.status)}`);
        return res;
      } catch (err) {
        log.push(`${at()} fetch failed ${url} ${String(err)}`);
        throw err;
      }
    };
    for (const type of ['input', 'change', 'focusin', 'focusout', 'beforeinput']) {
      document.addEventListener(
        type,
        (e) => {
          const target = e.target as HTMLInputElement | null;
          const value = target && 'value' in target ? JSON.stringify(target.value) : '';
          const related = 'relatedTarget' in e ? ` related=${who((e as FocusEvent).relatedTarget)}` : '';
          log.push(`${at()} ${type} ${who(e.target)} value=${value} trusted=${String(e.isTrusted)}${related}`);
        },
        true,
      );
    }
    document.addEventListener('DOMContentLoaded', () => {
      log.push(`${at()} DOMContentLoaded`);
      new MutationObserver((records) => {
        for (const r of records) {
          for (const n of r.addedNodes)
            if (n instanceof Element && (n.matches('input') || n.querySelector('input')))
              log.push(`${at()} added ${String(n.querySelectorAll('input').length + (n.matches('input') ? 1 : 0))} input(s) in ${who(n)}`);
          for (const n of r.removedNodes)
            if (n instanceof Element && (n.matches('input') || n.querySelector('input')))
              log.push(`${at()} removed input(s) in ${who(n)}`);
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    });
  });
}

export async function signUpSite(page: Page, label: string, packId = 'starter'): Promise<Site> {
  const pack = PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error(`no pack ${packId}`);
  const email = `owner-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await trace(page);
  const readback: string[] = [];
  const fill = async (key: 'signup.company' | 'signup.location' | 'signup.name' | 'signup.email', value: string) => {
    const field = page.getByLabel(m[key]);
    await field.fill(value);
    const now = await field.inputValue();
    readback.push(`${key}: filled ${JSON.stringify(value)}, read back ${JSON.stringify(now)}`);
  };
  await page.goto('/signup');
  await fill('signup.company', `Site ${label}`);
  await fill('signup.location', 'Plant 1');
  await page.getByRole('radio', { name: pack.name.en }).check();
  const lean = page.getByRole('radio', { name: m['signup.setup.full'] });
  if (await lean.isVisible()) await lean.check();
  await fill('signup.name', 'Sam Lee');
  await fill('signup.email', email);
  const before = await page.getByLabel(m['signup.company']).inputValue();
  readback.push(`company before submit: ${JSON.stringify(before)}`);
  const dump = async (why: string) => {
    const events = await page.evaluate(() => (window as unknown as { __trace?: string[] }).__trace ?? []);
    console.log(`\n=== SIGNUP TRACE (${why}) ${label} ===\n${readback.join('\n')}\n${events.join('\n')}\n=== END ===\n`);
  };
  if (readback.some((l) => /filled (".*"), read back (?!\1)/.test(l)) || before !== `Site ${label}`)
    await dump('mismatch');
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  try {
    await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  } catch (err) {
    await dump('failed');
    throw err;
  }
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await page.getByRole('link', { name: m['nav.qr'], exact: true }).click();
  const url = await page.locator('code').first().textContent();
  if (!url) throw new Error('no QR link');
  return { email, qrPath: new URL(url).pathname };
}
