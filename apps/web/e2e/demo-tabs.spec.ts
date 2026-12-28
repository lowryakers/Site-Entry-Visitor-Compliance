// The demo's tabs (decision 0102): the real check-in first, then a sample
// booking, the front desk and setup, all kept in the browser. Strangers share
// the demo site, so the three sample tabs must never reach the server: no staff
// call, no write, nothing another demo visitor could see or change.
import { readFileSync } from 'node:fs';
import type { Page, Request } from '@playwright/test';
import { localize } from '@app/shared/locale';
import { demoEn } from '../src/i18n/demo-en.ts';
import { demoEs } from '../src/i18n/demo-es.ts';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { answerAll, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const APP_CSS = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
const token = (name: string) => {
  const hex = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(APP_CSS)?.[1];
  if (!hex) throw new Error(`no ${name} in app.css`);
  return hex;
};
const rgbOf = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => String(parseInt(hex.slice(i, i + 2), 16))).join(', ')})`;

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
 * files. The sample tabs may load their code and nothing else. The staff-side
 * view's Entrisa logo and heading font are the app's own files under /brand/.
 */
function watchRequests(page: Page) {
  const seen: string[] = [];
  const listen = (r: Request) => {
    const url = new URL(r.url());
    const ownFile = r.method() === 'GET' && /^\/(assets|fonts|brand)\//.test(url.pathname);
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
      setup: d['demoStaff.setup.title'],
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

// --- The staff-side sample (decision 0102, addendum): Front desk and Setup in
// the staff app's look, with its own nav inside the outer tabs. ---

type Demo = Record<keyof typeof demoEn, string>;
const STAFF_VIEWS = [
  { id: 'on-site', pill: 'demoStaff.nav.onSite', title: 'demoTab.desk.title', tab: 'front-desk' },
  { id: 'visit-log', pill: 'demoStaff.nav.log', title: 'demoStaff.log.title', tab: 'front-desk' },
  {
    id: 'invites',
    pill: 'demoStaff.nav.invites',
    title: 'demoStaff.invites.title',
    tab: 'front-desk',
  },
  { id: 'qr', pill: 'demoStaff.nav.qr', title: 'demoStaff.qr.title', tab: 'front-desk' },
  { id: 'setup', pill: 'demoStaff.nav.setup', title: 'demoStaff.setup.title', tab: 'setup' },
] as const;
type StaffView = (typeof STAFF_VIEWS)[number];
const view = (id: StaffView['id']) => STAFF_VIEWS.find((v) => v.id === id) ?? STAFF_VIEWS[0];

/** The staff view's own nav, in the tab that shows now. */
const staffNav = (page: Page, d: Demo) =>
  page.getByRole('tabpanel').getByRole('navigation', { name: d['demoStaff.x.nav'] });

/**
 * One outer tab selected, one panel showing, and the staff view on `v`: its
 * heading, its pill (and only its pill) marked current, the address naming
 * the outer tab.
 */
async function expectStaffView(page: Page, d: Demo, v: StaffView) {
  await expect(page.getByRole('tab')).toHaveCount(4);
  await expect(page.getByRole('tab', { selected: true })).toHaveCount(1);
  await expect(page.getByRole('tab', { name: d[`demoTab.tab.${v.tab}`] })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(`#${v.tab}$`));
  const panel = page.getByRole('tabpanel');
  await expect(
    panel.getByRole('heading', { level: 1, name: d[v.title], exact: true }),
  ).toBeVisible();
  const nav = staffNav(page, d);
  await expect(nav.getByRole('button')).toHaveCount(5);
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  await expect(nav.getByRole('button', { name: d[v.pill], exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // No role=tab inside: the outer bar is the only tablist.
  await expect(panel.locator('[role="tab"], [role="tablist"], [role="tabpanel"]')).toHaveCount(0);
}

/**
 * The staff view's checks on whatever shows now: axe, no sideways scroll, no
 * text cut off or spilling out of its box (the nav row, which scrolls inside
 * itself, and a deliberately truncated line aside), and every control at
 * least 48 px tall and 44 px wide (a switch counts its label, as the label is
 * what is tapped).
 */
async function expectStaffFits(page: Page, where: string) {
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  const problems = await page.evaluate(() => {
    const panel = document.querySelector('[role="tabpanel"]:not([hidden])');
    if (!panel) return ['no panel'];
    const out: string[] = [];
    const shown = (el: Element) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 ? box : null;
    };
    for (const el of panel.querySelectorAll(
      'button, a[href], select, summary, input:not([type="checkbox"]):not([type="radio"])',
    )) {
      const box = shown(el);
      if (!box) continue;
      if (box.height < 47.5 || box.width < 43.5)
        out.push(
          `small target <${el.tagName.toLowerCase()}> "${el.textContent.trim().slice(0, 30)}" ${String(Math.round(box.width))}x${String(Math.round(box.height))}`,
        );
    }
    for (const el of panel.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
      const label = el.closest('label');
      const box = label && shown(label);
      if (box && box.height < 47.5)
        out.push(`small label "${label.textContent.trim().slice(0, 30)}" ${String(box.height)}`);
    }
    for (const el of panel.querySelectorAll(
      'h1, h2, h3, p, span, button, li, dt, dd, label, code',
    )) {
      if (el.closest('nav') && el.closest('nav')?.scrollWidth !== el.closest('nav')?.clientWidth)
        continue;
      const style = getComputedStyle(el);
      if (style.textOverflow === 'ellipsis' || style.display === 'inline') continue;
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 1)
        out.push(
          `cut off <${el.tagName.toLowerCase()}> "${el.textContent.trim().slice(0, 40)}" ${String(el.scrollWidth)} in ${String(el.clientWidth)}`,
        );
    }
    return out;
  });
  expect(problems, where).toEqual([]);
}

