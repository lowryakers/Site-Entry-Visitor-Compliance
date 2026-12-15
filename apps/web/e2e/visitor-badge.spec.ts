// The pass as a badge, and "Welcome back" (decision 0081), on a visitor's own
// phone in English and Spanish: the color of the day with its name (so color
// is never the only cue, WCAG 1.4.1), and a return that asks the site's
// questions again, fresh.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { VisitPass } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import {
  answerAll,
  fillContact,
  screenIsSound,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { phone } from './reuse.ts';
import { DAY_COLORS, dayColor } from '../src/entry/day-badge.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname, fullPage: true });
};

const starter = PACKS.find((p) => p.id === 'starter');
const driver = starter?.visitorTypes.find((t) => t.key === 'driver');
const rules = starter?.agreements.find((a) => a.key === 'site_rules');

test.skip(({ isMobile }) => !isMobile, 'a visitor’s own phone, not the tablet');

for (const language of ['en', 'es'] as const) {
  test(`${language}: welcome back asks the questions fresh, and the pass shows the color of the day`, async ({
    page: owner,
    browser,
  }, info) => {
    if (!driver || !rules) throw new Error('starter pack changed');
    const l = CATALOG[language];
    await useLanguage(owner, 'en');
    const site = await signUpSite(owner, `badge-${language}-${info.project.name}`);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);

    // The first visit, in full.
    await page.goto(site.qrPath);
    await page.getByRole('button', { name: driver.name[language] }).click();
    await page.getByLabel(l['details.firstName']).fill('Ana');
    await page.getByLabel(l['details.lastName']).fill('Ruiz');
    await fillContact(page, language);
    await answerAll(page, driver.questions, language);
    await page.getByLabel(l['details.company']).fill('Ruiz Haulage');
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await page.getByLabel(l['agreement.typedOnly']).check();
    await page.getByRole('button', { name: l['agreement.sign'] }).click();

    // The pass: today's color, named on it, large.
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    const today = dayColor(new Date());
    const day = page.getByTestId('pass-day');
    await expect(day).toHaveText(`${l['pass.dayColor']}: ${l[`pass.color.${today.key}`]}`);
    await expect(page.locator('[data-day-color]')).toHaveAttribute('data-day-color', today.key);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `badge-pass-${language}-${info.project.name}`);

    // They sign out and come back: "Welcome back", nothing answered for them.
    await page.getByRole('button', { name: l['pass.signOut'] }).click();
    await page.getByRole('button', { name: l['pass.confirmSignOut'] }).click();
    await expect(page.getByRole('heading', { name: l['pass.signedOut'] })).toBeVisible();
    // Signed out, the pass is gray and names no color.
    await expect(day).toHaveCount(0);
    await page.goto(site.qrPath);
    await expect(
      page.getByRole('heading', { name: l['welcome.title'].replace('{name}', 'Ana') }),
    ).toBeVisible();
    await expect(page.getByText(l['welcome.same'])).toBeVisible();
    await expect(page.getByText('Ruiz Haulage')).toBeVisible();
    // The site rules are signed every visit (the pack's default): said up front.
    await expect(
      page.getByText(l['welcome.sign'].replace('{title}', rules.title[language])),
    ).toBeVisible();
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `welcome-back-${language}-${info.project.name}`);

    // Sign in without answering: the first question is asked for, never assumed.
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await expect(page.getByText(l['questions.answerThis']).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: rules.title[language] })).toHaveCount(0);
    await answerAll(page, driver.questions, language);
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await expect(page.getByRole('heading', { name: rules.title[language] })).toBeVisible();
    // Back from the agreement leads to "Welcome back", answers kept for this visit.
    await page.getByRole('button', { name: l['common.back'] }).click();
    await expect(
      page.getByRole('heading', { name: l['welcome.title'].replace('{name}', 'Ana') }),
    ).toBeVisible();
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await page.getByLabel(l['agreement.typedOnly']).check();
    await page.getByRole('button', { name: l['agreement.sign'] }).click();
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    await expect(page.getByTestId('pass-card').getByText('Ruiz Haulage')).toBeVisible();

    // "Not Ana?" forgets everything: the next sign-in starts empty, no welcome.
    await page.getByRole('button', { name: l['pass.signOut'] }).click();
    await page.getByRole('button', { name: l['pass.confirmSignOut'] }).click();
    // The phone forgets its pass once the site answers. Leaving before then
    // keeps it, and the QR code rightly says "You're signed in here".
    await expect(page.getByRole('heading', { name: l['pass.signedOut'] })).toBeVisible();
    await page.goto(site.qrPath);
    await page
      .getByRole('button', { name: l['details.notYou'].replace('{name}', 'Ana Ruiz') })
      .click();
    await expect(page.getByRole('button', { name: driver.name[language] })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: driver.name[language] })).toBeVisible();
    await page.getByRole('button', { name: driver.name[language] }).click();
    await expect(page.getByLabel(l['details.firstName'])).toHaveValue('');
  });
}

