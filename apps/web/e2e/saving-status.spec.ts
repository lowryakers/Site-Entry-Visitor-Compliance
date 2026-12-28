// Setup says "Saving…" from the moment a save is sent until the server
// answers, then "Saved"; and while any save is on its way, leaving asks
// first: the app's own links and Back get a dialog, a reload gets the
// browser's prompt. Cancelling keeps the page and the save, which lands.
import type { Page, Route, TestInfo } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, staffNav, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

/** Holds every request to `path` with `method` until release() is called. */
async function hold(page: Page, path: string, method: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let sent = 0;
  await page.route(`**${path}`, async (route: Route) => {
    if (route.request().method() !== method) {
      await route.fallback();
      return;
    }
    sent += 1;
    await held;
    await route.continue();
  });
  return { release, sent: () => sent };
}

/** Every native dialog the page opens (a reload's beforeunload), dismissed: stay. */
function watchDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on('dialog', (dialog) => {
    seen.push(dialog.type());
    void dialog.dismiss();
  });
  return seen;
}

/** A screenshot kept with the test's results (CI's report has them for each device). */
async function shot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: 'image/png' });
}

/** Setup, reached by the app's own link, so Back is a move inside the app. */
async function openSetupInApp(page: Page, c: (typeof CATALOG)['en' | 'es']) {
  await page.goto('/app/visits');
  await (await staffNav(page)).getByRole('link', { name: c['nav.setup'], exact: true }).click();
  await expect(page).toHaveURL(/\/app\/setup$/);
}

for (const language of ['en', 'es'] as const) {
  const c = CATALOG[language];

  test(`${language}: Saving… until the server answers, and leaving mid-save asks first`, async ({
    page,
  }, info) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `saving-${language}-${info.project.name}`);
    await useLanguage(page, language);
    const dialogs = watchDialogs(page);
    await openSetupInApp(page, c);

    const { release, sent } = await hold(page, '/api/staff/branding', 'PUT');
    const welcome = page
      .getByRole('group', { name: c['branding.welcome.title'] })
      .getByLabel(c['setup.english']);
    const line = `Hard hats past the yellow line ${language}`;
    await welcome.fill(line);
    const button = page.getByRole('button', { name: c['branding.welcome.save'] });
    await button.click();

    // Sent and not answered: Saving…, and no Saved anywhere ("Saved" exactly,
    // not the "Unsaved" inside other words).
    const status = button.locator('xpath=../..').getByRole('status');
    await expect(status).toHaveText(c['setup.saving']);
    expect(sent()).toBe(1);
    await expect(page.getByText(c['setup.saved'], { exact: true })).toHaveCount(0);
    await screenIsSound(page);
    await shot(page, info, `saving-${language}`);

    // An in-app link: asked, and the page stays.
    await (await staffNav(page)).getByRole('link', { name: c['nav.log'], exact: true }).click();
    const ask = page.getByRole('alertdialog', { name: c['leaveWhileSaving.title'] });
    await expect(ask).toBeVisible();
    await expect(ask).toContainText(c['leaveWhileSaving.body']);
    await expect(page).toHaveURL(/\/app\/setup$/);
    // The safe answer has the focus.
    await expect(ask.getByRole('button', { name: c['leaveWhileSaving.stay'] })).toBeFocused();
    await screenIsSound(page);
    await shot(page, info, `leave-warning-${language}`);
    await ask.getByRole('button', { name: c['leaveWhileSaving.stay'] }).click();
    await expect(ask).toBeHidden();
    await expect(page).toHaveURL(/\/app\/setup$/);
    // Staying keeps the screen as it was: the edit, and Saving….
    await expect(status).toHaveText(c['setup.saving']);
    await expect(welcome).toHaveValue(line);

    // Back: asked too, and staying keeps the page and its address.
    await page.evaluate(() => {
      history.back();
    });
    await expect(ask).toBeVisible();
    await expect(page).toHaveURL(/\/app\/setup$/);
    await page.keyboard.press('Escape');
    await expect(ask).toBeHidden();
    await expect(page).toHaveURL(/\/app\/setup$/);
    await expect(status).toHaveText(c['setup.saving']);
    await expect(welcome).toHaveValue(line);

    // A reload: the browser's own prompt, dismissed, so the page stays.
    await page.evaluate(() => {
      setTimeout(() => {
        location.reload();
      }, 0);
    });
    await expect.poll(() => dialogs).toEqual(['beforeunload']);
    await expect(status).toHaveText(c['setup.saving']);
    await expect(welcome).toHaveValue(line);

    // The server answers: Saved, and the edit outlives a reload.
    release();
    await expect(status).toHaveText(c['setup.saved']);
    await page.reload();
    await expect(
      page.getByRole('group', { name: c['branding.welcome.title'] }).getByLabel(c['setup.english']),
    ).toHaveValue(line);
    // Nothing in flight by then, so the reload asked nothing more.
    expect(dialogs).toEqual(['beforeunload']);
  });
}

