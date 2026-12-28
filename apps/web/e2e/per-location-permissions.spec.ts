// Per-location permissions (decision 0106), in English and Spanish:
// - Team at a site with one location looks as it always has: no location choice.
// - At a site with two, inviting or editing an admin or staff member offers
//   "All locations" (chosen) or specific locations, and the list shows a
//   scoped person's locations on a short line.
// - A staff member given one location sees only that location's visitors on
//   site, and is told which locations are theirs.
// Each screen passes axe and never scrolls sideways (screenIsSound).
import type { Browser, Page } from '@playwright/test';
import type { Language, LocationAdded } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest, type Site } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);
const originOf = () => ({ origin: new URL(test.info().project.use.baseURL ?? '').origin });

async function newSite(page: Page, language: Language, label: string) {
  const site = await signUpSiteByRequest(page, `${label}-${language}-${test.info().project.name}`);
  await useLanguage(page, language);
  return site;
}

/** "Dock B", added the way Setup sends it; returns its QR path and the locations. */
async function addDock(page: Page) {
  const res = await page.request.post('/api/locations', {
    headers: originOf(),
    data: { key: crypto.randomUUID(), name: 'Dock B', timezone: 'America/Chicago' },
  });
  expect(res.status(), await res.text()).toBe(200);
  const added = (await res.json()) as LocationAdded;
  const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
    locationName: string;
    url: string | null;
  }[];
  const url = points.find((p) => p.locationName === 'Dock B')?.url ?? '';
  return { dockQrPath: new URL(url).pathname, locations: added.locations };
}

async function openTeam(page: Page, language: Language) {
  await page.goto('/app/setup#team');
  const team = page.locator('#team');
  await expect(
    team.getByRole('heading', { name: CATALOG[language]['team.title'], exact: true }),
  ).toBeVisible();
  return team;
}

