// Steps shared by the browser suites: setting the language, checking a screen,
// answering a pack's question, drawing a signature.
import { expect, type Locator, type Page } from '@playwright/test';
import { localize, type Language } from '@app/shared/locale';
import { shownQuestions } from '@app/shared/rules';
import type { DocumentKind, Pack } from '@app/shared';
import { PNG } from 'pngjs';
import { CATALOG, PACKS } from './packs.ts';
import { expectAccessible, expectFieldEdges, expectNoHorizontalScroll } from './support.ts';

type PackQuestion = Pack['visitorTypes'][number]['questions'][number];

/**
 * Where the staff app's tabs, Help and Sign out are (decision 0129): the header
 * on a wide screen; at 820px and under, the menu, opened here first. Waits for
 * the signed-in app's own header (the one that holds the menu), so it never
 * answers for the loading screen or a sign-in screen, which show the logo too.
 */
export async function staffNav(page: Page): Promise<Locator> {
  const header = page.getByRole('banner').filter({ has: page.locator('#staff-menu') });
  await expect(header.getByRole('link', { name: 'Entrisa', exact: true })).toBeVisible();
  const button = page.locator('button[aria-controls="staff-menu"]');
  if (!(await button.isVisible())) return header;
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  const menu = page.locator('#staff-menu');
  await expect(menu).toBeVisible();
  return menu;
}

/** Closes the staff app's phone menu if it is open (Escape), so it covers nothing. */
export async function closeStaffNav(page: Page) {
  const button = page.locator('button[aria-controls="staff-menu"]');
  if ((await button.isVisible()) && (await button.getAttribute('aria-expanded')) === 'true') {
    await page.keyboard.press('Escape');
    await expect(page.locator('#staff-menu')).toBeHidden();
  }
}

export async function useLanguage(page: Page, language: Language) {
  await page.addInitScript((lang) => {
    localStorage.setItem('language', lang);
  }, language);
}

/** The quiet "Step n of total" line every visitor screen shows. */
export async function expectStep(page: Page, language: Language, n: number, total: number) {
  await expect(
    page.getByText(
      CATALOG[language]['step.of'].replace('{n}', String(n)).replace('{total}', String(total)),
      { exact: true },
    ),
  ).toBeVisible();
}

/** A phone number the browser suites give when the test is not about contact details. */
export const E2E_PHONE = '435 851 0275';

/**
 * Fills the "How can we reach you?" group (decision 0044): the given email
 * and/or phone, or the test phone when neither is given.
 */
export async function fillContact(
  page: Page,
  language: Language = 'en',
  contact: { email?: string; phone?: string } = {},
) {
  const m = CATALOG[language];
  const phone = contact.phone ?? (contact.email === undefined ? E2E_PHONE : undefined);
  if (phone !== undefined) await page.getByLabel(m['details.phone']).fill(phone);
  if (contact.email !== undefined) await page.getByLabel(m['details.email']).fill(contact.email);
}

/**
 * Visitor screens on a tablet or kiosk (768px and wider): 18px text and every
 * button at least 56px high. On a phone, at least the 48px touch size.
 */
export async function targetsFitTheDevice(page: Page) {
  const wide = (page.viewportSize()?.width ?? 0) >= 768;
  const found = await page.evaluate(() => ({
    base: parseFloat(getComputedStyle(document.querySelector('main') ?? document.body).fontSize),
    small: [
      ...document.querySelectorAll(
        'button, select, input:not([type=checkbox], [type=radio], [type=file])',
      ),
    ]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({
        label: el.textContent.trim() || el.getAttribute('aria-label') || el.tagName,
        height: el.getBoundingClientRect().height,
      })),
  }));
  const min = wide ? 56 : 48;
  expect(found.small.filter((b) => b.height < min - 0.5)).toEqual([]);
  expect(found.base).toBe(wide ? 18 : 16);
}

/**
 * The agreement says "scroll to read all" exactly while there is more below,
 * and signing never waits for it. Leaves the wording scrolled to the end.
 */
export async function scrollHintIsHonest(page: Page, language: Language) {
  const m = CATALOG[language];
  const box = page.locator('div[lang][tabindex="0"]');
  const hint = page.getByText(m['agreement.scrollHint']);
  await expect(page.getByRole('button', { name: m['agreement.sign'] })).toBeEnabled();
  const overflows = await box.evaluate((el) => el.scrollHeight > el.clientHeight + 4);
  if (overflows) await expect(hint).toBeVisible();
  else await expect(hint).toHaveCount(0);
  await box.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(hint).toHaveCount(0);
  return overflows;
}

/** Every visible button on a visitor's screen is at least 44 by 44 points. */
export async function buttonsAreBigEnough(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button, [role=button], input[type=submit]')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ label: el.textContent.trim(), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
      .map(({ label, box }) => `${label} ${String(box.width)}x${String(box.height)}`),
  );
  expect(small).toEqual([]);
}

export async function screenIsSound(page: Page) {
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  await expectFieldEdges(page);
}

