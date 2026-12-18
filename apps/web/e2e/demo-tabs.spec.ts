// The demo's tabs (decision 0097): the real check-in first, then a sample
// booking, the front desk and setup, all kept in the browser. Strangers share
// the demo site, so the three sample tabs must never reach the server: no staff
// call, no write, nothing another demo visitor could see or change.
import type { Page, Request } from '@playwright/test';
import { localize } from '@app/shared/locale';
import { demoEn } from '../src/i18n/demo-en.ts';
import { demoEs } from '../src/i18n/demo-es.ts';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { answerAll, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const DEMO = { en: demoEn, es: demoEs } as const;
const SAMPLE_TABS = ['delivery', 'front-desk', 'setup'] as const;
const visitor = PACKS.find((p) => p.id === 'food_plant')?.visitorTypes.find(
  (t) => t.key === 'visitor',
);

async function openDemo(page: Page) {
  await page.goto('/try');
  await expect(page).toHaveURL(/\/e\/demo_sample_foods_entry/);
  await expect(page.getByRole('tablist')).toBeVisible();
}

/**
 * Every request the page makes from here on, other than fetching the app's own
 * files. The sample tabs may load their code and nothing else.
 */
function watchRequests(page: Page) {
  const seen: string[] = [];
  const listen = (r: Request) => {
    const url = new URL(r.url());
    const ownFile = r.method() === 'GET' && /^\/(assets|fonts)\//.test(url.pathname);
    if (!ownFile) seen.push(`${r.method()} ${url.pathname}`);
  };
  page.on('request', listen);
  return seen;
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: each tab opens, is marked, passes axe, and fits the phone`, async ({
    page,
  }) => {
    const m = CATALOG[language];
    const d = DEMO[language];
    await useLanguage(page, language);
    await openDemo(page);
    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(4);
    // The check-in is the default, as /try has always opened.
    const signIn = page.getByRole('tab', { name: d['demoTab.tab.visitor'] });
    await expect(signIn).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toContainText(d['demoTab.visitor.sample']);
    if (!visitor) throw new Error('food pack has no visitor');
    await expect(
      page.getByRole('button', { name: localize(visitor.name, language) }),
    ).toBeVisible();
    for (const box of await tabs.all())
      expect((await box.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);

    const titles = {
      delivery: d['demoTab.delivery.title'],
      'front-desk': d['demoTab.desk.title'],
      setup: d['demoTab.setup.title'],
    };
    const samples = {
      delivery: d['demoTab.delivery.sample'],
      'front-desk': d['demoTab.desk.sample'],
      setup: d['demoTab.setup.sample'],
    };
    for (const id of SAMPLE_TABS) {
      const tab = page.getByRole('tab', { name: d[`demoTab.tab.${id}`] });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tab', { selected: true })).toHaveCount(1);
      const panel = page.getByRole('tabpanel');
      await expect(panel).toHaveCount(1);
      await expect(panel.getByRole('heading', { level: 1, name: titles[id] })).toBeVisible();
      await expect(panel).toContainText(samples[id]);
      // The banner and noindex stay on every tab.
      await expect(page.getByRole('status').filter({ hasText: m['demo.banner'] })).toHaveCount(1);
      await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(1);
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
      // The current tab is in view inside the bar.
      await expect(tab).toBeInViewport({ ratio: 1 });
      await expectAccessible(page);
      await expectNoHorizontalScroll(page);
    }
  });
}

test('the keyboard moves between tabs: arrows, Home and End', async ({ page }) => {
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await openDemo(page);
  const tab = (id: 'visitor' | (typeof SAMPLE_TABS)[number]) =>
    page.getByRole('tab', { name: d[`demoTab.tab.${id}`] });
  await tab('visitor').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('delivery')).toBeFocused();
  await expect(tab('delivery')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(tab('setup')).toBeFocused();
  await expect(tab('setup')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(tab('visitor')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tab('setup')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(tab('visitor')).toHaveAttribute('aria-selected', 'true');
  // One tab stop for the whole bar: Tab leaves it.
  await expect(page.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
});

test('the sample tabs make no server call and write nothing', async ({ page }) => {
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await openDemo(page);
  // The check-in has loaded what it loads; from here only sample tabs are used.
  const seen = watchRequests(page);

  await page.getByRole('tab', { name: d['demoTab.tab.delivery'] }).click();
  await page.getByRole('radio', { name: d['demoTab.delivery.kind.pickup'] }).check();
  await page.getByLabel(d['demoTab.delivery.name']).fill('Test Driver');
  await page.getByRole('button', { name: d['demoTab.delivery.book'] }).click();
  await expect(page.getByRole('heading', { name: d['demoTab.delivery.booked'] })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  await page.getByRole('button', { name: `${d['demoTab.desk.signOut']}: Alex Morgan` }).click();
  await page
    .getByRole('button', {
      name: d['demoTab.desk.confirmSignOut'].replace('{name}', 'Alex Morgan'),
    })
    .click();
  await page.getByRole('button', { name: d['demoTab.desk.rollCall'], exact: true }).click();
  await page.getByRole('button', { name: /Priya Shah/ }).click();
  await expect(page.getByRole('button', { name: /Priya Shah/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expectAccessible(page);

  await page.getByRole('tab', { name: d['demoTab.tab.setup'] }).click();
  await page.locator('#demo-panel-setup summary').first().click();
  await expectAccessible(page);

  // Nothing but the app's own files: no API call of any kind, staff or not.
  expect(seen).toEqual([]);
});

test('front desk changes stay on this screen and are gone after a reload', async ({ page }) => {
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await openDemo(page);
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  const count = (n: number) => page.getByText(d['demoTab.desk.count'].replace('{n}', String(n)));
  await expect(count(5)).toBeVisible();
  await page.getByRole('button', { name: `${d['demoTab.desk.signOut']}: Alex Morgan` }).click();
  await page
    .getByRole('button', {
      name: d['demoTab.desk.confirmSignOut'].replace('{name}', 'Alex Morgan'),
    })
    .click();
  await expect(count(4)).toBeVisible();
  await expect(page.getByText('Alex Morgan')).toHaveCount(0);
  // Another tab and back: still as it was left.
  await page.getByRole('tab', { name: d['demoTab.tab.setup'] }).click();
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  await expect(count(4)).toBeVisible();

  // A reload opens the same tab, with the sample as it started.
  await page.reload();
  await expect(page.getByRole('tab', { name: d['demoTab.tab.front-desk'] })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(count(5)).toBeVisible();
  await expect(page.getByText('Alex Morgan')).toBeVisible();
});

test('the check-in still completes, after a look at the other tabs', async ({ page }) => {
  if (!visitor) throw new Error('food pack has no visitor');
  const m = CATALOG.en;
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await openDemo(page);
  await page.getByRole('button', { name: visitor.name.en }).click();
  await expect(page.getByLabel(m['details.firstName'])).toHaveValue('Sam');
  // Away and back mid-check-in: the visitor is where they left off.
  await page.getByRole('tab', { name: d['demoTab.tab.setup'] }).click();
  await page.getByRole('tab', { name: d['demoTab.tab.visitor'] }).click();
  await expect(page.getByLabel(m['details.firstName'])).toHaveValue('Sam');
  await answerAll(page, visitor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < visitor.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect(page.getByRole('heading', { name: m['demo.passTitle'] })).toBeVisible();
});

test('a real site has no demo tabs', async ({ page }, info) => {
  // The tabs are the demo's alone: a customer's check-in never shows or fetches them.
  const fetched: string[] = [];
  page.on('request', (r) => {
    if (/\/assets\/Demo(Tabs|Samples)-/.test(r.url())) fetched.push(r.url());
  });
  const site = await signUpSiteByRequest(page, `no-tabs-${info.project.name}`);
  await page.goto(site.qrPath);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(0);
  expect(fetched).toEqual([]);
});
