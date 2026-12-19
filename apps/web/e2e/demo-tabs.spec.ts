// The demo's tabs (decision 0102): the real check-in first, then a sample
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
      expect((await box.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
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
      // The current tab is whole on the screen.
      await expect(tab).toBeInViewport({ ratio: 1 });
      await expectAccessible(page);
      await expectNoHorizontalScroll(page);
    }
  });
}

/**
 * Every tab whole on the screen, nothing scrolling sideways in the bar or the
 * page, each tab at least 48 px each way (decision 0111, amending 0102).
 */
async function expectTabsFit(page: Page, where: string) {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  const tabs = await page.getByRole('tab').all();
  expect(tabs.length, where).toBe(4);
  for (const tab of tabs) {
    const box = await tab.boundingBox();
    const name = `${where} ${await tab.innerText()}`;
    if (!box) throw new Error(`${name}: no box`);
    expect(box.x, name).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, name).toBeLessThanOrEqual(width);
    expect(box.y, name).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, name).toBeLessThanOrEqual(height);
    expect(box.height, name).toBeGreaterThanOrEqual(48);
    expect(box.width, name).toBeGreaterThanOrEqual(48);
    // The label is whole inside its tab, not cut off.
    expect(
      await tab.evaluate((el) => el.scrollWidth <= el.clientWidth),
      `${name}: label cut off`,
    ).toBe(true);
  }
  // The bar and everything around it: no sideways scrolling anywhere.
  const bars = await page.evaluate(() => {
    const list = document.querySelector('[role="tablist"]');
    const out: [number, number][] = [];
    for (let el = list; el && el !== document.body; el = el.parentElement)
      out.push([el.scrollWidth, el.clientWidth]);
    return out;
  });
  for (const [scroll, client] of bars) expect(scroll, where).toBe(client);
  await expectNoHorizontalScroll(page);
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: all four tabs fit whole at 320, 360, 375, 390 and 430 px`, async ({
    page,
  }) => {
    await useLanguage(page, language);
    for (const width of [320, 360, 375, 390, 430]) {
      await page.setViewportSize({ width, height: 740 });
      await openDemo(page);
      await expectTabsFit(page, `${language} ${String(width)}px`);
      await expectAccessible(page);
    }
  });
}

test('on a tablet the tabs stay one centered row', async ({ page }) => {
  await useLanguage(page, 'es');
  await page.setViewportSize({ width: 1024, height: 768 });
  await openDemo(page);
  await expectTabsFit(page, 'es 1024px');
  const boxes = await Promise.all((await page.getByRole('tab').all()).map((t) => t.boundingBox()));
  const ys = new Set(boxes.map((b) => Math.round(b?.y ?? -1)));
  expect(ys.size).toBe(1);
  const left = Math.min(...boxes.map((b) => b?.x ?? 0));
  const right = 1024 - Math.max(...boxes.map((b) => (b?.x ?? 0) + (b?.width ?? 0)));
  expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
});

test('"Book another" opens the form again, by tap, click, Enter and Space, with the tab bar in view', async ({
  page,
}, info) => {
  const d = DEMO.en;
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  // The phone the bug was seen on: the Book button is below the fold.
  await page.setViewportSize({ width: 390, height: 664 });
  await openDemo(page);
  await page.getByRole('tab', { name: d['demoTab.tab.delivery'] }).click();
  const form = page.getByRole('heading', { level: 1, name: d['demoTab.delivery.title'] });
  const booked = page.getByRole('heading', { level: 1, name: d['demoTab.delivery.booked'] });
  const book = page.getByRole('button', { name: d['demoTab.delivery.book'], exact: true });
  const again = page.getByRole('button', { name: d['demoTab.delivery.again'] });
  const touch = info.project.use.hasTouch === true;

  /** At the top of the page, with the whole tab bar below the demo banner. */
  const expectBarInView = async (when: string) => {
    await expect.poll(() => page.evaluate(() => window.scrollY), when).toBe(0);
    const bar = await page.getByRole('tablist').boundingBox();
    const banner = await page
      .getByRole('status')
      .filter({ hasText: m['demo.banner'] })
      .boundingBox();
    if (!bar || !banner) throw new Error(`${when}: no tab bar or banner`);
    expect(bar.y, when).toBeGreaterThanOrEqual(banner.y + banner.height - 1);
    expect(bar.y + bar.height, when).toBeLessThanOrEqual(664);
  };
  const bookIt = async (how: string) => {
    await expect(form).toBeVisible();
    if (touch) await book.tap();
    else await book.click();
    await expect(booked).toBeVisible();
    await expect(booked).toBeFocused();
    await expectBarInView(`after booking, before ${how}`);
  };
  /** The form, and still the form a second later: the tap did not book again. */
  const expectFormStays = async (how: string) => {
    await expect(form, how).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(form, how).toBeVisible();
    await expect(booked, how).toHaveCount(0);
    await expect(form, how).toBeFocused();
    await expectBarInView(`after ${how}`);
  };

  // A real tap (or a real mouse click where the device has no touch).
  await bookIt('a tap');
  if (touch) await again.tap();
  else await again.click();
  await expectFormStays(touch ? 'a tap' : 'a click');

  // A real mouse click, wherever the tap ran.
  await bookIt('a click');
  await again.click();
  await expectFormStays('a click');

  for (const key of ['Enter', 'Space']) {
    await bookIt(key);
    await again.focus();
    await page.keyboard.press(key);
    await expectFormStays(key);
  }
});

test('opening and closing roll call goes back to the top, with the tab bar in view', async ({
  page,
}) => {
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await page.setViewportSize({ width: 390, height: 664 });
  await openDemo(page);
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  const top = async (when: string) => {
    await expect.poll(() => page.evaluate(() => window.scrollY), when).toBe(0);
    await expect(page.getByRole('tablist'), when).toBeInViewport({ ratio: 1 });
  };
  await page.evaluate(() => {
    window.scrollTo(0, 200);
  });
  await page.getByRole('button', { name: d['demoTab.desk.rollCall'], exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: d['demoTab.desk.rollCallTitle'] }),
  ).toBeFocused();
  await top('roll call opened');
  await page.getByRole('button', { name: d['demoTab.desk.back'] }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: d['demoTab.desk.title'] }),
  ).toBeFocused();
  await top('roll call closed');
});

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
