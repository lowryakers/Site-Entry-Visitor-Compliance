// A returning visitor on their own phone is not asked to re-sign an agreement
// they already signed, when the site allows it (decision 0035). A kiosk always
// asks, "Not you?" and another email ask again, and new wording asks everyone.
import type { Language } from '@app/shared/locale';
import type { Browser, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;
const starter = PACKS.find((p) => p.id === 'starter');
const driver = starter?.visitorTypes.find((t) => t.key === 'driver');
const rules = starter?.agreements.find((a) => a.key === 'site_rules');

/** The owner sets the site rules to "every 12 months" in Setup. */
async function everyTwelveMonths(owner: Page) {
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

/** A visitor's own phone: its own storage, kept between visits. */
async function phone(browser: Browser, baseURL: string, language: Language) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await useLanguage(page, language);
  return page;
}

/**
 * One visit as a driver. `sign` says whether the site rules are expected to be
 * asked for; when they are not, the pass says they were already signed.
 */
async function driverVisit(
  page: Page,
  qrPath: string,
  language: Language,
  person: { first: string; email: string },
  sign: boolean,
) {
  if (!driver || !rules) throw new Error('starter pack has no driver');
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
  if (sign) {
    await expect(page.getByRole('heading', { name: rules.title[language] })).toBeVisible();
    await page.getByLabel(l['agreement.typedOnly']).check();
    await page.getByRole('button', { name: l['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
}

/** The "already signed" note on the pass, with the wording one tap away. */
const alreadySigned = (page: Page, language: Language) =>
  page.getByText(CATALOG[language]['agreement.alreadySigned'].split('{title}')[0] ?? '');

test.describe('on a visitor’s own phone', () => {
  test('the site rules are signed once, then covered, until "Not you?", another email or new wording', async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'a phone, not the tablet');
    test.setTimeout(90_000);
    if (!rules) throw new Error('starter pack has no site rules');
    const baseURL = info.project.use.baseURL ?? '';
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `reuse-${info.project.name}`);
    await everyTwelveMonths(page);

    const visitor = await phone(browser, baseURL, 'en');
    const ana = { first: 'Ana', email: `ana-${String(Date.now())}@example.com` };
    await driverVisit(visitor, site.qrPath, 'en', ana, true);
    await expect(alreadySigned(visitor, 'en')).toHaveCount(0);

    // Next visit on the same phone: no agreement screen; the pass says why.
    await driverVisit(visitor, site.qrPath, 'en', ana, false);
    await expect(alreadySigned(visitor, 'en')).toBeVisible();
    await visitor.getByText(m['agreement.view'], { exact: true }).click();
    await expect(visitor.getByText(rules.body.en.slice(0, 40))).toBeVisible();
    await screenIsSound(visitor);

    // Another email on this phone is asked to sign.
    await driverVisit(
      visitor,
      site.qrPath,
      'en',
      { first: 'Bea', email: `bea-${String(Date.now())}@example.com` },
      true,
    );

    // "Not you?" forgets this phone's token: Ana is asked again.
    await visitor.goto(site.qrPath);
    await visitor.getByRole('button', { name: m['entry.someoneElse'] }).click();
    await visitor.getByRole('button', { name: driver?.name.en ?? '' }).click();
    await visitor
      // The phone remembers the last person who signed in on it: Bea.
      .getByRole('button', { name: m['details.notYou'].replace('{name}', 'Bea Muster') })
      .click();
    await driverVisit(visitor, site.qrPath, 'en', ana, true);

    // New wording asks everyone, even within the window.
    await driverVisit(visitor, site.qrPath, 'en', ana, false);
    await page.goto('/app/setup');
    await page.getByRole('link', { name: rules.title.en }).first().click();
    const wording = page
      .getByRole('group', { name: m['agreement.wording'], exact: true })
      .getByRole('textbox')
      .first();
    await wording.fill(`${await wording.inputValue()}\n\nKeep the loading dock clear.`);
    await page.getByRole('button', { name: /^Publish/ }).click();
    // Revision 2 shows only once the site has answered. Until then the visitor
    // could load revision 1, be told it is not covered, sign it, and be asked
    // again for the new wording ("An agreement was just updated").
    await expect(
      page.getByText(m['setup.revisionCount'].split('{count}')[0]?.replace('{n}', '2') ?? ''),
    ).toBeVisible();
    await driverVisit(visitor, site.qrPath, 'en', ana, true);
  });

  test('in Spanish: covered on the second visit, said in Spanish', async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'a phone, not the tablet');
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `reuse-es-${info.project.name}`);
    await everyTwelveMonths(page);
    const visitor = await phone(browser, info.project.use.baseURL ?? '', 'es');
    const rosa = { first: 'Rosa', email: `rosa-${String(Date.now())}@example.com` };
    await driverVisit(visitor, site.qrPath, 'es', rosa, true);
    await driverVisit(visitor, site.qrPath, 'es', rosa, false);
    await expect(alreadySigned(visitor, 'es')).toBeVisible();
    await screenIsSound(visitor);
  });
});

