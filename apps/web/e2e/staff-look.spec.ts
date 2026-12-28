// The staff app's calmer states, and who sees billing (decision 0026): only an
// owner is offered the trial; admins read billing; staff do not see it at all,
// and everyone else is told who can start the trial. The browser suite's own
// server has billing off, so the API's answer is the one a real site gives,
// set in flight.
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { closeStaffNav, driverArrives, screenIsSound, staffNav, useLanguage } from './flows.ts';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';
import { expectNoHorizontalScroll } from './support.ts';

const m = CATALOG.en;

const notLive = {
  enabled: true,
  status: null,
  plan: null,
  trialEnd: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  qrActive: false,
  trialAvailable: true,
  deletesOn: null,
};

async function notLiveYet(target: Page | BrowserContext) {
  await target.route('**/api/billing', (route) => route.fulfill({ json: notLive }));
}

async function invite(page: Page, email: string, role: 'admin' | 'staff') {
  await page.goto('/app/setup');
  await page.getByLabel(m['team.name']).fill(role === 'admin' ? 'Ada Admin' : 'Sid Staff');
  await page.getByLabel(m['team.email']).fill(email);
  await page.locator('#invite-role').selectOption(role);
  await page.getByRole('button', { name: m['team.invite'] }).click();
  await expect(page.getByText(m['team.sent'].replace('{email}', email))).toBeVisible();
}

/** A coworker on their own phone, signed in by their emailed link. */
async function coworker(browser: Browser, baseURL: string, email: string) {
  const context = await browser.newContext({ baseURL });
  await notLiveYet(context);
  const page = await context.newPage();
  await page.addInitScript(() => {
    localStorage.setItem('language', 'en');
  });
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  return { context, page };
}

/** A tab, shown: in the header, or at 820px and under in the opened menu. */
const tab = async (page: Page, key: 'nav.billing' | 'nav.setup') =>
  (await staffNav(page)).getByRole('link', { name: m[key], exact: true });
/** A tab nowhere: not in the header's tabs, nor in the phone menu, open or not. */
const noTab = (page: Page, key: 'nav.billing' | 'nav.setup') =>
  page.getByRole('link', { name: m[key], exact: true, includeHidden: true });
const trialLink = (page: Page) =>
  page.getByRole('link', { name: m['billing.qrOffAction'], exact: true });
const askOwner = (page: Page) => page.getByText(m['qr.askOwner']);

