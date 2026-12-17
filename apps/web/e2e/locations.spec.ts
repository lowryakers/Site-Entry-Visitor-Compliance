// Adding a location from Setup (decision 0093): the list, a name and time
// zone, a plain confirmation of what it does to the plan, then the new
// location with its own QR poster. The suite's server has billing off, so the
// real add runs with nothing charged; the plan's figures on the confirmation
// (monthly, yearly, trialing, set to end) are Stripe's answers, stubbed here
// and checked against the real Stripe preview in the API suite.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Language, LocationPreview } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

// Saved for review; CI uploads them per device (e2e-screenshots-<project>).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);

async function shoot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const card = page.locator('#locations');
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({
    path: new URL(`${test.info().project.name}-${name}.png`, SHOTS).pathname,
  });
}

async function openLocations(page: Page, language: Language) {
  const m = CATALOG[language];
  await page.goto('/app/setup#locations');
  await expect(
    page.getByRole('heading', { name: m['locations.title'], exact: true }),
  ).toBeVisible();
}

for (const language of ['en', 'es'] as const) {
  test(`an owner adds a location and prints its QR poster (${language})`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    // Sign-up in English; the site's screens then in the language under test.
    await useLanguage(page, 'en');
    await signUpSite(page, `locations-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await page.setViewportSize(PHONE);
    await openLocations(page, language);
    const card = page.locator('#locations');
    await expect(card.getByText('Plant 1', { exact: true })).toBeVisible();
    await expect(
      card.getByRole('link', { name: fill(m['locations.posterOf'], { name: 'Plant 1' }) }),
    ).toBeVisible();
    await screenIsSound(page);
    await shoot(page, `locations-list-${language}`);

    // Step 1: name and time zone, the first location's zone already chosen.
    await card.getByRole('button', { name: m['locations.add'] }).click();
    await card.getByLabel(m['locations.name']).fill('Dock B');
    const zone = card.getByLabel(m['signup.timezone']);
    const firstZone = await zone.inputValue();
    expect(firstZone).not.toBe('');
    await expect(card.getByText(m['locations.sameSetup'])).toBeVisible();
    await screenIsSound(page);

    // "Cancel" adds nothing.
    await card.getByRole('button', { name: m['locations.cancel'] }).click();
    await expect(card.getByRole('listitem')).toHaveCount(1);

    await card.getByRole('button', { name: m['locations.add'] }).click();
    await card.getByLabel(m['locations.name']).fill('Dock B');
    await card.getByRole('button', { name: m['locations.continue'] }).click();

    // Step 2: what it does to the plan, before anything is added. Billing is off here.
    const confirmation = fill(m['locations.confirmNone'], {
      name: 'Dock B',
      count: fill(m['locations.countMany'], { n: '2' }),
    });
    await expect(card.getByText(confirmation)).toBeVisible();
    await expect(card.getByRole('listitem')).toHaveCount(1);
    await screenIsSound(page);
    await shoot(page, `locations-confirm-unbilled-${language}`);

    // A double tap adds one location.
    const add = card.getByRole('button', { name: m['locations.confirmAdd'] });
    await add.dblclick();
    await expect(card.getByText(fill(m['locations.done'], { name: 'Dock B' }))).toBeVisible();
    await expect(card.getByRole('listitem')).toHaveCount(2);
    await expect(card.getByRole('listitem').nth(1)).toContainText('Dock B');
    await expect(card.getByRole('listitem').nth(1)).toContainText(firstZone.replaceAll('_', ' '));
    await screenIsSound(page);
    await shoot(page, `locations-added-${language}`);
    await page.setViewportSize(DESKTOP);
    await shoot(page, `locations-added-desktop-${language}`);
    await page.setViewportSize(PHONE);

    // Its own poster, with its own QR code.
    await card
      .getByRole('link', { name: fill(m['locations.printPoster'], { name: 'Dock B' }) })
      .click();
    await expect(page.getByText('Dock B').first()).toBeVisible();
    await screenIsSound(page);

    // The QR page lists both, the site's own first.
    await page.goto('/app/qr');
    const headings = page.getByRole('heading', { level: 2 });
    await expect(headings.first()).toContainText('Plant 1');
    await expect(page.getByRole('heading', { level: 2, name: /Dock B/ })).toBeVisible();
  });
}

const preview = (overrides: Partial<LocationPreview>): LocationPreview => ({
  currentCount: 1,
  newCount: 2,
  billing: 'billed',
  plan: 'monthly',
  unitAmountCents: 4_900,
  newTotalCents: 9_800,
  prorationCents: 2_417,
  trialEnd: null,
  endsOn: null,
  ...overrides,
});

const CASES: {
  name: string;
  preview: LocationPreview;
  key: string;
  values: Record<string, string>;
}[] = [
  {
    name: 'monthly',
    preview: preview({}),
    key: 'locations.confirmMonth',
    values: { total: '$98.00', prorated: '$24.17' },
  },
  {
    name: 'yearly',
    preview: preview({
      plan: 'yearly',
      unitAmountCents: 49_000,
      newTotalCents: 98_000,
      prorationCents: 31_233,
    }),
    key: 'locations.confirmYear',
    values: { total: '$980.00', prorated: '$312.33' },
  },
  {
    name: 'trial',
    preview: preview({
      prorationCents: 0,
      trialEnd: new Date(Date.now() + 9 * 86_400_000).toISOString(),
    }),
    key: 'locations.confirmTrialMonth',
    values: { total: '$98.00' },
  },
];

for (const language of ['en', 'es'] as const) {
  test(`the confirmation says what the plan becomes, in Stripe’s figures (${language})`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    // Sign-up in English; the site's screens then in the language under test.
    await useLanguage(page, 'en');
    await signUpSite(page, `locations-plan-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await page.setViewportSize(PHONE);
    for (const c of CASES) {
      await page.unroute('**/api/locations/preview');
      await page.route('**/api/locations/preview', (route) => route.fulfill({ json: c.preview }));
      await openLocations(page, language);
      const card = page.locator('#locations');
      await card.getByRole('button', { name: m['locations.add'] }).click();
      await card.getByLabel(m['locations.name']).fill('Dock B');
      await card.getByRole('button', { name: m['locations.continue'] }).click();
      const [before, after] = fill(m[c.key as keyof typeof m], {
        name: 'Dock B',
        from: fill(m['locations.countOne'], { n: '1' }),
        to: fill(m['locations.countMany'], { n: '2' }),
        ...c.values,
      }).split('{date}');
      await expect(card.getByText(before ?? '', { exact: false })).toBeVisible();
      if (after) await expect(card.getByText(after.trim(), { exact: false })).toBeVisible();
      await expect(card.getByRole('button', { name: m['locations.confirmAdd'] })).toBeVisible();
      await expect(card.getByRole('button', { name: m['locations.cancel'] })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, `locations-confirm-${c.name}-${language}`);
      if (c.name === 'monthly') {
        await page.setViewportSize(DESKTOP);
        await shoot(page, `locations-confirm-monthly-desktop-${language}`);
        await page.setViewportSize(PHONE);
      }
      // Nothing is added until "Add location".
      await card.getByRole('button', { name: m['locations.cancel'] }).click();
      await expect(card.getByRole('listitem')).toHaveCount(1);
    }

    // A plan set to end says so, and when.
    const endsOn = new Date(Date.now() + 12 * 86_400_000).toISOString();
    await page.unroute('**/api/locations/preview');
    await page.route('**/api/locations/preview', (route) =>
      route.fulfill({ json: preview({ endsOn }) }),
    );
    await openLocations(page, language);
    const card = page.locator('#locations');
    await card.getByRole('button', { name: m['locations.add'] }).click();
    await card.getByLabel(m['locations.name']).fill('Dock B');
    await card.getByRole('button', { name: m['locations.continue'] }).click();
    const [ends] = m['locations.confirmEnds'].split('{date}');
    await expect(card.getByText(ends ?? '', { exact: false })).toBeVisible();
    await screenIsSound(page);
  });
}