/** A visitor arrives at a QR code on their own phone. */
async function arrives(browser: Browser, qrPath: string, first: string) {
  const phone = await browser.newPage();
  await driverArrives(phone, qrPath, first);
  await phone.close();
}

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  test(`${language}: Team at a site with one location has no location choice`, async ({ page }) => {
    await newSite(page, language, 'perloc-one');
    await page.setViewportSize(PHONE);
    const team = await openTeam(page, language);
    await expect(team.getByRole('button', { name: m['team.invite'] })).toBeVisible();
    await expect(team.getByText(m['team.allLocations'])).toHaveCount(0);
    await expect(team.getByText(m['team.locations'], { exact: true })).toHaveCount(0);
    await screenIsSound(page);
  });

  test(`${language}: at two locations, invite and edit offer All locations or specific ones`, async ({
    page,
  }) => {
    await newSite(page, language, 'perloc-two');
    await addDock(page);
    await page.setViewportSize(PHONE);
    const team = await openTeam(page, language);
    const choice = team.getByRole('group', { name: m['team.locations'], exact: true });
    await expect(choice.getByRole('radio', { name: m['team.allLocations'] })).toBeChecked();
    // An owner always has every location: no choice for one.
    await team.getByLabel(m['team.newRole']).selectOption('owner');
    await expect(choice).toHaveCount(0);
    await team.getByLabel(m['team.newRole']).selectOption('staff');

    await choice.getByRole('radio', { name: m['team.someLocations'] }).check();
    const dock = team.getByRole('checkbox', { name: 'Dock B' });
    await expect(team.getByRole('checkbox', { name: 'Plant 1' })).toBeVisible();
    // None ticked: said plainly, and nothing can be sent.
    await expect(team.getByText(m['team.pickLocation'])).toBeVisible();
    await team.getByLabel(m['team.name']).fill('Dee Dock');
    await team
      .getByLabel(m['team.email'])
      .fill(`dee-${crypto.randomUUID().slice(0, 8)}@example.com`);
    await expect(team.getByRole('button', { name: m['team.invite'] })).toBeDisabled();
    await dock.check();
    await screenIsSound(page);
    await team.getByRole('button', { name: m['team.invite'] }).click();

    const line = fill(m['team.atLocations'], { names: 'Dock B' });
    await expect(team.getByText(line)).toBeVisible();
    // Editing: the member's locations, changed on their own.
    await team.getByText(fill(m['team.changeLocations'], { name: 'Dee Dock' })).click();
    const edit = team.getByRole('group', {
      name: fill(m['team.locationsOf'], { name: 'Dee Dock' }),
    });
    await expect(edit.getByRole('radio', { name: m['team.someLocations'] })).toBeChecked();
    await edit.getByRole('radio', { name: m['team.allLocations'] }).check();
    await team.getByRole('button', { name: m['team.saveLocations'] }).click();
    await expect(team.getByText(line)).toHaveCount(0);
    await screenIsSound(page);
  });

  test(`${language}: a staff member given Dock B sees Dock B's visitors on site`, async ({
    page,
    browser,
  }) => {
    const site: Site = await newSite(page, language, 'perloc-onsite');
    const { dockQrPath, locations } = await addDock(page);
    const dock = locations.find((l) => l.name === 'Dock B')?.id ?? '';
    await arrives(browser, site.qrPath, 'Ana');
    await arrives(browser, dockQrPath, 'Bo');
    const email = `dock-staff-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const invited = await page.request.post('/api/staff/team', {
      headers: originOf(),
      data: { name: 'Dee Dock', email, role: 'staff', language, locations: [dock] },
    });
    expect(invited.status(), await invited.text()).toBe(200);

    // Dee's own phone: a context of its own, as axe needs.
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = test.info().project.use;
    const staffContext = await browser.newContext({
      baseURL: test.info().project.use.baseURL ?? '',
      ...(viewport ? { viewport } : {}),
      ...(userAgent ? { userAgent } : {}),
      ...(deviceScaleFactor ? { deviceScaleFactor } : {}),
      ...(isMobile ? { isMobile } : {}),
      ...(hasTouch ? { hasTouch } : {}),
    });
    const staff = await staffContext.newPage();
    await useLanguage(staff, language);
    await staff.setViewportSize(PHONE);
    await staff.goto(await latestLinkTo(email));
    await expect(staff.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
    await expect(
      staff.getByText(fill(m['onSite.yourLocations'], { names: 'Dock B' })),
    ).toBeVisible();
    await expect(staff.getByText('Bo Muster')).toBeVisible();
    await expect(staff.getByText('Ana Muster')).toHaveCount(0);
    // Invites are the first location's: not in Dee's tabs, nor in the phone menu, open or not.
    await expect(
      staff.getByRole('link', { name: m['nav.invites'], exact: true, includeHidden: true }),
    ).toHaveCount(0);
    await screenIsSound(staff);
    await staffContext.close();
    // The owner still sees both.
    await page.goto('/app');
    await expect(page.getByText('Ana Muster')).toBeVisible();
    await expect(page.getByText('Bo Muster')).toBeVisible();
  });
}

// Pictures for review (docs/screenshots/per-location-permissions/): at 390 px
// and at desktop width, English and Spanish, with each page's scrollWidth
// logged. SCREENSHOTS=1 to refresh; on the Android project alone.
test('screenshots', async ({ browser }, info) => {
  test.skip(!process.env.SCREENSHOTS || info.project.name !== 'phone-android', 'on request');
  test.setTimeout(240_000);
  const dir = '../../docs/screenshots/per-location-permissions';
  for (const language of ['en', 'es'] as const) {
    const m = CATALOG[language];
    const baseURL = info.project.use.baseURL ?? '';
    const context = await browser.newContext({ baseURL, viewport: PHONE, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const shoot = async (target: Page, name: string, locator?: string) => {
      for (const [size, viewport] of [
        ['390', PHONE],
        ['desktop', DESKTOP],
      ] as const) {
        await target.setViewportSize(viewport);
        const width = await target.evaluate(() => document.documentElement.scrollWidth);
        console.log(`${name}-${language}-${size}: scrollWidth ${String(width)}`);
        const path = `${dir}/${name}-${language}-${size}.png`;
        if (locator) {
          await target.locator(locator).scrollIntoViewIfNeeded();
          await target.locator(locator).screenshot({ path });
        } else await target.screenshot({ path, fullPage: true });
      }
      await target.setViewportSize(PHONE);
    };

    const site = await newSite(page, language, 'perloc-shot');
    await openTeam(page, language);
    await shoot(page, 'team-one-location', '#team');

    const { dockQrPath, locations } = await addDock(page);
    const dock = locations.find((l) => l.name === 'Dock B')?.id ?? '';
    // Same address, new hash: loaded again so Team reads the two locations.
    await page.goto('/app');
    let team = await openTeam(page, language);
    await team.getByLabel(m['team.name']).fill('Dee Dock');
    await team
      .getByLabel(m['team.email'])
      .fill(`dee-${crypto.randomUUID().slice(0, 8)}@example.com`);
    await team.getByRole('radio', { name: m['team.someLocations'] }).check();
    await team.getByRole('checkbox', { name: 'Dock B' }).check();
    await shoot(page, 'team-invite-locations', '#team');

    await arrives(browser, site.qrPath, 'Ana');
    await arrives(browser, dockQrPath, 'Bo');
    const email = `dock-shot-${crypto.randomUUID().slice(0, 8)}@example.com`;
    await page.request.post('/api/staff/team', {
      headers: originOf(),
      data: { name: 'Dee Dock', email, role: 'staff', language, locations: [dock] },
    });
    await page.goto('/app');
    team = await openTeam(page, language);
    await expect(team.getByText(fill(m['team.atLocations'], { names: 'Dock B' }))).toBeVisible();
    await shoot(page, 'team-list-scoped', '#team');

    const staffContext = await browser.newContext({
      baseURL,
      viewport: PHONE,
      deviceScaleFactor: 2,
    });
    const staff = await staffContext.newPage();
    await useLanguage(staff, language);
    await staff.goto(await latestLinkTo(email));
    await expect(staff.getByText('Bo Muster')).toBeVisible();
    await shoot(staff, 'on-site-scoped-staff');
    await staffContext.close();
    await context.close();
  }
});
