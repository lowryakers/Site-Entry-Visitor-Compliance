// The browser suites' `test`: each test arrives from its own address, as real
// people do. The e2e API trusts the forwarding header, as it does behind
// Railway's proxy, so per-address rate limits apply per test, not per suite.
//
// Every page also runs under the production Content Security Policy (the
// preview server sends the API's headers), and any violation fails the test
// it happened in, so a page added later is checked without anyone listing it.
import { test as base, expect } from '@playwright/test';

let counter = 0;

export const test = base.extend({
  page: async ({ page }, use, info) => {
    counter += 1;
    const address = `10.${(info.workerIndex % 200) + 1}.${Math.floor(counter / 250) % 250}.${(counter % 250) + 1}`;
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': address });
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
