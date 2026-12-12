// DIAGNOSTIC ONLY (branch claude/video-v5-webkit-diag, never merged): what
// WebKit's player does when its video answers 404, over time.
import { test } from '@playwright/test';

for (const width of [390, 1280])
  test(`404 timeline at ${String(width)}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      const log: string[] = [];
      (window as unknown as { diag: string[] }).diag = log;
      const t0 = performance.now();
      const at = () => (performance.now() - t0).toFixed(0);
      document.addEventListener('DOMContentLoaded', () => {
        const v = document.querySelector('video');
        if (!v) return;
        const names = ['loadstart', 'error', 'abort', 'emptied', 'stalled', 'suspend', 'loadedmetadata', 'canplay', 'play', 'playing', 'waiting'];
        for (const n of names)
          v.addEventListener(n, (e) => log.push(`${at()} ${n} target=${(e.target as Element).tagName} ns=${String(v.networkState)} rs=${String(v.readyState)} err=${String(v.error?.code ?? '-')} src=${v.currentSrc.split('/').pop() ?? ''}`), true);
        let last = '';
        const poll = () => {
          const s = `ns=${String(v.networkState)} rs=${String(v.readyState)} err=${String(v.error?.code ?? '-')} start-error=${v.closest('.how-player')?.getAttribute('data-start-error') ?? '-'} status=${document.querySelector('.how-status')?.textContent ?? ''}`;
          if (s !== last) log.push(`${at()} poll ${s}`);
          last = s;
          if (performance.now() - t0 < 12000) setTimeout(poll, 50);
        };
        poll();
      });
    });
    const requests: string[] = [];
    page.on('request', (r) => { if (r.url().endsWith('.mp4')) requests.push(`req ${r.url().split('/').pop() ?? ''} range=${r.headers().range ?? '-'}`); });
    await page.route('**/media/*.mp4', (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    const diag = await page.evaluate(() => (window as unknown as { diag: string[] }).diag);
    console.log(`DIAG ${String(width)} requests: ${requests.join(' | ')}`);
    for (const line of diag) console.log(`DIAG ${String(width)} ${line}`);
    // Then press play and watch 10 s more.
    await page.evaluate(() => { const v = document.querySelector('video'); if (v) { v.muted = true; void v.play().catch((e: Error) => (window as unknown as { diag: string[] }).diag.push(`play() rejected ${e.name}`)); } });
    await page.waitForTimeout(10000);
    const after = await page.evaluate(() => (window as unknown as { diag: string[] }).diag);
    for (const line of after.slice(diag.length)) console.log(`DIAG ${String(width)} after-play ${line}`);
  });
