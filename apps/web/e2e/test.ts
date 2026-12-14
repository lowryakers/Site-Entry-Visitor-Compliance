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
// code), so a flake says what the server said: a 409 or a 429 is not a guess.
// It also lists the API requests that never got an answer (failed, or still
// on their way when the test ended) and the answers that took over two
// seconds, so a timeout says whether the site was slow, silent or never asked.
import { test as base, expect, type BrowserContext, type Request } from '@playwright/test';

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

function watchApi(context: BrowserContext) {
  const started = new Map<object, number>();
  const label = (request: Request) =>
    `${request.method()} ${new URL(request.url()).pathname} (sent at +${String(
      (started.get(request) ?? Date.now()) - testStart,
    )}ms)`;
  const isApi = (request: Request) => new URL(request.url()).pathname.startsWith('/api/');
  context.on('request', (request) => {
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
    // The API answers { error: { code } }; the code says which refusal it was.
    errorAnswers.push(
      response.json().then(
        (body: { error?: { code?: unknown } } | null) =>
          typeof body?.error?.code === 'string' ? `${line} ${body.error.code}` : line,
        () => line,
      ),
    );
  });
}

export const test = base.extend<{ errorAnswers: undefined }>({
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
        return context;
      };
      await use(browser);
    },
    { scope: 'worker' },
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
      // TEMPORARY (fix/returning-check-webkit): timings for passing runs too.
      if (process.env.E2E_DIAG_ALWAYS)
        console.log(
          `[diag] ${info.title} ${info.status}: slow=${JSON.stringify(slow)} unanswered=${JSON.stringify(unanswered)} open=${JSON.stringify([...open.values()])}`,
        );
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
  page: async ({ page }, use) => {
    // At a chosen hour (scripts/e2e-at.sh) this runner's clock is already moved
    // and the browser's is not: start the page's clock at the runner's time.
    if (process.env.FAKETIME) await page.clock.install({ time: new Date() });

    const violations: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
        violations.push(`${page.url()}: ${message.text()}`);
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
    expect(violations, 'Content Security Policy errors on this test’s pages').toEqual([]);
  },
});

export { expect };
