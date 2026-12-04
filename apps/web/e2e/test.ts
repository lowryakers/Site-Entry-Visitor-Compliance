// The browser suites' `test`: each test arrives from its own address, as real
// people do. The e2e API trusts the forwarding header, as it does behind
// Railway's proxy, so per-address rate limits apply per test, not per suite.
import { test as base } from '@playwright/test';

let counter = 0;

export const test = base.extend({
  page: async ({ page }, use, info) => {
    counter += 1;
    const address = `10.${(info.workerIndex % 200) + 1}.${Math.floor(counter / 250) % 250}.${(counter % 250) + 1}`;
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': address });
    await use(page);
  },
});

export { expect } from '@playwright/test';
