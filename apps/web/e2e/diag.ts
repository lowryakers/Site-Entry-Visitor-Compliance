// DIAGNOSTIC ONLY (branch claude/axe-hang-diag-*): never merged.
// Logs, per test, a timeline of the page: a main-thread heartbeat, media and
// track events, /media/ requests, and each step of the axe scan. When a scan
// takes over 8 s it probes whether the page, a new page in the same context
// and a new context still answer.
import AxeBuilder from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export function makeLog(info: TestInfo) {
  const start = Date.now();
  const id = `${info.title.replace('public scan ', 'z').slice(0, 3)}#${String(info.repeatEachIndex)}w${String(info.workerIndex)}`;
  const lines: string[] = [];
  const log = (s: string) => {
    const line = `DIAG ${id} +${String(Date.now() - start)}ms ${s}`;
    lines.push(line);
    console.log(line);
  };
  return { log, lines };
}

/** Every context and page still open in this worker's browser. */
export function logOpen(page: Page, log: (s: string) => void) {
  const browser = page.context().browser();
  if (!browser) return;
  const contexts = browser.contexts();
  const pages = contexts.flatMap((c) => c.pages());
  const paths = pages.map((p) => {
    try {
      return new URL(p.url()).pathname;
    } catch {
      return p.url();
    }
  });
  log(
    `open: ${String(contexts.length)} contexts, ${String(pages.length)} pages: ${paths.join(' ')}`.slice(
      0,
      1500,
    ),
  );
}

/** DIAG_LEAK: leave pages open, as the specs that open their own contexts do. */
export async function leak(page: Page) {
  const browser = page.context().browser();
  if (!process.env.DIAG_LEAK || !browser) return;
  for (const path of ['/e/e2e_starter_entry_token']) {
    const context = await browser.newContext({ baseURL: 'http://localhost:4173' });
    const p = await context.newPage();
    await p.goto(path);
  }
}

export async function watchPage(page: Page, log: (s: string) => void) {
  let lastBeat = 0;
  page.on('console', (m) => {
    const t = m.text();
    if (t.startsWith('HB ')) {
      lastBeat = Date.now();
      return;
    }
    if (t.startsWith('EV ')) log(`page ${t}`);
  });
  page.on('crash', () => log('PAGE CRASH'));
  page.on('close', () => log('page close'));
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) log(`navigated ${new URL(f.url()).pathname}`);
  });
  page.on('load', () => log('load'));
  page.on('request', (r) => {
    const p = new URL(r.url()).pathname;
    if (p.startsWith('/media/') || p.startsWith('/site/')) log(`req ${p}`);
  });
  page.on('requestfinished', (r) => {
    const p = new URL(r.url()).pathname;
    if (p.startsWith('/media/') || p.startsWith('/site/')) log(`done ${p}`);
  });
  page.on('requestfailed', (r) => {
    const p = new URL(r.url()).pathname;
    if (p.startsWith('/media/')) log(`failed ${p} ${r.failure()?.errorText ?? ''}`);
  });
  await page.addInitScript(() => {
    const t0 = performance.now();
    setInterval(() => {
      console.log(`HB ${String(Math.round(performance.now() - t0))}`);
    }, 250);
    for (const type of [
      'loadstart',
      'loadedmetadata',
      'loadeddata',
      'canplay',
      'canplaythrough',
      'suspend',
      'stalled',
      'abort',
      'emptied',
      'error',
      'waiting',
    ])
      document.addEventListener(
        type,
        (e) => {
          const v = e.target as HTMLVideoElement;
          console.log(
            `EV ${type} ns${String(v.networkState)} rs${String(v.readyState)} @${String(Math.round(performance.now() - t0))}`,
          );
        },
        true,
      );
    document.addEventListener(
      'load',
      (e) => {
        if ((e.target as Element).tagName === 'TRACK')
          console.log(`EV track-load @${String(Math.round(performance.now() - t0))}`);
      },
      true,
    );
  });
  return { sinceBeat: () => (lastBeat ? Date.now() - lastBeat : -1) };
}

const race = <T>(p: Promise<T>, ms: number): Promise<T | string> =>
  Promise.race([
    p,
    new Promise<string>((r) =>
      setTimeout(() => {
        r(`no answer in ${String(ms)}ms`);
      }, ms),
    ),
  ]);

export async function diagAxe(
  page: Page,
  log: (s: string) => void,
  sinceBeat: () => number,
): Promise<void> {
  const builder = new AxeBuilder({ page }).withTags(tags);
  let done = false;
  const watchdog = setTimeout(() => {
    void (async () => {
      if (done) return;
      log(`STALL: analyze over 8s; last heartbeat ${String(sinceBeat())}ms ago; url ${page.url()}`);
      log(`probe page.evaluate(1): ${String(await race(page.evaluate('1'), 3000))}`);
      log(
        `probe utility (page.title): ${String(await race(page.title(), 3000))}; heartbeat ${String(sinceBeat())}ms ago`,
      );
      try {
        const other = await race(page.context().newPage(), 3000);
        if (typeof other === 'string') log(`probe newPage same context: ${other}`);
        else {
          log(
            `probe newPage same context goto: ${String(
              await race(
                other.goto('/privacy').then((r) => r?.status()),
                4000,
              ),
            )}`,
          );
          log(
            `probe newPage same context evaluate: ${String(await race(other.evaluate('2'), 3000))}`,
          );
        }
      } catch (e) {
        log(`probe newPage error ${String(e)}`);
      }
      try {
        const browser = page.context().browser();
        if (browser) {
          const ctx = await race(browser.newContext(), 3000);
          if (typeof ctx === 'string') log(`probe newContext: ${ctx}`);
          else {
            const p2 = await race(ctx.newPage(), 3000);
            if (typeof p2 === 'string') log(`probe newContext newPage: ${p2}`);
            else log(`probe newContext evaluate: ${String(await race(p2.evaluate('3'), 3000))}`);
          }
        }
      } catch (e) {
        log(`probe newContext error ${String(e)}`);
      }
      log(`after probes: last heartbeat ${String(sinceBeat())}ms ago`);
    })();
  }, 8000);
  log('analyze start');
  const results = await builder.analyze();
  done = true;
  clearTimeout(watchdog);
  log(`analyze done, ${String(results.violations.length)} violations`);
}
