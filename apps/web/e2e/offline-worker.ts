// What a page reloaded with no signal gets from its service worker (decisions
// 0071, 0090, 0094), checked without a reload. Playwright's WebKit cannot load
// a page while offline, even one a worker answers from its cache ("WebKit
// encountered an internal error"); Safari itself does. So the reload tests run
// in Chromium, and these variants, which run everywhere, check the same
// behaviour with the network off and no page load: the worker controls the
// page, has its page and every built file the page has loaded, and serves
// those files with no network; what was kept survives the screens being
// opened again in the app, and is sent once the signal is back.
import type { Page } from '@playwright/test';

export interface WorkerCaches {
  /** The cache holding the page itself, and the address it is kept under. */
  shell: string;
  shellUrl: string;
  /** The cache holding the page's built files. */
  files: string;
}

export const ENTRY_WORKER: WorkerCaches = {
  shell: 'entrisa-entry-shell',
  shellUrl: '/e/',
  files: 'entrisa-entry-files',
};
export const APP_WORKER: WorkerCaches = {
  shell: 'entrisa-app-shell',
  shellUrl: '/app',
  files: 'entrisa-app-files',
};

/** Waits, with signal, until the worker controls the page and keeps its page and every file it loaded. */
export const workerKeepsThePage = (page: Page, caches: WorkerCaches) =>
  page.waitForFunction(async ({ shell, shellUrl, files }) => {
    if (!navigator.serviceWorker.controller) return false;
    const saved = await (await window.caches.open(shell)).match(shellUrl);
    const kept = (await (await window.caches.open(files)).keys()).map((r) => r.url);
    const loaded = performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .filter((n) => n.startsWith(`${location.origin}/assets/`));
    return Boolean(saved) && loaded.length > 0 && loaded.every((u) => kept.includes(u));
  }, caches);

/**
 * With the network off: every built file the page has loaded, fetched from the
 * page, as a reload would. Returns those that did not come back (none, when
 * the worker serves them all), and whether the page itself is still kept.
 */
export const servedWithNoNetwork = (page: Page, caches: WorkerCaches) =>
  page.evaluate(async ({ shell, shellUrl }) => {
    const loaded = [
      ...new Set(
        performance
          .getEntriesByType('resource')
          .map((e) => e.name)
          .filter((n) => n.startsWith(`${location.origin}/assets/`)),
      ),
    ];
    const missing: string[] = [];
    for (const url of loaded) {
      const ok = await fetch(url).then(
        (r) => r.ok,
        () => false,
      );
      if (!ok) missing.push(new URL(url).pathname);
    }
    const pageKept = Boolean(await (await window.caches.open(shell)).match(shellUrl));
    return { controlled: navigator.serviceWorker.controller !== null, pageKept, missing };
  }, caches);

/** Opens a screen of the app as its own links do: no page load (the router follows pushState). */
export const openInApp = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState(null, '', to);
  }, path);
