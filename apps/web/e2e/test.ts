// The browser suites' `test`: each test arrives from its own address, as real
// people do. The e2e API trusts the forwarding header, as it does behind
// Railway's proxy, so per-address rate limits apply per test, not per suite.
// That holds for every browser context, the test's own and any other a test
// opens (a visitor's own phone), so none falls back to the shared 127.0.0.1.
//
// Every page also runs under the production Content Security Policy (the
// preview server sends the API's headers), and any violation fails the test
// it happened in, so a page added later is checked without anyone listing it.
//
// A failing test lists the API's error answers it got (status, route and
// code and message), so a flake says what the server said: a 409 or a 429 is not a guess.
// It also lists the API requests that never got an answer (failed, left
// behind when the page loaded another document, or still on their way when
// the test ended) and the answers that took over two
// seconds, so a timeout says whether the site was slow, silent or never asked.
//
// Every context a test opens (a visitor's own phone, a gate tablet, by
// browser.newContext or browser.newPage) is closed when the test ends.
// Playwright Test closes only the context it made itself; the others stayed
// open for the rest of the job, so by the last specs each worker's browser
// carried 24-40 live pages (passes, kiosks, visitor forms) still polling and
// retrying. Twice, in the iPhone job's last minute, WebKit stopped answering
// on a page of the WCAG scan (wcag22.spec.ts) with those pages open.
//
// A failed test also prints what each of its open pages showed and saves a
// screenshot of each (e2e/failure-evidence.ts), before any page is closed.
import { test as base, expect, type BrowserContext, type Request } from '@playwright/test';
import { describeFailedPages, MEDIA_EVENTS_KEPT, recordMediaEvents } from './failure-evidence.ts';

let counter = 0;
const nextAddress = (workerIndex: number) => {
  counter += 1;
  return `10.${(workerIndex % 200) + 1}.${Math.floor(counter / 250) % 250}.${(counter % 250) + 1}`;
};

/** The running test's API answers of 400 and above. Tests in a worker run one at a time. */
let errorAnswers: Promise<string>[] = [];
/** The running test's API requests that failed, answered slowly, or are still open. */
let unanswered: string[] = [];
let slow: string[] = [];
let open = new Map<object, string>();
let testStart = 0;
/** An answer slower than this is listed when the test fails. Diagnostics only: it waits for nothing. */
const SLOW_MS = 2000;

/** Failed tests whose pages the page fixture already described. */
const described = new WeakSet<object>();

/** The order requests were sent in, across every page. */
let sent = 0;
const nextSequence = () => ++sent;
const sequence = new WeakMap<object, number>();

function watchApi(context: BrowserContext) {
  const started = new Map<object, number>();
  const label = (request: Request) =>
    `${request.method()} ${new URL(request.url()).pathname} (sent at +${String(
      (started.get(request) ?? Date.now()) - testStart,
    )}ms)`;
  const isApi = (request: Request) => new URL(request.url()).pathname.startsWith('/api/');
  context.on('request', (request) => {
    sequence.set(request, nextSequence());
    if (!isApi(request)) return;
    started.set(request, Date.now());
    open.set(request, label(request));
  });
  context.on('requestfinished', (request) => {
    if (!isApi(request)) return;
    const took = Date.now() - (started.get(request) ?? Date.now());
    if (took > SLOW_MS) slow.push(`${label(request)} took ${String(took)}ms`);
    open.delete(request);
  });
  // A page that loads a new document leaves its open requests behind: the
  // browser reports neither an answer nor a failure for them, so without this
  // they would read as "no answer", as if the site had hung. Only requests sent
  // before that navigation began count; the new document's own come after it.
  context.on('page', (page) => {
    let navigatedAt = 0;
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame())
        navigatedAt = sequence.get(request) ?? nextSequence();
    });
    page.on('domcontentloaded', () => {
      const at = Date.now() - testStart;
      for (const [request, line] of open) {
        if ((sequence.get(request) ?? Infinity) >= navigatedAt) continue;
        let mine = false;
        try {
          mine = (request as Request).frame().page() === page;
        } catch {
          // A service worker's request has no frame.
        }
        if (!mine) continue;
        unanswered.push(
          `left behind: ${line} when the page loaded ${new URL(page.url()).pathname} at +${String(at)}ms; its answer was never read`,
        );
        open.delete(request);
      }
    });
  });
  context.on('requestfailed', (request) => {
    if (!isApi(request)) return;
    const took = Date.now() - (started.get(request) ?? Date.now());
    unanswered.push(
      `failed: ${label(request)} after ${String(took)}ms: ${request.failure()?.errorText ?? 'unknown'}`,
    );
    open.delete(request);
  });
  context.on('response', (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/api/') || response.status() < 400) return;
    const line = `${response.status()} ${response.request().method()} ${url.pathname}`;
    // The API answers { error: { code, message } }: the code says which refusal
    // it was, the message which of the route's reasons (one code, many reasons).
    errorAnswers.push(
      response.json().then(
        (body: { error?: { code?: unknown; message?: unknown } } | null) =>
          typeof body?.error?.code === 'string'
            ? `${line} ${body.error.code}${typeof body.error.message === 'string' ? `: ${body.error.message}` : ''}`
            : line,
        () => line,
      ),
    );
  });
}

