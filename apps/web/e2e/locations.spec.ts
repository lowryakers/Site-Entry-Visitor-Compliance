// Adding a location from Setup (decision 0095): the list, a name and time
// zone, a plain confirmation of what it does to the plan, then the new
// location with its own QR poster. Each test sets up its own site through the
// server and checks one step. The suite's server has billing off, so the real
// add runs with nothing charged; the plan's figures on the confirmation
// (monthly, yearly, trialing, set to end) are Stripe's answers, stubbed here
// and checked against the real Stripe preview in the API suite.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { Language, LocationAdded, LocationPreview } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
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

/** Desktop screenshots come from the Chromium devices; an emulated iPhone is not resized. */
async function shootDesktop(page: Page, browserName: string, name: string) {
  if (browserName === 'webkit') return;
  await page.setViewportSize(DESKTOP);
  await shoot(page, name);
  await page.setViewportSize(PHONE);
}

/** A new site, through the server, signed in as its owner, with its screens in `language`. */
async function newSite(page: Page, language: Language, label: string) {
  await signUpSiteByRequest(page, `${label}-${language}-${test.info().project.name}`);
  await useLanguage(page, language);
  await page.setViewportSize(PHONE);
}

/** A second location, added the way Setup sends it. */
async function addByRequest(page: Page, name: string): Promise<LocationAdded> {
  const origin = new URL(test.info().project.use.baseURL ?? '').origin;
  const res = await page.request.post('/api/locations', {
    headers: { origin },
    data: { key: crypto.randomUUID(), name, timezone: 'America/Chicago' },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as LocationAdded;
}

async function openLocations(page: Page, language: Language) {
  const m = CATALOG[language];
  await page.goto('/app/setup#locations');
  await expect(
    page.getByRole('heading', { name: m['locations.title'], exact: true }),
  ).toBeVisible();
  return page.locator('#locations');
}

/** Step 1, filled in: "Dock B", in the time zone already chosen. */
async function toConfirmation(page: Page, language: Language) {
  const m = CATALOG[language];
  const card = page.locator('#locations');
  await card.getByRole('button', { name: m['locations.add'] }).click();
  await card.getByLabel(m['locations.name']).fill('Dock B');
  await card.getByRole('button', { name: m['locations.continue'] }).click();
}

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  test(`${language}: the Locations list shows the site's location and its QR poster`, async ({
    page,
  }) => {
    await newSite(page, language, 'loc-list');
    const card = await openLocations(page, language);
    await expect(card.getByRole('listitem')).toHaveCount(1);
    await expect(card.getByText('Plant 1', { exact: true })).toBeVisible();
    await expect(
      card.getByRole('link', { name: fill(m['locations.posterOf'], { name: 'Plant 1' }) }),
    ).toBeVisible();
    await expect(card.getByRole('button', { name: m['locations.add'] })).toBeVisible();
    await screenIsSound(page);
    await shoot(page, `locations-list-${language}`);
  });

  test(`${language}: step 1 asks for a name and time zone, and Cancel adds nothing`, async ({
    page,
  }) => {
    await newSite(page, language, 'loc-details');
    const card = await openLocations(page, language);
    await card.getByRole('button', { name: m['locations.add'] }).click();
    // The first location's zone, already chosen.
    const zone = card.getByLabel(m['signup.timezone']);
    await expect(zone).not.toHaveValue('');
    await expect(card.getByLabel(m['locations.name'])).toBeVisible();
    await expect(card.getByText(m['locations.sameSetup'])).toBeVisible();
    await screenIsSound(page);
    await card.getByRole('button', { name: m['locations.cancel'] }).click();
    await expect(card.getByRole('button', { name: m['locations.add'] })).toBeVisible();
    await expect(card.getByRole('listitem')).toHaveCount(1);
  });

  test(`${language}: confirmed, a double tap adds one location, shown with its poster link`, async ({
    page,
    browserName,
  }) => {
    await newSite(page, language, 'loc-add');
    const card = await openLocations(page, language);
    await toConfirmation(page, language);
    // Billing is off on this server: nothing is charged now.
    await expect(
      card.getByText(
        fill(m['locations.confirmNone'], {
          name: 'Dock B',
          count: fill(m['locations.countMany'], { n: '2' }),
        }),
      ),
    ).toBeVisible();
    await expect(card.getByRole('listitem')).toHaveCount(1);
    await screenIsSound(page);
    await shoot(page, `locations-confirm-unbilled-${language}`);

    await card.getByRole('button', { name: m['locations.confirmAdd'] }).dblclick();
    await expect(card.getByText(fill(m['locations.done'], { name: 'Dock B' }))).toBeVisible();
    await expect(card.getByRole('listitem')).toHaveCount(2);
    await expect(card.getByRole('listitem').nth(1)).toContainText('Dock B');
    await expect(
      card.getByRole('link', { name: fill(m['locations.printPoster'], { name: 'Dock B' }) }),
    ).toBeVisible();
    await screenIsSound(page);
    await shoot(page, `locations-added-${language}`);
    await shootDesktop(page, browserName, `locations-added-desktop-${language}`);
    // Stored once: a reload shows the same two.
    await page.reload();
    await expect(page.locator('#locations').getByRole('listitem')).toHaveCount(2);
  });

  test(`${language}: the new location's poster and the QR page, the site's own first`, async ({
    page,
  }) => {
    await newSite(page, language, 'loc-poster');
    const added = await addByRequest(page, 'Dock B');
    await page.goto(`/app/qr/${added.location.posterEntryPointId ?? ''}/poster`);
    await expect(page.getByText('Dock B').first()).toBeVisible();
    await screenIsSound(page);
    await page.goto('/app/qr');
    await expect(page.getByRole('heading', { level: 2 }).first()).toContainText('Plant 1');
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
  discount: null,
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
  {
    name: 'ending',
    preview: preview({ endsOn: new Date(Date.now() + 12 * 86_400_000).toISOString() }),
    key: 'locations.confirmEnds',
    values: {},
  },
];

for (const language of ['en', 'es'] as const)
  for (const c of CASES) {
    test(`${language}: the confirmation says what the plan becomes, in Stripe’s figures: ${c.name}`, async ({
      page,
      browserName,
    }) => {
      const m = CATALOG[language];
      await newSite(page, language, `loc-${c.name}`);
      await page.route('**/api/locations/preview', (route) => route.fulfill({ json: c.preview }));
      const card = await openLocations(page, language);
      await toConfirmation(page, language);
      const [before, after] = fill(m[c.key as keyof typeof m], {
        name: 'Dock B',
        from: fill(m['locations.countOne'], { n: '1' }),
        to: fill(m['locations.countMany'], { n: '2' }),
        ...c.values,
      }).split('{date}');
      await expect(card.getByText(before ?? '', { exact: false })).toBeVisible();
      if (after?.trim()) await expect(card.getByText(after.trim(), { exact: false })).toBeVisible();
      await expect(card.getByRole('button', { name: m['locations.confirmAdd'] })).toBeVisible();
      await expect(card.getByRole('button', { name: m['locations.cancel'] })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, `locations-confirm-${c.name}-${language}`);
      if (c.name === 'monthly')
        await shootDesktop(page, browserName, `locations-confirm-monthly-desktop-${language}`);
      // Nothing is added until "Add location".
      await card.getByRole('button', { name: m['locations.cancel'] }).click();
      await expect(card.getByRole('listitem')).toHaveCount(1);
    });
  }

// A promotion code or coupon on the plan (decision 0104): the confirmation says
// so in Billing's own words, under the total, which is before it. Without one,
// no such line.
const DISCOUNT_LINE: Record<Language, RegExp> = {
  en: /^Pilot code: 100% off until \w+ \d+, \d{4}$/,
  es: /^Pilot code: 100% de descuento hasta el /,
};
for (const language of ['en', 'es'] as const)
  test(`${language}: the confirmation shows the plan's discount, and none without one`, async ({
    page,
  }) => {
    const m = CATALOG[language];
    await newSite(page, language, 'loc-discount');
    let answer = preview({
      prorationCents: 0,
      discount: {
        name: 'Pilot code',
        percentOff: 100,
        amountOffCents: null,
        duration: 'repeating',
        endsAt: new Date(Date.now() + 180 * 86_400_000).toISOString(),
      },
    });
    await page.route('**/api/locations/preview', (route) => route.fulfill({ json: answer }));
    const card = await openLocations(page, language);
    await toConfirmation(page, language);
    await expect(card.getByText(DISCOUNT_LINE[language])).toBeVisible();
    await screenIsSound(page);
    await shoot(page, `locations-confirm-discount-${language}`);
    if (process.env.SCREENSHOTS && test.info().project.name === 'phone-android') {
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`locations-confirm-discount-390-${language}: scrollWidth ${String(width)}`);
      // The Locations card at 390 px, where the confirmation is.
      await card.screenshot({
        path: `../../docs/screenshots/pilot-promo-codes/locations-confirm-discount-390-${language}.png`,
      });
    }
    await card.getByRole('button', { name: m['locations.cancel'] }).click();
    answer = preview({});
    await toConfirmation(page, language);
    await expect(card.getByRole('button', { name: m['locations.confirmAdd'] })).toBeVisible();
    await expect(card.getByText(DISCOUNT_LINE[language])).toHaveCount(0);
    await expect(card.getByText(language === 'en' ? / off / : /de descuento/)).toHaveCount(0);
  });
