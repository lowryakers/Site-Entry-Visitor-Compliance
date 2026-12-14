// A returning visitor's visits (decision 0035), shared by the specs that test
// reuse: the owner's 12-month rule, a visitor's own phone, and one visit.
import type { Language } from '@app/shared/locale';
import type { Browser, Page } from '@playwright/test';
import { expect } from './test.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

export const m = CATALOG.en;
export const starter = PACKS.find((p) => p.id === 'starter');
export const driver = starter?.visitorTypes.find((t) => t.key === 'driver');
export const rules = starter?.agreements.find((a) => a.key === 'site_rules');

/** The owner sets the site rules to "every 12 months" in Setup. */
export async function everyTwelveMonths(owner: Page) {
  if (!rules) throw new Error('starter pack has no site rules');
  await owner.goto('/app/setup');
  await owner.getByRole('link', { name: rules.title.en }).first().click();
  await owner.getByRole('radio', { name: m['agreement.reuse.months'] }).check();
  await expect(owner.getByLabel(m['agreement.reuse.monthsField'])).toHaveValue('12');
  await screenIsSound(owner);
  await owner.getByRole('button', { name: m['agreement.save'], exact: true }).click();
  // "Saved" shows only once the site has answered. (The button is disabled the
  // moment it is pressed, while the request is still on its way.)
  await expect(owner.getByRole('status').filter({ hasText: m['setup.saved'] })).toBeVisible();
}

/**
 * A visitor's own phone: its own storage, kept between visits. Its own address
 * too, unless `address` puts it on a network shared with others (one Wi-Fi).
 */
export async function phone(
  browser: Browser,
  baseURL: string,
  language: Language,
  address?: string,
) {
  const context = await browser.newContext({
    baseURL,
    ...(address ? { extraHTTPHeaders: { 'x-forwarded-for': address } } : {}),
  });
  const page = await context.newPage();
  await useLanguage(page, language);
  return page;
}

/** A driver's visit up to Continue on the details: name, email and answers given. */
export async function driverDetails(
  page: Page,
  qrPath: string,
  language: Language,
  person: { first: string; email: string },
) {
  if (!driver) throw new Error('starter pack has no driver');
  const l = CATALOG[language];
  await page.goto(qrPath);
  const again = page.getByRole('button', { name: l['entry.someoneElse'] });
  const type = page.getByRole('button', { name: driver.name[language] });
  await expect(again.or(type).first()).toBeVisible();
  if (await again.isVisible()) await again.click();
  await type.click();
  const first = page.getByLabel(l['details.firstName']);
  if ((await first.inputValue()) !== person.first) {
    await first.fill(person.first);
    await page.getByLabel(l['details.lastName']).fill('Muster');
  }
  await fillContact(page, language, { email: person.email });
  await answerAll(page, driver.questions, language);
  await page.getByRole('button', { name: l['common.continue'] }).click();
}

/**
 * One visit as a driver. `sign` says whether the site rules are expected to be
 * asked for; when they are not, the pass says they were already signed.
 */
export async function driverVisit(
  page: Page,
  qrPath: string,
  language: Language,
  person: { first: string; email: string },
  sign: boolean,
) {
  if (!rules) throw new Error('starter pack has no site rules');
  const l = CATALOG[language];
  await driverDetails(page, qrPath, language, person);
  if (sign) {
    await expect(page.getByRole('heading', { name: rules.title[language] })).toBeVisible();
    await page.getByLabel(l['agreement.typedOnly']).check();
    await page.getByRole('button', { name: l['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
}

/** The "already signed" note on the pass, with the wording one tap away. */
export const alreadySigned = (page: Page, language: Language) =>
  page.getByText(CATALOG[language]['agreement.alreadySigned'].split('{title}')[0] ?? '');