/** Taps a pill in the staff view's nav, then the new view's heading has focus. */
async function goTo(page: Page, d: Demo, v: StaffView) {
  await staffNav(page, d).getByRole('button', { name: d[v.pill], exact: true }).click();
  const title = page
    .getByRole('tabpanel')
    .getByRole('heading', { level: 1, name: d[v.title], exact: true });
  await expect(title).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
}

for (const language of ['en', 'es'] as const) {
  for (const width of [320, 390, 1280]) {
    test(`${language} ${String(width)}px: the staff view's nav moves between its views and the outer tabs`, async ({
      page,
    }) => {
      const d = DEMO[language];
      const where = (v: string) => `${language} ${String(width)}px ${v}`;
      await useLanguage(page, language);
      await page.setViewportSize({ width, height: 800 });
      await openDemo(page);

      // Front desk opens the staff view on On site.
      await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
      await expectStaffView(page, d, view('on-site'));
      await expect(page.getByRole('tabpanel')).toContainText(d['demoTab.desk.sample']);
      await expectStaffFits(page, where('on-site'));

      // Each pill: its view, marked, the outer tab in step.
      for (const id of ['visit-log', 'invites', 'qr', 'setup'] as const) {
        await goTo(page, d, view(id));
        await expectStaffView(page, d, view(id));
        await expectStaffFits(page, where(id));
      }
      await expect(page.getByRole('tabpanel')).toContainText(d['demoTab.setup.sample']);

      // A reload reopens the same outer tab.
      await page.reload();
      await expectStaffView(page, d, view('setup'));

      // From Setup, a desk pill goes to the Front desk tab on that view.
      await goTo(page, d, view('visit-log'));
      await expectStaffView(page, d, view('visit-log'));
      await page.reload();
      await expectStaffView(page, d, view('on-site'));

      // The outer Setup tab opens the same staff view on Setup.
      await page.getByRole('tab', { name: d['demoTab.tab.setup'] }).click();
      await expectStaffView(page, d, view('setup'));
      // And the outer Front desk tab finds the desk as it was left.
      await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
      await expectStaffView(page, d, view('on-site'));
      await expect(page.getByRole('banner').or(page.getByRole('status')).first()).toBeVisible();
    });
  }
}

