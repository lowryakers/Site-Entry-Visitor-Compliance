// The screens people meet first, checked against WCAG 2.2 AA (axe), on every
// device the suite runs on: the public front page and a legal page, sign-up,
// a visitor checking in and signing, and the staff app's main screens.
// Every other spec runs the same check on its own screens.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { diagAxe, leak, logOpen, makeLog, watchPage } from './diag.ts';

const m = CATALOG.en;

for (const language of ['en', 'es'] as const) {
  test(`${language}: the public site, sign-up and a visitor check-in pass WCAG 2.2 AA`, async ({
    page,
  }, info) => {
    const l = CATALOG[language];
    const { log } = makeLog(info);
    const { sinceBeat } = await watchPage(page, log);
    await leak(page);
    logOpen(page, log);
    await useLanguage(page, language);
    // The public pages are English; checked once each.
    for (const path of ['/', '/privacy']) {
      log(`goto ${path}`);
      await page.goto(path);
      log(`goto ${path} returned`);
      await diagAxe(page, log, sinceBeat);
    }
    log('public pages done');
    await page.goto('/signup');
    await expect(page.getByRole('heading', { name: l['signup.title'] })).toBeVisible();
    await screenIsSound(page);

    // A visitor checking in, to the agreement.
    const driver = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
      (t) => t.key === 'driver',
    );
    if (!driver) throw new Error('starter pack has no driver');
    await page.goto('/e/e2e_starter_entry_token');
    await page.getByRole('button', { name: driver.name[language] }).click();
    await page.getByLabel(l['details.firstName']).fill('Ana');
    await page.getByLabel(l['details.lastName']).fill('Ruiz');
    await fillContact(page, language);
    await screenIsSound(page);
    await answerAll(page, driver.questions, language);
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await expect(page.getByLabel(l['agreement.typedOnly'])).toBeVisible();
    await screenIsSound(page);
  });
}

test('the staff app’s main screens pass WCAG 2.2 AA', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `wcag22-${info.project.name}`);
  // The suite's server has billing off; a real site's Billing page is checked
  // with the answer a new site gets.
  await page.route('**/api/billing', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        status: null,
        plan: null,
        trialEnd: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        qrActive: false,
        trialAvailable: true,
        deletesOn: null,
      },
    }),
  );
  for (const [path, heading] of [
    ['/app', m['onSite.title']],
    ['/app/visits', m['log.title']],
    ['/app/setup', m['setup.title']],
    ['/app/billing', m['billing.title']],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
    await screenIsSound(page);
  }
});