test('a kiosk tablet always asks, whatever the rule', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `reuse-kiosk-${info.project.name}`);
  await everyTwelveMonths(page);
  await page.goto('/app/qr');
  await page.getByRole('button', { name: m['tablet.create'] }).click();
  const link = page.getByLabel(m['tablet.link']);
  await expect(link).toHaveValue(/\/e\/[A-Za-z0-9_-]+$/);
  const kiosk = new URL(await link.inputValue()).pathname;
  const same = { first: 'Kai', email: `kai-${String(Date.now())}@example.com` };
  for (let visit = 0; visit < 2; visit++) {
    await driverVisitAtKiosk(page, kiosk, same);
  }
});

/** A kiosk visit: the rules are always asked for, then the tablet confirms. */
async function driverVisitAtKiosk(
  page: Page,
  kiosk: string,
  person: { first: string; email: string },
) {
  if (!driver || !rules) throw new Error('starter pack has no driver');
  await page.goto(kiosk);
  await page.getByRole('button', { name: driver.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill(person.first);
  await page.getByLabel(m['details.lastName']).fill('Muster');
  await fillContact(page, 'en', { email: person.email });
  await answerAll(page, driver.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: rules.title.en })).toBeVisible();
  await screenIsSound(page);
  await page.getByLabel(m['agreement.typedOnly']).check();
  await page.getByRole('button', { name: m['agreement.sign'] }).click();
  await expect(
    page.getByRole('heading', { name: m['kiosk.done.title'].replace('{name}', person.first) }),
  ).toBeVisible();
}

// One agreement covered, one still to sign: the note sits above the one left,
// and its wording, opened, is a focusable scrolling region (axe checks it).
for (const language of ['en', 'es'] as const) {
  test(`${language}: the note above the agreement still to sign, with its wording open`, async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'a phone, not the tablet');
    const guest = starter?.visitorTypes.find((t) => t.key === 'guest');
    const confidentiality = starter?.agreements.find((a) => a.key === 'confidentiality');
    if (!guest || !rules || !confidentiality) throw new Error('starter pack changed');
    const l = CATALOG[language];
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `reuse-note-${language}-${info.project.name}`);
    await everyTwelveMonths(page);
    const visitor = await phone(browser, info.project.use.baseURL ?? '', language);
    // A short screen, so the opened wording is taller than its box and scrolls.
    await visitor.setViewportSize({ width: 360, height: 360 });
    const address = `gus-${language}-${String(Date.now())}@example.com`;

    async function guestUpToAgreements() {
      if (!guest) return;
      await visitor.goto(site.qrPath);
      const again = visitor.getByRole('button', { name: l['entry.someoneElse'] });
      const type = visitor.getByRole('button', { name: guest.name[language] });
      await expect(again.or(type).first()).toBeVisible();
      if (await again.isVisible()) await again.click();
      await type.click();
      const first = visitor.getByLabel(l['details.firstName']);
      if (!(await first.inputValue())) {
        await first.fill('Gus');
        await visitor.getByLabel(l['details.lastName']).fill('Muster');
      }
      await fillContact(visitor, language, { email: address });
      await answerAll(visitor, guest.questions, language);
      await visitor.getByRole('button', { name: l['common.continue'] }).click();
    }
    const signHere = async () => {
      await visitor.getByLabel(l['agreement.typedOnly']).check();
      await visitor.getByRole('button', { name: l['agreement.sign'] }).click();
    };

    // First visit: both agreements.
    await guestUpToAgreements();
    for (let i = 0; i < guest.agreements.length; i++) await signHere();
    await expect(visitor.getByRole('heading', { name: l['pass.title'] })).toBeVisible();

    // Second visit: the site rules are covered, confidentiality is asked, with the note.
    await guestUpToAgreements();
    await expect(
      visitor.getByRole('heading', { name: confidentiality.title[language] }),
    ).toBeVisible();
    await expect(alreadySigned(visitor, language)).toBeVisible();
    await visitor.getByText(l['agreement.view'], { exact: true }).click();
    await expect(visitor.getByText(rules.body[language].slice(0, 30))).toBeVisible();
    // It scrolls, so it must be reachable from the keyboard.
    const region = visitor.locator('details[open] div[lang]');
    expect(await region.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await screenIsSound(visitor);
    await signHere();
    await expect(visitor.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    // The pass says it too, and its wording, opened, passes the same check.
    await expect(alreadySigned(visitor, language)).toBeVisible();
    await visitor.getByText(l['agreement.view'], { exact: true }).click();
    await screenIsSound(visitor);
  });
}