test('the staff view looks like the staff app: warm page, header, column, no sign-out', async ({
  page,
}) => {
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDemo(page);
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  const panel = page.getByRole('tabpanel');
  const shell = panel.locator('.staff-shell');
  // The staff app's warm page, read from the tokens so a palette change is followed.
  await expect(shell).toHaveCSS('background-color', rgbOf(token('--color-page')));
  await expect(panel.getByRole('img', { name: 'Entrisa' })).toBeVisible();
  await expect(panel.getByText('Sample Foods Plant', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText(d['demoStaff.x.badge'], { exact: true }).first()).toBeVisible();
  // Nobody is signed in: no Sign out button, and the badge is not a control.
  await expect(panel.getByRole('button', { name: /^Sign out$/ })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: d['demoStaff.x.badge'] })).toHaveCount(0);
  // The staff app's column: about 1040 px, centered.
  const box = await panel.getByRole('heading', { level: 1 }).boundingBox();
  expect(box?.x ?? 0).toBeGreaterThan((1280 - 1040) / 2 - 1);
  // No Billing pill.
  await expect(staffNav(page, d).getByRole('button')).toHaveText([
    d['demoStaff.nav.onSite'],
    d['demoStaff.nav.log'],
    d['demoStaff.nav.invites'],
    d['demoStaff.nav.qr'],
    d['demoStaff.nav.setup'],
  ]);
});

test('Setup: the section menu on a large screen, hidden on a phone, never the address', async ({
  page,
}) => {
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/try');
  await page.getByRole('tab', { name: d['demoTab.tab.setup'] }).click();
  const menu = page.getByRole('navigation', { name: d['demoStaff.setup.sections'] });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button')).toHaveText([
    d['demoStaff.setup.nav.look'],
    d['demoStaff.refer.title'],
    d['demoStaff.setup.types'],
    d['demoStaff.setup.agreements'],
    d['demoStaff.setup.nav.video'],
    d['demoStaff.team.title'],
    d['demoStaff.locations.title'],
    d['demoStaff.setup.nav.hosts'],
    d['demoStaff.setup.nav.emails'],
    d['demoStaff.scheduling.title'],
    d['demoStaff.setup.nav.records'],
    d['demoStaff.setup.nav.paper'],
    d['demoStaff.setup.nav.previous'],
    d['demoStaff.setup.nav.integrations'],
    d['demoStaff.setup.nav.procedure'],
  ]);
  const records = menu.getByRole('button', { name: d['demoStaff.setup.nav.records'] });
  await records.click();
  await expect(records).toHaveAttribute('aria-current', 'location');
  await expect(
    page.getByRole('heading', { level: 2, name: d['demoStaff.retention.title'] }),
  ).toBeFocused();
  await expect(
    page.getByRole('heading', { level: 2, name: d['demoStaff.retention.title'] }),
  ).toBeInViewport();
  await expect(page).toHaveURL(/#setup$/);
  await expect(page.getByRole('tab', { name: d['demoTab.tab.setup'] })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expectAccessible(page);

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(menu).toBeHidden();
  // The cards stack: all fifteen are there.
  await expect(page.getByRole('tabpanel').getByRole('heading', { level: 2 })).toHaveCount(15);
});

/** Everything this page keeps in the browser: storage, cookies, databases. */
const storedNow = (page: Page) =>
  page.evaluate(async () => ({
    local: Object.fromEntries(Object.entries(localStorage)),
    session: Object.fromEntries(Object.entries(sessionStorage)),
    cookies: document.cookie,
    databases: (await indexedDB.databases()).map((db) => db.name),
  }));

/**
 * The staff views work in this tab only, call no server, and a reload puts every
 * sample back. One test per view, each from a fresh /try: the demo opened at a
 * phone's width, what the check-in keeps noted, then every request watched.
 */
