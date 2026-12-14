// The visitor check-in page on a slow phone connection (decision 0070): Slow 4G
// and a CPU four times slower, as Chrome's DevTools set them, on the Android
// project (Chromium, where the DevTools protocol can throttle). Largest
// Contentful Paint must be 2.5 seconds or less, the "good" line of Core Web
// Vitals. The figure is printed on every run, pass or fail.
//
// A cold phone: its own context, nothing cached, the first screen a visitor
// sees from the QR code (the visitor types to choose from), in English.
import { expect, test } from './test.ts';
import { useLanguage } from './flows.ts';
import { CATALOG, entryUrl } from './packs.ts';

/** Largest Contentful Paint's "good" line, in milliseconds. */
const LCP_BUDGET_MS = 2_500;

/**
 * Chrome DevTools' "Slow 4G" preset (its network panel's own numbers): 1.6
 * Mbps down, 750 kbps up, 150 ms round trip times its 3.75 latency factor,
 * each throughput at 90%.
 */
const SLOW_4G = {
  offline: false,
  latency: 150 * 3.75,
  downloadThroughput: ((1.6 * 1000 * 1000) / 8) * 0.9,
  uploadThroughput: ((750 * 1000) / 8) * 0.9,
  connectionType: 'cellular4g',
} as const;
const CPU_SLOWDOWN = 4;

test('the visitor check-in page paints within 2.5 s on Slow 4G with a 4x slower CPU', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone-android', 'measured on the Android project (Chromium)');
  await useLanguage(page, 'en');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', SLOW_4G);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  // Every LCP candidate the browser reports, from the first paint on.
  await page.addInitScript(() => {
    const w = window as unknown as { lcp: { at: number; element: string }[] };
    w.lcp = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { element?: Element })[])
        w.lcp.push({
          at: entry.startTime,
          element: `${entry.element?.tagName ?? '?'} "${entry.element?.textContent.slice(0, 40) ?? ''}"`,
        });
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });

  await page.goto(entryUrl('starter'));
  await expect(page.getByRole('heading', { name: CATALOG.en['entry.chooseType'] })).toBeVisible();
  // Two frames after the first screen: its paint has been reported.
  const candidates = await page.evaluate(
    () =>
      new Promise<{ at: number; element: string }[]>((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            resolve((window as unknown as { lcp: { at: number; element: string }[] }).lcp);
          }),
        );
      }),
  );
  const last = candidates.at(-1);
  const lcp = Math.round(last?.at ?? Number.NaN);
  const line = `Largest Contentful Paint, visitor check-in, Slow 4G + ${String(CPU_SLOWDOWN)}x CPU: ${String(lcp)} ms (budget ${String(LCP_BUDGET_MS)} ms), element ${last?.element ?? 'none'}`;
  console.log(line);
  info.annotations.push({ type: 'LCP', description: line });
  expect(lcp).toBeLessThanOrEqual(LCP_BUDGET_MS);
});