/** Answers one question the way the generated suites always do; returns the answer given. */
export async function answer(page: Page, q: PackQuestion, language: Language): Promise<string> {
  const label = localize(q.label, language);
  const m = CATALOG[language];
  switch (q.type) {
    case 'text':
      await page.getByLabel(label).fill('Line 3');
      return 'Line 3';
    case 'yes_no': {
      const value = q.allowedAnswer ?? 'no';
      await page
        .getByRole('group', { name: label })
        .getByRole('radio', { name: value === 'yes' ? m['questions.yes'] : m['questions.no'] })
        .check();
      return value;
    }
    case 'choice': {
      const first = q.options[0];
      if (!first) throw new Error(`${q.key} has no options`);
      await page
        .getByRole('group', { name: label })
        .getByRole('radio', { name: localize(first.label, language) })
        .check();
      return first.value;
    }
  }
}

/**
 * Draws a stroke the way the device delivers it: touch pointer events on a
 * phone, mouse pointer events otherwise. Playwright's simulated mouse produces
 * no pointer events at all in WebKit's iPhone mode, so it cannot stand in for
 * a finger there.
 */
export async function drawSignature(page: Page, pointerType: 'touch' | 'mouse') {
  const pad = page.locator('svg[role="img"]');
  const box = await pad.boundingBox();
  if (!box) throw new Error('signature pad is not visible');
  const points = [
    [0.15, 0.6],
    [0.3, 0.3],
    [0.45, 0.7],
    [0.6, 0.35],
    [0.8, 0.6],
  ] as const;
  const at = ([x, y]: readonly [number, number]) => ({
    pointerId: 7,
    pointerType,
    isPrimary: true,
    bubbles: true,
    cancelable: true,
    buttons: 1,
    clientX: box.x + box.width * x,
    clientY: box.y + box.height * y,
  });
  const [start, ...rest] = points;
  await pad.dispatchEvent('pointerdown', at(start));
  for (const p of rest) await pad.dispatchEvent('pointermove', at(p));
  await pad.dispatchEvent('pointerup', { ...at(points[points.length - 1] ?? start), buttons: 0 });
  // Fail here, at the drawing, if the pad did not record a stroke.
  await expect(pad.locator('path')).toHaveAttribute('d', /L/);
}

/** Answers each question as it appears: a conditional one only once its condition is met. */
export async function answerAll(
  page: Page,
  questions: readonly PackQuestion[],
  language: Language,
) {
  const answers: Record<string, string> = {};
  for (const q of questions) {
    if (shownQuestions(questions, answers).includes(q))
      answers[q.key] = await answer(page, q, language);
  }
}

/** A small real image: what a phone sends after the visitor photographs a certificate. */
export function certificatePhoto(): { name: string; mimeType: string; buffer: Buffer } {
  const png = new PNG({ width: 400, height: 300 });
  png.data.fill(230);
  return { name: 'certificate.png', mimeType: 'image/png', buffer: PNG.sync.write(png) };
}

/** A date this many days from today, as a date field takes it. */
export const dayFromToday = (days: number) =>
  new Intl.DateTimeFormat('en-CA').format(new Date(Date.now() + days * 86_400_000));

/**
 * Gives each document a visitor type asks for, if any: a photo and an
 * expiration date a year out, then on to the agreements.
 */
export async function giveDocuments(
  page: Page,
  kinds: readonly DocumentKind[],
  language: Language,
  { check = false }: { check?: boolean } = {},
) {
  const m = CATALOG[language];
  for (const kind of kinds) {
    await expect(page.getByRole('heading', { name: m[`document.${kind}.title`] })).toBeVisible();
    await page.getByLabel(m['document.file']).setInputFiles(certificatePhoto());
    await page.getByLabel(m['document.expiresOn']).fill(dayFromToday(365));
    if (check) await screenIsSound(page);
    await page.getByRole('button', { name: m['common.continue'] }).click();
  }
}

/**
 * From the QR link to the full form, whatever this phone holds from before:
 * past "You're signed in here" and, for a visitor it remembers, past "Welcome
 * back" (decision 0081) with its Edit. Waits for `next`, the first thing of
 * the full form (the type choice, or the details where there is one type).
 */
export async function toFullForm(page: Page, language: Language, next: Locator) {
  const m = CATALOG[language];
  const again = page.getByRole('button', { name: m['entry.someoneElse'] });
  const edit = page.getByRole('button', { name: m['welcome.change'] });
  await expect(again.or(edit).or(next).first()).toBeVisible();
  if (await again.isVisible()) {
    await again.click();
    await expect(edit.or(next).first()).toBeVisible();
  }
  if (await edit.isVisible()) await edit.click();
  await expect(next).toBeVisible();
}

/** A driver signs in at the site's QR code, start to pass, in English. */
export async function driverArrives(page: Page, qrPath: string, first: string) {
  const m = CATALOG.en;
  const driver = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
    (t) => t.key === 'driver',
  );
  if (!driver) throw new Error('starter pack has no driver');
  await page.goto(qrPath);
  const type = page.getByRole('button', { name: driver.name.en });
  await toFullForm(page, 'en', type);
  await type.click();
  await page.getByLabel(m['details.firstName']).fill(first);
  await page.getByLabel(m['details.lastName']).fill('Muster');
  await fillContact(page, 'en');
  await answerAll(page, driver.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < driver.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
}
