// The reason step before Stripe's cancel page (decision 0038): one screen,
// nothing preselected, the reason optional ("Skip and cancel", decision 0072),
// an optional note for three reasons, "Continue" and "Keep my plan" side by
// side, and the body the API is sent. The browser
// suite's server has billing off, so billing and the cancel route are stubbed.
import type { Page, Route } from '@playwright/test';
import { NOTE_MAX, REASONS_WITH_NOTE, RETENTION_REASONS } from '@app/shared/retention';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const DAY = 86_400_000;
const end = new Date(Date.now() + 14 * DAY).toISOString();
const live = (ending = false) => ({
  enabled: true,
  status: 'active',
  plan: 'monthly',
  trialEnd: null,
  currentPeriodEnd: end,
  cancelAtPeriodEnd: ending,
  cancelAt: ending ? end : null,
  qrActive: true,
  trialAvailable: false,
  deletesOn: null,
});

/** Stubs billing, and the cancel route, recording each body it is sent. */
async function stub(page: Page, billing: object = live()) {
  const bodies: unknown[] = [];
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: billing }));
  await page.route('**/api/billing/portal/cancel', (route: Route) => {
    bodies.push(route.request().postDataJSON());
    // Stand in for Stripe's cancel page: somewhere on our own site.
    return route.fulfill({ json: { url: new URL('/app/visits', page.url()).toString() } });
  });
  return bodies;
}

const m = CATALOG.en;
const continueButton = (page: Page) => page.getByRole('button', { name: m['cancel.continue'] });

test('each reason’s Continue sends the right body; the note shows for three reasons only', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-reasons');
  const bodies = await stub(page);
  for (const reason of RETENTION_REASONS) {
    await page.goto('/app/billing/cancel');
    await expect(page.getByRole('heading', { name: m['cancel.title'] })).toBeFocused();
    // The reason is optional (decision 0072): Continue works with none picked.
    await expect(continueButton(page)).toBeEnabled();
    await page.getByRole('radio', { name: m[`cancel.reason.${reason}`] }).check();
    const note = page.getByRole('textbox');
    const withNote = REASONS_WITH_NOTE.includes(reason);
    await expect(note).toHaveCount(withNote ? 1 : 0);
    if (withNote) {
      const label =
        reason === 'other'
          ? m['cancel.noteOther']
          : reason === 'switching'
            ? m['cancel.noteSwitching']
            : m['cancel.noteMissing'];
      await expect(page.getByRole('textbox', { name: label })).toBeVisible();
      await note.fill('  We need badge printing.  ');
      await expect(
        page.getByText(m['cancel.noteLeft'].replace('{n}', String(NOTE_MAX - 27))),
      ).toBeVisible();
    }
    await continueButton(page).click();
    await expect(page).toHaveURL(/\/app\/visits$/);
    expect(bodies.at(-1)).toEqual(
      withNote ? { reason, note: 'We need badge printing.' } : { reason },
    );
  }
});

test('keyboard only: from the heading to Continue, and Keep my plan goes back', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-keys');
  const bodies = await stub(page);
  await page.goto('/app/billing/cancel');
  await expect(page.getByRole('heading', { name: m['cancel.title'] })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('radio', { name: m['cancel.reason.too_expensive'] })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: m['cancel.reason.not_using'] })).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: m['cancel.skip'] })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(continueButton(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: m['cancel.keep'] })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/app\/visits$/);
  expect(bodies).toEqual([{ reason: 'not_using' }]);

  // With no reason picked: the radios, Skip and cancel, Continue, then Keep my plan.
  await page.goto('/app/billing/cancel');
  await expect(page.getByRole('heading', { name: m['cancel.title'] })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: m['cancel.skip'] })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(continueButton(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: m['cancel.keep'] })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/app\/billing$/);
});

test('every control is at least 44 by 44, and the page is sound', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-sizes');
  await stub(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/billing/cancel');
  await screenIsSound(page);
  await page.getByRole('radio', { name: m['cancel.reason.missing_feature'] }).check();
  const controls = [
    ...(await page.locator('fieldset label').all()),
    page.getByRole('textbox'),
    page.getByRole('button', { name: m['cancel.skip'] }),
    continueButton(page),
    page.getByRole('link', { name: m['cancel.keep'] }),
  ];
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await screenIsSound(page);
});

test('a non-owner, and a plan already set to end, are sent back to Billing', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-guard');
  await stub(page, live(true));
  await page.goto('/app/billing/cancel');
  await expect(page).toHaveURL(/\/app\/billing$/);

  await page.unroute('**/api/billing');
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: live() }));
  await page.route('**/api/me', async (route: Route) => {
    const me = (await (await route.fetch()).json()) as { user: Record<string, unknown> };
    return route.fulfill({ json: { ...me, user: { ...me.user, role: 'admin' } } });
  });
  await page.goto('/app/billing/cancel');
  await expect(page).toHaveURL(/\/app\/billing$/);
  await expect(page.getByRole('link', { name: m['billing.cancel'] })).toHaveCount(0);
});

test('a failed request says so, with the support email', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-fails');
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: live() }));
  await page.route('**/api/billing/portal/cancel', (route: Route) =>
    route.fulfill({ status: 502, json: { error: { code: 'upstream', message: 'down' } } }),
  );
  await page.goto('/app/billing/cancel');
  await page.getByRole('radio', { name: m['cancel.reason.other'] }).check();
  await continueButton(page).click();
  await expect(page.getByRole('alert')).toContainText('hello@entrisa.com');
  await expect(continueButton(page)).toBeEnabled();
});

// The pictures for review: the reason step in both languages, at two widths,
// with nothing chosen and with a note reason chosen; and the three notices.
test('screenshots', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-android', 'one set is enough');
  await useLanguage(page, 'en');
  await signUpSite(page, 'cancel-shots');
  for (const language of ['en', 'es'] as const) {
    await useLanguage(page, language);
    await stub(page);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto('/app/billing/cancel');
      await expect(
        page.getByRole('heading', { name: CATALOG[language]['cancel.title'] }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`reasons-${language}-${width}.png`),
        fullPage: true,
      });
      await page
        .getByRole('radio', { name: CATALOG[language]['cancel.reason.missing_feature'] })
        .check();
      await page
        .getByRole('textbox')
        .fill(
          language === 'en'
            ? 'We need visitor badges printed at the gate.'
            : 'Necesitamos imprimir gafetes en la entrada.',
        );
      await page.screenshot({
        path: testInfo.outputPath(`note-${language}-${width}.png`),
        fullPage: true,
      });
    }
  }
  await useLanguage(page, 'en');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.unroute('**/api/billing');
  const states = [live(false), live(false), live(true)];
  let n = 0;
  await page.route('**/api/billing', (route: Route) =>
    route.fulfill({ json: states[Math.min(n++, states.length - 1)] }),
  );
  await page.goto('/app/billing?cancelled=1');
  await expect(page.getByText(m['billing.checking'])).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('notice-checking-en-390.png'),
    fullPage: true,
  });
  await expect(page.getByText(m['billing.cancelled'])).toBeVisible({ timeout: 10_000 });
  await page.screenshot({
    path: testInfo.outputPath('notice-went-through-en-390.png'),
    fullPage: true,
  });
  await page.unroute('**/api/billing');
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: live(false) }));
  await page.goto('/app/billing?cancelled=1');
  await expect(page.getByText(m['billing.stillActive'])).toBeVisible({ timeout: 15_000 });
  await page.screenshot({
    path: testInfo.outputPath('notice-still-active-en-390.png'),
    fullPage: true,
  });
});
