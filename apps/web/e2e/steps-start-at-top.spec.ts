// Every visitor step starts at the top, its heading focused (a screen reader
// hears the new screen), and the visitor can see their last signature took:
// "Form 2 of 2" and "Signed: …". Tapping a button at the bottom of one screen
// used to open the next one still scrolled down, at its empty signature pad, so
// the form looked reset. Also: "Signed out" from the top, under the demo's
// banner, and a file picker worded in the page's language, not the browser's.
// On phones (Android here; iPhone in CI), in English and Spanish.
import type { Locator, Page } from '@playwright/test';
import { localize, type Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { answerAll, certificatePhoto, drawSignature, fillContact, useLanguage } from './flows.ts';
import { CATALOG, entryUrl, kioskUrl, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const food = PACKS.find((p) => p.id === 'food_plant');
const visitor = food?.visitorTypes.find((t) => t.key === 'visitor');
const contractor = food?.visitorTypes.find((t) => t.key === 'contractor');
const starter = PACKS.find((p) => p.id === 'starter');
const guest = starter?.visitorTypes.find((t) => t.key === 'guest');

const title = (key: string, language: Language) => {
  const a = food?.agreements.find((x) => x.key === key);
  if (!a) throw new Error(`food pack has no agreement ${key}`);
  return localize(a.title, language);
};

const phonesOnly = (project: string) => {
  test.skip(!project.startsWith('phone'), 'phone screens: Android, and iPhone in CI');
};

// Set SCREENSHOTS=1 to refresh the PR's pictures: the screen as the phone
// shows it (not the full page), 390px wide, and the page's scrollWidth.
const shoot = async (page: Page, name: string, height = 844) => {
  if (!process.env.SCREENSHOTS) return;
  const before = page.viewportSize();
  await page.setViewportSize({ width: 390, height });
  await page.screenshot({ path: `../../docs/screenshots/ux-polish/${name}.png` });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  console.log(`screenshot ${name}: scrollWidth ${String(width)}`);
  if (before) await page.setViewportSize(before);
};

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** The precondition that makes each check mean something: the visitor is scrolled down. */
async function expectScrolledDown(page: Page) {
  expect(await scrollY(page), 'scrolled down before the tap').toBeGreaterThan(0);
}

/** A new screen: at the very top, its whole heading on screen, and focused. */
async function expectNewScreenAtTop(page: Page, heading: Locator) {
  await expect(heading).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(0);
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(heading).toBeFocused();
  expect(await heading.evaluate((h) => h.tagName)).toBe('H1');
}

const h1 = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

async function startDemoVisitor(page: Page, language: Language) {
  if (!visitor) throw new Error('food pack has no visitor');
  await page.goto('/try');
  await page.getByRole('button', { name: localize(visitor.name, language) }).click();
  await answerAll(page, visitor.questions, language);
}

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];
  const formOf = (n: number, total: number) =>
    m['agreement.formOf'].replace('{n}', String(n)).replace('{total}', String(total));

  test(`${language}: the next agreement opens at the top, saying the last one is signed`, async ({
    page,
  }, info) => {
    phonesOnly(info.project.name);
    const first = title('food_safety_rules', language);
    const second = title('confidentiality', language);
    await useLanguage(page, language);
    await startDemoVisitor(page, language);
    await page.getByRole('button', { name: m['common.continue'] }).click();

    await expect(h1(page, first)).toBeVisible();
    await expect(page.getByText(formOf(1, 2), { exact: true })).toBeVisible();
    const pad = page.locator('svg[role="img"]');
    await pad.scrollIntoViewIfNeeded();
    await drawSignature(page, 'touch');
    const sign = page.getByRole('button', { name: m['agreement.sign'] });
    await sign.scrollIntoViewIfNeeded();
    await expectScrolledDown(page);
    await sign.click();

    await expectNewScreenAtTop(page, h1(page, second));
    await expect(page.getByText(formOf(2, 2), { exact: true })).toBeVisible();
    await expect(
      page.getByRole('status').filter({
        hasText: m['agreement.previousSaved'].replace('{title}', first),
      }),
    ).toBeVisible();
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    await shoot(page, `${language}-form-2-after-signing`);

    // Back: form 1 with its signature still drawn, from the top, no "Signed" note.
    const back = page.getByRole('button', { name: m['common.back'] });
    await back.scrollIntoViewIfNeeded();
    await expectScrolledDown(page);
    await back.click();
    await expectNewScreenAtTop(page, h1(page, first));
    await expect(pad.locator('path')).toHaveAttribute('d', /L/);
    await expect(
      page.getByText(m['agreement.previousSaved'].split('{title}')[0] ?? ''),
    ).toHaveCount(0);
  });

  test(`${language}: the first agreement opens at the top after the details`, async ({
    page,
  }, info) => {
    phonesOnly(info.project.name);
    if (!visitor) throw new Error('food pack has no visitor');
    await useLanguage(page, language);
    await page.goto(entryUrl('food_plant'));
    await page.getByRole('button', { name: localize(visitor.name, language) }).click();
    await page.getByLabel(m['details.firstName']).fill('Rosa');
    await page.getByLabel(m['details.lastName']).fill('Top');
    await fillContact(page, language);
    await answerAll(page, visitor.questions, language);
    const next = page.getByRole('button', { name: m['common.continue'] });
    await next.scrollIntoViewIfNeeded();
    await expectScrolledDown(page);
    await next.click();
    await expectNewScreenAtTop(page, h1(page, title('food_safety_rules', language)));
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    await shoot(page, `${language}-first-agreement-after-details`);
  });

  test(`${language}: "Signed out" starts at the top, under the demo's banner`, async ({
    page,
  }, info) => {
    phonesOnly(info.project.name);
    if (!visitor) throw new Error('food pack has no visitor');
    // The size of an iPhone 14's screen in Safari.
    await page.setViewportSize({ width: 390, height: 664 });
    await useLanguage(page, language);
    await startDemoVisitor(page, language);
    await page.getByRole('button', { name: m['common.continue'] }).click();
    for (let i = 0; i < visitor.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }
    await expect(h1(page, m['pass.title'])).toBeVisible();
    await page.getByRole('button', { name: m['pass.signOut'] }).click();
    const confirm = page.getByRole('button', { name: m['pass.confirmSignOut'] });
    await confirm.scrollIntoViewIfNeeded();
    await expectScrolledDown(page);
    await confirm.click();

    const heading = h1(page, m['pass.signedOut']);
    await expectNewScreenAtTop(page, heading);
    // Wholly below the sticky banner, not under it.
    const banner = page.getByRole('status').filter({ hasText: m['demo.banner'] });
    const [b, h] = await Promise.all([banner.boundingBox(), heading.boundingBox()]);
    if (!b || !h) throw new Error('banner or heading not on screen');
    expect(h.y).toBeGreaterThanOrEqual(b.y + b.height);
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    await shoot(page, `${language}-signed-out-iphone`, 664);
  });

  test(`${language}: the certificate picker is worded in the page's language`, async ({
    page,
  }, info) => {
    phonesOnly(info.project.name);
    if (!contractor) throw new Error('food pack has no contractor');
    await useLanguage(page, language);
    await page.goto(entryUrl('food_plant'));
    await page.getByRole('button', { name: localize(contractor.name, language) }).click();
    await page.getByLabel(m['details.firstName']).fill('Luis');
    await page.getByLabel(m['details.lastName']).fill('Picker');
    await fillContact(page, language);
    await answerAll(page, contractor.questions, language);
    const next = page.getByRole('button', { name: m['common.continue'] });
    await next.scrollIntoViewIfNeeded();
    await next.click();
    await expectNewScreenAtTop(page, h1(page, m['document.insurance.title']));

    const field = page.getByLabel(m['document.file']);
    const picker = page.locator('div').filter({ has: field }).last();
    await expect(picker).toHaveText(`${m['document.chooseFile']}${m['document.noFile']}`);
    await expect(picker.getByText(m['document.chooseFile'], { exact: true })).toBeVisible();
    await expect(picker.getByText(m['document.noFile'], { exact: true })).toBeVisible();
    // One control, named by its visible label and button text.
    await expect(field).toHaveAccessibleName(`${m['document.file']} ${m['document.chooseFile']}`);
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
    await shoot(page, `${language}-certificate-step`);

    // Reached by keyboard (Shift+Tab back from the date), its focus ring on the box.
    // Safari tabs only to text fields unless told otherwise: there, focusable is enough.
    const date = page.getByLabel(m['document.expiresOn']);
    await date.focus();
    if (info.project.name === 'phone-iphone') await field.focus();
    else await page.keyboard.press('Shift+Tab');
    await expect(field).toBeFocused();
    if (info.project.name !== 'phone-iphone')
      expect(await picker.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');

    await field.setInputFiles(certificatePhoto());
    await expect(picker.getByText(certificatePhoto().name, { exact: true })).toBeVisible();
    await expect(picker.getByText(m['document.noFile'], { exact: true })).toHaveCount(0);
  });
}

test('the kiosk: the first agreement opens at the top after the details', async ({ page }) => {
  if (!guest) throw new Error('starter pack has no guest');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await page.goto(kioskUrl('starter'));
  await page.getByRole('button', { name: guest.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Kim');
  await page.getByLabel(m['details.lastName']).fill('Kiosk');
  await fillContact(page, 'en');
  await answerAll(page, guest.questions, 'en');
  const next = page.getByRole('button', { name: m['common.continue'] });
  await next.scrollIntoViewIfNeeded();
  await expectScrolledDown(page);
  await next.click();
  const firstAgreement = starter?.agreements.find((a) => a.key === guest.agreements[0]);
  if (!firstAgreement) throw new Error('starter guest has no agreement');
  await expectNewScreenAtTop(page, h1(page, firstAgreement.title.en));
});

test('with reduced motion, the next screen still starts at the top', async ({ page }, info) => {
  phonesOnly(info.project.name);
  if (!visitor) throw new Error('food pack has no visitor');
  const m = CATALOG.en;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await useLanguage(page, 'en');
  await page.goto(entryUrl('food_plant'));
  await page.getByRole('button', { name: visitor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Rae');
  await page.getByLabel(m['details.lastName']).fill('Still');
  await fillContact(page, 'en');
  await answerAll(page, visitor.questions, 'en');
  const next = page.getByRole('button', { name: m['common.continue'] });
  await next.scrollIntoViewIfNeeded();
  await expectScrolledDown(page);
  await next.click();
  // At the top at once: no animation to wait for.
  await expect(h1(page, title('food_safety_rules', 'en'))).toBeVisible();
  await expect.poll(() => scrollY(page), { timeout: 1000 }).toBe(0);
});

test('a stop at the questions opens at the top', async ({ page }, info) => {
  phonesOnly(info.project.name);
  if (!visitor) throw new Error('food pack has no visitor');
  const m = CATALOG.en;
  const q = visitor.questions.find((x) => x.type === 'yes_no' && x.allowedAnswer);
  if (!q || q.type !== 'yes_no') throw new Error('no stopping question');
  await useLanguage(page, 'en');
  await startDemoVisitor(page, 'en');
  await page
    .getByRole('group', { name: q.label.en })
    .getByRole('radio', { name: q.allowedAnswer === 'no' ? m['questions.yes'] : m['questions.no'] })
    .check();
  const next = page.getByRole('button', { name: m['common.continue'] });
  await next.scrollIntoViewIfNeeded();
  await expectScrolledDown(page);
  await next.click();
  await expectNewScreenAtTop(page, h1(page, m['blocked.title']));
});