async function staffSample(page: Page) {
  await useLanguage(page, 'en');
  await page.setViewportSize({ width: 390, height: 800 });
  await openDemo(page);
  // What the check-in itself keeps (its language, its offline sentence) before any sample is used.
  const stored = await storedNow(page);
  const seen = watchRequests(page);
  const panel = () => page.getByRole('tabpanel');
  const status = (text: string) => panel().getByRole('status').filter({ hasText: text });
  /** Nothing but the app's own files the whole way, and nothing new kept in the browser. */
  const nothingLeftTheTab = async () => {
    // No API call, no write.
    expect(seen).toEqual([]);
    // Storage is as the check-in left it.
    expect(await storedNow(page)).toEqual(stored);
  };
  return { d: DEMO.en, m: CATALOG.en, panel, status, nothingLeftTheTab };
}

test('staff views, on site: sign out, print and roll call stay in this tab, and a reload puts them back', async ({
  page,
}) => {
  const { d, panel, status, nothingLeftTheTab } = await staffSample(page);
  // On site: sign out with its confirm step, roll call, print.
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  await panel()
    .getByRole('button', { name: `${d['demoTab.desk.signOut']}: Alex Morgan` })
    .click();
  await panel()
    .getByRole('button', {
      name: d['demoTab.desk.confirmSignOut'].replace('{name}', 'Alex Morgan'),
    })
    .click();
  await expect(panel().getByText(d['demoTab.desk.count'].replace('{n}', '4'))).toBeVisible();
  await expect(panel().getByText(d['demoStaff.documents.flag.missing'])).toBeVisible();
  await panel().getByRole('button', { name: d['demoStaff.onSite.print'] }).click();
  await expect(status(d['demoStaff.x.printNote'])).toBeVisible();
  await panel().getByRole('button', { name: d['demoTab.desk.rollCall'], exact: true }).click();
  await panel()
    .getByRole('button', { name: /Priya Shah/ })
    .click();
  await expect(
    panel().getByText(d['demoTab.desk.rollCallCount'].replace('{n}', '1').replace('{total}', '4')),
  ).toBeVisible();
  await panel().getByRole('button', { name: d['demoTab.desk.back'] }).click();

  await nothingLeftTheTab();

  // A reload puts every sample back.
  await page.reload();
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  await expect(panel().getByText(d['demoTab.desk.count'].replace('{n}', '5'))).toBeVisible();
  await expect(panel().getByText('Alex Morgan')).toBeVisible();
});