/** A pass as the site sends it, signed in at `signedInAt`, still open. */
const passAt = (signedInAt: string): VisitPass => ({
  visitorName: 'Ana Ruiz',
  company: 'Ruiz Haulage',
  visitorTypeName: { en: 'Visitor', es: 'Visitante' },
  organizationName: 'Badge Test Site',
  locationName: 'Main',
  hostName: 'Sam Lee',
  signedInAt,
  signedOutAt: null,
  entrisaLink: false,
});

test.describe('on a fake clock', () => {
  // A zone with no daylight saving change in the days below: each day is 24 hours.
  test.use({ timezoneId: 'America/Chicago' });

  test('the word and color change with the date, stay the same all day, and keep their own day', async ({
    page,
  }) => {
    const l = CATALOG.en;
    await useLanguage(page, 'en');
    let pass = passAt('2026-12-14T00:05:00-06:00');
    await page.route('**/api/entry/*/passes/*', (route) => route.fulfill({ json: pass }));
    /** The pass's word and color, at `now` on the phone, for a visit signed in at `signedInAt`. */
    const seen = async (now: string, signedInAt: string) => {
      pass = passAt(signedInAt);
      await page.clock.setFixedTime(new Date(now));
      await page.goto('/e/badge_entry/pass/badge_pass');
      const day = page.getByTestId('pass-day');
      await expect(day).toBeVisible();
      const key = await page.locator('[data-day-color]').getAttribute('data-day-color');
      return { word: (await day.textContent()) ?? '', key };
    };

    const words: string[] = [];
    const keys: (string | null)[] = [];
    for (let d = 14; d <= 27; d++) {
      const date = `2026-12-${String(d)}`;
      const morning = await seen(`${date}T00:05:00-06:00`, `${date}T00:05:00-06:00`);
      const night = await seen(`${date}T23:55:00-06:00`, `${date}T00:05:00-06:00`);
      // The same all day, from just after midnight to just before the next.
      expect(night).toEqual(morning);
      expect(DAY_COLORS.map((c) => `${l['pass.dayColor']}: ${l[`pass.color.${c.key}`]}`)).toContain(
        morning.word,
      );
      words.push(morning.word);
      keys.push(morning.key);
    }
    // A new word and color each day; all seven seen in two weeks.
    for (let i = 1; i < words.length; i++) {
      expect(words[i]).not.toBe(words[i - 1]);
      expect(keys[i]).not.toBe(keys[i - 1]);
    }
    expect(new Set(words).size).toBe(DAY_COLORS.length);

    // A pass left open overnight keeps its own day's word, not today's.
    const left = await seen('2026-12-15T08:00:00-06:00', '2026-12-14T16:00:00-06:00');
    expect(left.word).toBe(words[0]);
    expect(left.word).not.toBe(words[1]);
  });
});