export const test = base.extend<{ closeContexts: undefined; errorAnswers: undefined }>({
  // Every context, however a test opens it, gets its own address and is watched.
  browser: [
    async ({ browser }, use, workerInfo) => {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options = {}) => {
        const context = await newContext({
          ...options,
          extraHTTPHeaders: {
            'x-forwarded-for': nextAddress(workerInfo.workerIndex),
            ...options.extraHTTPHeaders,
          },
        });
        watchApi(context);
        await context.addInitScript(recordMediaEvents, MEDIA_EVENTS_KEPT);
        return context;
      };
      await use(browser);
    },
    { scope: 'worker' },
  ],
  // Declared before errorAnswers, so set up before it and torn down after it:
  // a failure's notes are written before closing cuts off what is still open.
  closeContexts: [
    async ({ browser }, use, info) => {
      const before = new Set(browser.contexts());
      await use(undefined);
      // A test that never used `page` (only contexts it opened) is described here.
      if (info.status !== info.expectedStatus && !described.has(info))
        await describeFailedPages(
          browser
            .contexts()
            .filter((context) => !before.has(context))
            .flatMap((context) => context.pages()),
          info,
        );
      // Closing one Playwright or the test already closed is harmless.
      await Promise.all(
        browser
          .contexts()
          .filter((context) => !before.has(context))
          .map((context) => context.close()),
      );
    },
    { auto: true },
  ],
  errorAnswers: [
    // Playwright reads a fixture's dependencies from this pattern; this one has none.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, info) => {
      errorAnswers = [];
      unanswered = [];
      slow = [];
      open = new Map();
      testStart = Date.now();
      await use(undefined);
      if (info.status === info.expectedStatus) return;
      if (errorAnswers.length)
        await info.attach('API answers of 400 and above', {
          body: (await Promise.all(errorAnswers)).join('\n'),
          contentType: 'text/plain',
        });
      const stillOpen = [...open.values()].map(
        (line) => `no answer by the end of the test: ${line}`,
      );
      if (unanswered.length || stillOpen.length)
        await info.attach('API requests with no answer', {
          body: [...unanswered, ...stillOpen].join('\n'),
          contentType: 'text/plain',
        });
      if (slow.length)
        await info.attach(`API answers slower than ${String(SLOW_MS)}ms`, {
          body: slow.join('\n'),
          contentType: 'text/plain',
        });
    },
    { auto: true },
  ],
  page: async ({ page }, use, info) => {
    // At a chosen hour (scripts/e2e-at.sh) this runner's clock is already moved
    // and the browser's is not: start the page's clock at the runner's time.
    if (process.env.FAKETIME) await page.clock.install({ time: new Date() });

    const violations: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
        violations.push(`${page.url()}: ${message.text()}`);
    });
    await page.addInitScript(recordMediaEvents, MEDIA_EVENTS_KEPT);
    // TEMPORARY diagnostic (reverted before review): every input event on a
    // field, and every write to a field's value by script (React's included).
    await page.addInitScript(() => {
      const t0 = performance.now();
      const log: string[] = [];
      (window as unknown as { __fieldLog: string[] }).__fieldLog = log;
      const at = () => (performance.now() - t0).toFixed(0);
      const name = (el: unknown) =>
        el instanceof HTMLElement
          ? `${el.tagName}#${el.id}[${((el as HTMLInputElement).labels?.[0]?.innerText ?? '').slice(0, 20)}]`
          : 'none';
      const push = (line: string) => {
        log.push(line);
        if (log.length > 600) log.splice(0, 100);
      };
      for (const type of [
        'beforeinput',
        'input',
        'focusin',
        'focusout',
        'compositionstart',
        'compositionend',
      ])
        document.addEventListener(
          type,
          (e) => {
            if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement))
              return;
            push(
              `${at()} ${type} ${name(e.target)} v=${JSON.stringify(e.target.value)} trusted=${String(e.isTrusted)} active=${name(document.activeElement)}`,
            );
          },
          true,
        );
      for (const proto of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) {
        const d = Object.getOwnPropertyDescriptor(proto, 'value');
        if (!d?.get || !d.set) continue;
        // eslint-disable-next-line @typescript-eslint/unbound-method -- called with .call(this)
        const { get, set } = d;
        Object.defineProperty(proto, 'value', {
          configurable: true,
          enumerable: d.enumerable ?? false,
          get() {
            return get.call(this) as string;
          },
          set(v: unknown) {
            const before = get.call(this) as string;
            if (before !== String(v))
              push(
                `${at()} WRITE ${name(this)} ${JSON.stringify(before)} -> ${JSON.stringify(String(v))}`,
              );
            set.call(this, v);
          },
        });
      }
      new MutationObserver((records) => {
        for (const r of records)
          for (const n of r.removedNodes)
            if (
              n instanceof Element &&
              (n.matches('input,textarea') || n.querySelector('input,textarea'))
            )
              push(
                `${at()} REMOVED ${n.tagName} (${n.querySelectorAll('input,textarea').length} fields)`,
              );
      }).observe(document, { childList: true, subtree: true });
    });
    // The browser's own report, in case an engine words its console line differently.
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        console.error(
          `Content Security Policy violation: ${e.effectiveDirective} blocked ${e.blockedURI || 'inline'}`,
        );
      });
    });

    await use(page);
    // Torn down before Playwright closes this page's context: every page the
    // test opened, in any context, is still on screen.
    if (info.status !== info.expectedStatus) {
      const fieldLog = await page
        .evaluate(() => (window as unknown as { __fieldLog?: string[] }).__fieldLog ?? [])
        .catch(() => ['(page gone)']);
      console.log(`FIELD-LOG for "${info.title}":\n${fieldLog.slice(-200).join('\n')}`);
      described.add(info);
      await describeFailedPages(
        page
          .context()
          .browser()
          ?.contexts()
          .flatMap((context) => context.pages()) ?? [page],
        info,
      );
    }
    expect(violations, 'Content Security Policy errors on this test’s pages').toEqual([]);
  },
});

export { expect };