test('staff views, visit log: search, views, filters and exports stay in this tab', async ({
  page,
}) => {
  const { d, panel, status, nothingLeftTheTab } = await staffSample(page);
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  // As the on-site test leaves it: Alex Morgan signed out (the "on site" view counts four).
  await panel()
    .getByRole('button', { name: `${d['demoTab.desk.signOut']}: Alex Morgan` })
    .click();
  await panel()
    .getByRole('button', {
      name: d['demoTab.desk.confirmSignOut'].replace('{name}', 'Alex Morgan'),
    })
    .click();
  await expect(panel().getByText(d['demoTab.desk.count'].replace('{n}', '4'))).toBeVisible();
  // Visit log: search, the views, nothing found, Clear filters, the auditor's buttons.
  await goTo(page, d, view('visit-log'));
  const rows = panel().getByTestId('demo-log-rows').getByRole('listitem');
  await expect(rows).toHaveCount(9);
  const search = panel().getByLabel(d['demoStaff.log.search']);
  await search.fill('valley');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Priya Shah');
  await search.fill('jordan lee');
  await expect(rows).toHaveCount(4);
  await search.fill('');
  const show = (key: keyof Demo) => panel().getByRole('button', { name: d[key], exact: true });
  await show('demoStaff.log.view.onSite').click();
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: 'Alex Morgan' })).toHaveCount(0);
  await show('demoStaff.log.view.documents').click();
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: d['demoStaff.documents.flag.expired'] })).toHaveCount(1);
  await show('demoStaff.log.view.refused').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(d['demoStaff.log.refused.status']);
  await expect(panel().getByText(d['demoStaff.log.refused.note'])).toBeVisible();
  await show('demoStaff.log.view.week').click();
  await show('demoStaff.log.view.all').click();
  await expect(show('demoStaff.log.view.all')).toHaveAttribute('aria-pressed', 'true');
  await search.fill('nobody by this name');
  await expect(panel().getByText(d['demoStaff.log.empty'])).toBeVisible();
  await panel().getByRole('button', { name: d['demoStaff.log.clear'] }).click();
  await expect(rows).toHaveCount(9);
  await expect(search).toHaveValue('');
  await panel().getByLabel(d['demoStaff.log.from']).fill('2099-01-01');
  await expect(panel().getByText(d['demoStaff.log.empty'])).toBeVisible();
  await panel().getByRole('button', { name: d['demoStaff.log.clear'] }).click();
  await expect(rows).toHaveCount(9);
  await panel().getByRole('button', { name: d['demoStaff.export.pdf'] }).click();
  await expect(panel().getByTestId('demo-packet')).toBeVisible();
  await expect(status(d['demoStaff.x.downloadNote'])).toBeVisible();
  await panel().getByRole('button', { name: d['demoStaff.export.csv'] }).click();
  await panel().getByRole('button', { name: d['demoStaff.export.rollCalls'] }).click();
  await panel().getByRole('button', { name: d['demoStaff.share.create'] }).click();
  await expect(status(d['demoStaff.x.shareNote'])).toBeVisible();
  await expectAccessible(page);

  await nothingLeftTheTab();
});

test('staff views, invites: an invite added and cancelled stays in this tab, and a reload takes it away', async ({
  page,
}) => {
  const { d, m, panel, status, nothingLeftTheTab } = await staffSample(page);
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  // Invites: checked like the real form, then added to the list; cancel works.
  await goTo(page, d, view('invites'));
  await panel().getByRole('button', { name: d['demoStaff.invites.send'] }).click();
  await expect(panel().getByText(d['demoStaff.invites.nameRequired'])).toBeVisible();
  await expect(panel().getByText(m['details.emailInvalid'])).toBeVisible();
  await panel().getByLabel(d['demoStaff.invites.name']).fill('Test Visitor');
  await panel().getByLabel(d['demoStaff.invites.email']).fill('test.visitor@example.invalid');
  if (visitor) await panel().getByRole('radio', { name: visitor.name.en, exact: true }).check();
  await panel().getByRole('button', { name: d['demoStaff.invites.send'] }).click();
  await expect(
    status(d['demoStaff.x.inviteAdded'].replace('{name}', 'Test Visitor')),
  ).toBeVisible();
  const invite = panel().getByTestId('invite-row').filter({ hasText: 'Test Visitor' });
  await expect(invite).toContainText(d['demoStaff.invites.status.sent']);
  await invite
    .getByRole('button', { name: d['demoStaff.invites.cancel'].replace('{name}', 'Test Visitor') })
    .click();
  await expect(invite).toContainText(d['demoStaff.invites.status.canceled']);
  await expectAccessible(page);

  await nothingLeftTheTab();

  // A reload puts every sample back.
  await page.reload();
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  await goTo(page, d, view('invites'));
  await expect(panel().getByText('Test Visitor')).toHaveCount(0);
});

