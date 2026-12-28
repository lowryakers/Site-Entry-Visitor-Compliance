// On a visitor's own phone, no request on the way to the gate is waited for
// without end (decision 0124): on weak Wi-Fi a request may hang rather than
// fail. Each gets the 8 seconds of decision 0072, then what the page already
// does when it fails: the pass kept on the phone, nothing covered (the
// agreements are signed), or "The file didn't send".
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite, signUpSiteByRequest, type Site } from './accounts.ts';
import {
  answerAll,
  certificatePhoto,
  dayFromToday,
  fillContact,
  toFullForm,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { driver, driverDetails, driverVisit, everyTwelveMonths, phone, rules } from './reuse.ts';
import { filesEn } from '../src/i18n/files-en.ts';

const m = CATALOG.en;
const starter = PACKS.find((p) => p.id === 'starter');
const guest = starter?.visitorTypes.find((t) => t.key === 'guest');
const contractor = starter?.visitorTypes.find((t) => t.key === 'contractor');
if (!guest || !contractor || !driver || !rules) throw new Error('starter pack is not as expected');

test.beforeEach(() => {
  test.skip(test.info().project.name === 'tablet-kiosk', 'a visitor’s own phone');
});

/** As on weak Wi-Fi: the request leaves and nothing ever comes back. */
const hang = () => new Promise<void>(() => undefined);

const tokenOf = (site: Site) => site.qrPath.split('/').pop() ?? '';

for (const copy of ['kept', 'none'] as const)
  test(`the pass never answers: after 8 seconds the phone shows ${copy === 'kept' ? 'the pass it kept' : 'that it could not load'}, never "Loading…" for good`, async ({
    page,
    context,
  }, info) => {
    await useLanguage(page, 'en');
    const site = await signUpSiteByRequest(page, `pvpass-${copy}-${info.project.name}`);
    await page.goto(site.qrPath);
    await page.getByRole('button', { name: guest.name.en }).click();
    await page.getByLabel(m['details.firstName']).fill('Ana');
    await page.getByLabel(m['details.lastName']).fill('Phone');
    await fillContact(page, 'en');
    await answerAll(page, guest.questions, 'en');
    await page.getByRole('button', { name: m['common.continue'] }).click();
    for (let i = 0; i < guest.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }
    await expect(page.getByTestId('pass-card')).toContainText('Ana Phone');
    const kept = () =>
      page.evaluate(() =>
        Object.keys(localStorage).filter((k) => k.startsWith('entrisa:phone:pass:')),
      );
    await expect.poll(kept).toHaveLength(1);
    if (copy === 'none')
      await page.evaluate(() => {
        for (const k of Object.keys(localStorage))
          if (k.startsWith('entrisa:phone:pass:')) localStorage.removeItem(k);
      });

    // The pass opened again on Wi-Fi that takes the request and never answers it.
    await context.route(
      (url) => /^\/api\/entry\/[^/]+\/passes\/[^/]+$/.test(url.pathname),
      (route: Route) => (route.request().method() === 'GET' ? hang() : route.fallback()),
    );
    await page.reload();
    await expect(page.getByRole('heading', { name: m['common.loading'] })).toBeVisible();
    if (copy === 'kept')
      await expect(page.getByTestId('pass-card')).toContainText('Ana Phone', { timeout: 12_000 });
    else
      await expect(page.getByRole('heading', { name: m['entry.loadFailed'] })).toBeVisible({
        timeout: 12_000,
      });
    await context.unrouteAll({ behavior: 'ignoreErrors' });
  });

for (const where of ['“Welcome back”', 'the details, with a new email'] as const)
  test(`the returning check never answers: from ${where}, after 8 seconds the agreements are asked and the visitor signs in`, async ({
    page,
    browser,
  }, info) => {
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `pvret-${where.length}-${info.project.name}`);
    await everyTwelveMonths(page);
    const visitor = await phone(browser, info.project.use.baseURL ?? '', 'en');
    const person = { first: 'Ana', email: `ana-hang-${String(Date.now())}@example.com` };
    await driverVisit(visitor, site.qrPath, 'en', person, true);

    // Every returning check (decision 0035) leaves and is never answered.
    await visitor.route('**/api/entry/*/returning', hang);
    if (where === '“Welcome back”') {
      await visitor.goto(site.qrPath);
      // The phone still holds today's open pass: a new visit starts past it.
      await visitor.getByRole('button', { name: m['entry.someoneElse'] }).click();
      await expect(
        visitor.getByRole('heading', { name: m['welcome.title'].replace('{name}', 'Ana') }),
      ).toBeVisible();
      await answerAll(visitor, driver?.questions ?? [], 'en');
      await visitor.getByRole('button', { name: m['welcome.signIn'] }).click();
    } else {
      await driverDetails(visitor, site.qrPath, 'en', {
        ...person,
        email: `ana-new-${String(Date.now())}@example.com`,
      });
    }
    // Nothing is known to be covered: the site rules are asked, as on any visit.
    await expect(visitor.getByRole('heading', { name: rules?.title.en ?? '' })).toBeVisible({
      timeout: 12_000,
    });
    await visitor.getByLabel(m['agreement.typedOnly']).check();
    await visitor.getByRole('button', { name: m['agreement.sign'] }).click();
    await expect(visitor.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  });

/** From the site's link to its document step, as a contractor. */
async function upToDocument(page: Page, path: string) {
  const type = page.getByRole('button', { name: contractor?.name.en ?? '' });
  await page.goto(path);
  await toFullForm(page, 'en', type);
  await type.click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill('Diaz');
  await fillContact(page, 'en');
  await answerAll(page, contractor?.questions ?? [], 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
}

test('a certificate kept on the phone, sent at another site that never answers: after 8 seconds the form says it did not send', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const a = await signUpSiteByRequest(page, `pvkept-a-${info.project.name}`);
  const b = await signUpSiteByRequest(page, `pvkept-b-${info.project.name}`);
  // Site A: a certificate given, kept on the phone (decision 0096).
  await upToDocument(page, a.qrPath);
  await page.getByLabel(m['document.file']).setInputFiles(certificatePhoto());
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(200));
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < contractor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect(page.getByText(filesEn['files.insurance.kept'])).toBeVisible();

  // Site B: its upload is issued on Wi-Fi that never answers.
  await page.route(`**/api/entry/${tokenOf(b)}/uploads`, hang);
  await upToDocument(page, b.qrPath);
  await page.getByRole('button', { name: filesEn['files.use'] }).click();
  await expect(page.getByText(m['upload.failedNetwork'])).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole('button', { name: m['common.continue'] })).toBeEnabled();
});

test('a phone whose offline part never loaded, its upload never answered: after 8 seconds the form says it did not send', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `pvsend-${info.project.name}`);
  // The page's offline part could not be fetched (decision 0094): it has nothing to keep a file in.
  await page.route('**/assets/KioskOffline-*.js', (route) => route.abort('internetdisconnected'));
  await page.route(`**/api/entry/${tokenOf(site)}/uploads`, hang);
  await upToDocument(page, site.qrPath);
  await page.getByLabel(m['document.file']).setInputFiles(certificatePhoto());
  await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(200));
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByText(m['upload.failedNetwork'])).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole('button', { name: m['common.continue'] })).toBeEnabled();
});