async function soundEverywhere(page: Page) {
  await screenIsSound(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalScroll(page);
}

test('only an owner is offered the trial; staff do not see billing at all', async ({
  page,
  browser,
}, info) => {
  const baseURL = info.project.use.baseURL ?? '';
  await useLanguage(page, 'en');
  await notLiveYet(page);
  await signUpSite(page, `billing-${info.project.name}`);
  const stamp = `${info.project.name}-${String(Date.now())}`;
  const adminEmail = `admin-${stamp}@example.com`;
  const staffEmail = `staff-${stamp}@example.com`;
  await invite(page, adminEmail, 'admin');
  await invite(page, staffEmail, 'staff');

  // The owner: a calm setup notice (a status, not an alert) and the one next step.
  await page.goto('/app/qr');
  const notice = page.getByRole('status').filter({ hasText: m['qr.notLive'] });
  await expect(notice).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(trialLink(page)).toBeVisible();
  await expect(await tab(page, 'nav.billing')).toBeVisible();
  await closeStaffNav(page);
  await soundEverywhere(page);

  // An admin reads billing, but is not offered the trial anywhere.
  const admin = await coworker(browser, baseURL, adminEmail);
  await expect(await tab(admin.page, 'nav.billing')).toBeVisible();
  await closeStaffNav(admin.page);
  await expect(admin.page.getByText(m['qr.askOwner'])).toBeVisible(); // the checklist
  // In any role: the checklist's trial action is a button (decision 0056).
  await expect(admin.page.getByText(m['start.trialAction'], { exact: true })).toHaveCount(0);
  await admin.page.goto('/app/qr');
  await expect(askOwner(admin.page)).toBeVisible();
  await expect(trialLink(admin.page)).toHaveCount(0);
  await admin.page.goto('/app/billing');
  await expect(admin.page.getByText(m['billing.ownerOnly'])).toBeVisible();
  await expect(admin.page.getByRole('button')).not.toContainText([/free trial/i]);
  await soundEverywhere(admin.page);
  await admin.context.close();

  // Staff: no Billing tab, and the address leads back to On site.
  const staff = await coworker(browser, baseURL, staffEmail);
  await expect(noTab(staff.page, 'nav.billing')).toHaveCount(0);
  await staff.page.goto('/app/billing');
  await expect(staff.page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await expect(staff.page).toHaveURL(/\/app\/?$/);
  await staff.page.goto('/app/qr');
  await expect(askOwner(staff.page)).toBeVisible();
  await expect(trialLink(staff.page)).toHaveCount(0);
  await soundEverywhere(staff.page);
  await staff.context.close();
});

test('the roll call button is quiet only when the list says nobody is here', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `muster-${info.project.name}`);
  const rollCall = page.getByRole('link', { name: m['rollCall.start'], exact: true });
  const fill = () => rollCall.evaluate((el) => getComputedStyle(el).backgroundColor);
  const RED = 'rgb(185, 28, 28)';

  // Loaded and empty: outlined, still there, still a link.
  await page.goto('/app');
  await expect(page.getByText(m['onSite.empty'])).toBeVisible();
  await expect(rollCall).toBeVisible();
  expect(await fill()).not.toBe(RED);
  expect(await rollCall.evaluate((el) => getComputedStyle(el).color)).toBe(RED);
  await screenIsSound(page);

  // Not knowing is an emergency: solid while the list cannot be read.
  await page.route('**/api/staff/on-site', (route) => route.abort());
  await page.reload();
  await expect(rollCall).toBeVisible();
  expect(await fill()).toBe(RED);
  await page.unroute('**/api/staff/on-site');

  // Someone on site: solid.
  await driverArrives(page, site.qrPath, 'Ana');
  await page.goto('/app');
  await expect(page.getByText(m['onSite.count'].replace('{n}', '1'))).toBeVisible();
  expect(await fill()).toBe(RED);
});

test('empty screens say what is and give the one next step', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `empty-${info.project.name}`);

  await page.goto('/app');
  await expect(page.getByText(m['onSite.empty'])).toBeVisible();
  await page.getByRole('link', { name: m['onSite.openQr'] }).click();
  await expect(page.getByRole('heading', { name: m['qr.title'] })).toBeVisible();

  // Nothing recorded yet, then a search that matches nothing, then cleared.
  await page.goto('/app/visits');
  await expect(page.getByText(m['log.none'])).toBeVisible();
  await page.getByLabel(m['log.search']).fill('Nobody by this name');
  await expect(page.getByText(m['log.empty'])).toBeVisible();
  await screenIsSound(page);
  await page.getByRole('button', { name: m['log.clear'] }).click();
  await expect(page.getByText(m['log.none'])).toBeVisible();
  await expect(page.getByLabel(m['log.search'])).toHaveValue('');
});

test('a save waits for a change, and says so', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `saves-${info.project.name}`);
  await page.goto('/app/setup');

  // No brand color: an empty swatch and plain words, nothing pretending to be chosen.
  await expect(page.getByText(m['branding.color.unset'])).toBeVisible();
  await expect(page.getByLabel(m['branding.color.hex'])).toHaveAttribute(
    'placeholder',
    m['branding.color.notSet'],
  );
  const saveColor = page.getByRole('button', { name: m['branding.color.save'] });
  await expect(saveColor).toBeDisabled();
  await expect(saveColor.locator('xpath=../..').getByRole('status')).toHaveText(
    m['setup.noChanges'],
  );
  await screenIsSound(page);

  // A visitor type: Save is off until something changes, then it says Saved.
  await page.getByRole('link', { name: m['setup.edit'] }).first().click();
  const save = page.getByRole('button', { name: m['setup.save'] });
  await expect(save).toBeDisabled();
  const status = save.locator('xpath=../..').getByRole('status');
  await expect(status).toHaveText(m['setup.noChanges']);
  await page.getByLabel(m['setup.english']).first().fill('Delivery driver');
  await expect(save).toBeEnabled();
  await expect(status).toHaveText('');
  await save.click();
  await expect(status).toHaveText(m['setup.saved']);
  await expect(save).toBeDisabled();
});