test('staff views, QR code: copy, poster and tablet stay in this tab; Open sign-in page stays in the demo', async ({
  page,
}) => {
  const { d, panel, status, nothingLeftTheTab } = await staffSample(page);
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  // QR code: copy (or the sample note), the poster, the tablet; Open sign-in page stays in the demo.
  await goTo(page, d, view('qr'));
  await expect(
    panel()
      .getByRole('img', { name: /Sample Foods Plant/ })
      .first(),
  ).toBeVisible();
  await panel().getByRole('button', { name: d['demoStaff.qr.copy'] }).click();
  await expect(
    panel()
      .getByRole('button', { name: d['demoStaff.qr.copied'] })
      .or(status(d['demoStaff.x.copyNote'])),
  ).toBeVisible();
  await panel().getByRole('button', { name: d['demoStaff.poster.print'] }).click();
  await expect(panel().getByTestId('demo-poster')).toContainText(d['demoStaff.poster.headline']);
  await panel().getByRole('button', { name: d['demoStaff.tablet.create'] }).click();
  await expect(status(d['demoStaff.x.tabletNote'])).toBeVisible();
  await expectAccessible(page);
  await panel().getByRole('button', { name: d['demoStaff.qr.open'] }).click();
  await expect(page.getByRole('tab', { name: d['demoTab.tab.visitor'] })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page).toHaveURL(/\/e\/demo_sample_foods_entry$/);

  await nothingLeftTheTab();
});

test('staff views, setup: changes stay in this tab, and a reload puts every sample back', async ({
  page,
}) => {
  const { d, panel, status, nothingLeftTheTab } = await staffSample(page);
  // Setup: switches, the welcome line's counter, the record period, a read-only type, an agreement.
  await page.getByRole('tab', { name: d['demoTab.tab.setup'] }).click();
  const weekly = panel().getByRole('switch', { name: d['demoStaff.emails.weekly'] });
  await expect(weekly).toBeChecked();
  await weekly.click();
  await expect(weekly).not.toBeChecked();
  const english = panel().getByLabel(d['demoStaff.setup.english'], { exact: true });
  await expect(panel().getByText('0/140', { exact: true })).toHaveCount(2);
  await english.fill('Welcome to the plant');
  await expect(panel().getByText('20/140', { exact: true })).toBeVisible();
  const retention = panel().getByRole('combobox', { name: d['demoStaff.retention.title'] });
  await expect(retention).toHaveValue('2');
  await retention.selectOption('5');
  await expect(status(d['demoStaff.x.note']).first()).toBeVisible();
  if (visitor) {
    await panel()
      .getByRole('button', { name: `${d['demoStaff.setup.edit']} ${visitor.name.en}` })
      .click();
    await expect(panel().getByText(visitor.questions[0]?.label.en ?? '')).toBeVisible();
  }
  await panel().locator('summary').first().click();
  await panel().getByRole('button', { name: d['demoStaff.branding.choose'] }).click();
  await expectAccessible(page);

  await nothingLeftTheTab();

  // A reload puts every sample back.
  await page.reload();
  await expect(weekly).toBeChecked();
  await expect(panel().getByText('0/140', { exact: true })).toHaveCount(2);
  await expect(retention).toHaveValue('2');
});

test('the visit log and the packet preview never show a screening answer', async ({ page }) => {
  const d = DEMO.en;
  await useLanguage(page, 'en');
  await openDemo(page);
  await page.getByRole('tab', { name: d['demoTab.tab.front-desk'] }).click();
  await goTo(page, d, view('visit-log'));
  const panel = page.getByRole('tabpanel');
  await panel.getByRole('button', { name: d['demoStaff.export.pdf'] }).click();
  await expect(panel.getByTestId('demo-packet')).toBeVisible();
  const food = PACKS.find((p) => p.id === 'food_plant');
  if (!food) throw new Error('no food pack');
  const questions = food.visitorTypes.flatMap((t) => t.questions);
  expect(questions.length).toBeGreaterThan(0);
  for (const show of ['all', 'refused'] as const) {
    if (show === 'refused')
      await panel.getByRole('button', { name: d['demoStaff.log.view.refused'] }).click();
    const text = await panel.innerText();
    for (const q of questions)
      for (const label of [q.label.en, q.label.es].filter(Boolean))
        expect(text, `${show}: a question's wording`).not.toContain(label);
    expect(text.toLowerCase(), show).not.toMatch(/\banswered\b|\bscreening: /);
  }
});
