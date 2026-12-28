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
import { expect } from './test.ts';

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
 * With the network off: every built file the page has loaded, looked up in the
 * worker's cache as the worker looks it up, and fetched from the page, as a
 * reload would. Returns those not cached and those that did not come back
 * (none of each, when the worker serves them all), and whether the page itself
 * is still kept.
 */
export const servedWithNoNetwork = (page: Page, caches: WorkerCaches) =>
  page.evaluate(async ({ shell, shellUrl, files }) => {
    const loaded = [
      ...new Set(
        performance
          .getEntriesByType('resource')
          .map((e) => e.name)
          .filter((n) => n.startsWith(`${location.origin}/assets/`)),
      ),
    ];
    const kept = await window.caches.open(files);
    const notCached: string[] = [];
    const notServed: string[] = [];
    for (const url of loaded) {
      const path = new URL(url).pathname;
      if (!(await kept.match(url, { ignoreVary: true }))) notCached.push(path);
      const ok = await fetch(url).then(
        (r) => r.ok,
        () => false,
      );
      if (!ok) notServed.push(path);
    }
    const pageKept = Boolean(await (await window.caches.open(shell)).match(shellUrl));
    return {
      controlled: navigator.serviceWorker.controller !== null,
      pageKept,
      notCached,
      notServed,
    };
  }, caches);

/**
 * The worker can answer for the page with the network off: it controls it,
 * keeps it, and has every file it loaded; in Chromium each of those files is
 * also fetched from the page and comes back. Playwright's WebKit failed most
 * of those fetches with the network off while the worker had every file (3
 * runs of 4 in CI, on the same commit), the same harness limit that stops it
 * from loading the page itself offline; there the cache is read directly.
 */
export async function expectServedWithNoNetwork(page: Page, caches: WorkerCaches) {
  const served = await servedWithNoNetwork(page, caches);
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  expect({ ...served, notServed: webkit ? [] : served.notServed }).toEqual({
    controlled: true,
    pageKept: true,
    notCached: [],
    notServed: [],
  });
}

/**
 * In WebKit only, with signal: every script the worker keeps is loaded into
 * the page, so the screens opened later with the network off need no fetch.
 * Playwright's WebKit fails a page's requests with the network off even where
 * the worker holds the file (see above), so a screen whose code was not yet
 * loaded would fall back to the paper-sheet notice there, a harness limit
 * (Chromium loads it from the worker, and Safari does). The worker keeping
 * every one of those files is still checked, by `expectServedWithNoNetwork`.
 */
export async function loadKeptScriptsInWebKit(page: Page, caches: WorkerCaches) {
  if (page.context().browser()?.browserType().name() !== 'webkit') return;
  await page.evaluate(async ({ files }) => {
    const kept = await window.caches.open(files);
    const scripts = (await kept.keys())
      .map((r) => new URL(r.url))
      .filter((u) => u.origin === location.origin && u.pathname.endsWith('.js'))
      .map((u) => u.pathname);
    await Promise.all(scripts.map((s) => import(/* @vite-ignore */ s)));
  }, caches);
}

/** Opens a screen of the app as its own links do: no page load (the router follows pushState). */
export const openInApp = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState(null, '', to);
  }, path);
