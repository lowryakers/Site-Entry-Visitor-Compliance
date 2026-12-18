// DIAGNOSTIC ONLY (branch claude/axe-hang-diag-*): never merged. Named zz so a
// full run reaches it last, in browsers that have run the whole suite.
import { test } from './test.ts';
import { diagAxe, leak, logOpen, makeLog, watchPage } from './diag.ts';

for (let i = 0; i < 40; i++)
  test(`public scan ${String(i)}`, async ({ page }, info) => {
    const { log } = makeLog(info);
    const { sinceBeat } = await watchPage(page, log);
    await leak(page);
    logOpen(page, log);
    for (const path of ['/', '/privacy']) {
      log(`goto ${path}`);
      await page.goto(path);
      log(`goto ${path} returned`);
      await diagAxe(page, log, sinceBeat);
    }
  });