test('nothing in flight: no warning on a link, Back or a reload', async ({ page }, info) => {
  const c = CATALOG.en;
  await useLanguage(page, 'en');
  await signUpSite(page, `saving-none-${info.project.name}`);
  const dialogs = watchDialogs(page);
  await openSetupInApp(page, c);

  // Saved, then an unsaved edit: neither is a save on its way.
  await page
    .getByRole('group', { name: c['branding.welcome.title'] })
    .getByLabel(c['setup.english'])
    .fill('Sign in at the gate');
  const button = page.getByRole('button', { name: c['branding.welcome.save'] });
  await button.click();
  await expect(button.locator('xpath=../..').getByRole('status')).toHaveText(c['setup.saved']);
  await page.getByLabel(c['branding.color.hex']).fill('1a73e8');

  const ask = page.getByRole('alertdialog');
  await (await staffNav(page)).getByRole('link', { name: c['nav.log'], exact: true }).click();
  await expect(page).toHaveURL(/\/app\/visits$/);
  await page.evaluate(() => {
    history.back();
  });
  await expect(page).toHaveURL(/\/app\/setup$/);
  await page.reload();
  await expect(page.getByRole('button', { name: c['branding.welcome.save'] })).toBeVisible();
  await expect(ask).toHaveCount(0);
  expect(dialogs).toEqual([]);
});

test('two saves at once: the warning holds until the last is answered', async ({ page }, info) => {
  const c = CATALOG.en;
  await useLanguage(page, 'en');
  await signUpSite(page, `saving-two-${info.project.name}`);
  await openSetupInApp(page, c);

  const branding = await hold(page, '/api/staff/branding', 'PUT');
  const settings = await hold(page, '/api/staff/settings', 'PUT');
  await page
    .getByRole('group', { name: c['branding.welcome.title'] })
    .getByLabel(c['setup.english'])
    .fill('One of two');
  const button = page.getByRole('button', { name: c['branding.welcome.save'] });
  await button.click();
  const retention = page.getByLabel(c['retention.title']);
  await retention.selectOption('3');
  const welcomeStatus = button.locator('xpath=../..').getByRole('status');
  const retentionStatus = retention.locator('xpath=..').getByRole('status');
  await expect(welcomeStatus).toHaveText(c['setup.saving']);
  await expect(retentionStatus).toHaveText(c['setup.saving']);

  // The first is answered; the second still holds the warning.
  branding.release();
  await expect(welcomeStatus).toHaveText(c['setup.saved']);
  const ask = page.getByRole('alertdialog', { name: c['leaveWhileSaving.title'] });
  await (await staffNav(page)).getByRole('link', { name: c['nav.log'], exact: true }).click();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: c['leaveWhileSaving.stay'] }).click();

  // The last is answered: leaving is just leaving.
  settings.release();
  await expect(retentionStatus).toHaveText(c['settings.saved']);
  await (await staffNav(page)).getByRole('link', { name: c['nav.log'], exact: true }).click();
  await expect(page).toHaveURL(/\/app\/visits$/);
  await expect(ask).toHaveCount(0);
});
