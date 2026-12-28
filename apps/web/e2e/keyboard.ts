// The key that moves focus to the next control of any kind, per engine.
// Chromium's Tab reaches every focusable element. WebKit's reaches buttons and
// links only when its "tab to links" setting is on (Safari's "Press Tab to
// highlight each item"); otherwise Option+Tab (Alt+Tab) does, and with the
// setting on, Option+Tab is the one that skips them. Which one this WebKit
// build does is found once per page, on two buttons of its own, never assumed.
import type { Page } from '@playwright/test';

const found = new WeakMap<Page, { next: string; back: string }>();

async function keys(page: Page): Promise<{ next: string; back: string }> {
  const known = found.get(page);
  if (known) return known;
  if (page.context().browser()?.browserType().name() !== 'webkit') {
    const chromium = { next: 'Tab', back: 'Shift+Tab' };
    found.set(page, chromium);
    return chromium;
  }
  const reaches = async (key: string) => {
    await page.evaluate(() => {
      const probe = document.createElement('div');
      probe.id = 'tab-probe';
      probe.innerHTML = '<button type="button">a</button><button type="button">b</button>';
      document.body.append(probe);
      probe.querySelector('button')?.focus();
    });
    await page.keyboard.press(key);
    return page.evaluate(() => {
      const probe = document.getElementById('tab-probe');
      const second = probe?.querySelectorAll('button')[1];
      const reached = document.activeElement === second;
      probe?.remove();
      return reached;
    });
  };
  const webkit = (await reaches('Tab'))
    ? { next: 'Tab', back: 'Shift+Tab' }
    : { next: 'Alt+Tab', back: 'Alt+Shift+Tab' };
  if (webkit.next === 'Alt+Tab' && !(await reaches('Alt+Tab')))
    throw new Error('neither Tab nor Alt+Tab reaches a button in this WebKit');
  found.set(page, webkit);
  return webkit;
}

/**
 * Finds the keys now, while nothing modal is open: the probe's buttons sit
 * outside any dialog, where a modal dialog lets no focus go.
 */
export async function findTabKeys(page: Page) {
  await keys(page);
}

/** Moves focus to the next control, as Tab does in Chromium. */
export async function tab(page: Page) {
  await page.keyboard.press((await keys(page)).next);
}

/** Moves focus to the previous control, as Shift+Tab does in Chromium. */
export async function shiftTab(page: Page) {
  await page.keyboard.press((await keys(page)).back);
}
