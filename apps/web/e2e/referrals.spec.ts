// Give a month, get a month (decision 0098): Setup, Refer a plant, for an owner
// and for an admin, in English and Spanish, on a phone and a desktop; and the
// sign-up page's one quiet line for a referral link. WCAG 2.2 AA and no
// sideways scrolling on each. The credits themselves need Stripe and are
// checked in the API suite (test/api/referrals.test.ts).
import { mkdirSync } from 'node:fs';
import type { Browser, Page } from '@playwright/test';
import type { Language, ReferralSection, SignUpRequest } from '@app/shared';
import { LEGAL_VERSIONS } from '@app/shared/legal';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

// Saved for review; CI uploads them per device (e2e-screenshots-<project>).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

async function shoot(page: Page, name: string, selector = '#refer') {
  mkdirSync(SHOTS, { recursive: true });
  const target = page.locator(selector);
  await target.scrollIntoViewIfNeeded();
  await target.screenshot({
    path: new URL(`${test.info().project.name}-referral-${name}.png`, SHOTS).pathname,
  });
}

const origin = () => new URL(test.info().project.use.baseURL ?? '').origin;

/** A site through the API with ?ref=, as the sign-up page sends it. */
async function signUpWithRef(page: Page, code: string, label: string) {
  const request: SignUpRequest = {
    organizationName: `Referred ${label}`,
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    packId: 'starter',
    setup: 'full',
    name: 'Rae Ref',
    email: `referred-${label}-${String(Date.now())}@site-${label}.example.com`,
    language: 'en',
    acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
    ref: code,
  };
  const res = await page.request.fetch('/api/signup', {
    method: 'POST',
    data: request,
    headers: { origin: origin() },
  });
  expect(res.status(), await res.text()).toBe(200);
}

async function section(page: Page): Promise<ReferralSection> {
  const res = await page.request.get('/api/staff/referrals');
  expect(res.status()).toBe(200);
  return (await res.json()) as ReferralSection;
}

async function openRefer(page: Page, language: Language) {
  const m = CATALOG[language];
  await page.goto('/app/setup#refer');
  const card = page.locator('#refer');
  await expect(card.getByRole('heading', { name: m['refer.title'], exact: true })).toBeVisible();
  await expect(card.getByTestId('refer-link')).toHaveValue(/\/signup\?ref=[2-9A-HJKMNP-Z]{8}$/);
  return card;
}

/** An admin of the site on their own phone, signed in by their emailed invite. */
async function adminOf(page: Page, browser: Browser, language: Language) {
  const email = `admin-${test.info().project.name}-${String(Date.now())}@example.com`;
  const sent = await page.request.fetch('/api/staff/team', {
    method: 'POST',
    data: { name: 'Ada Admin', email, role: 'admin', language },
    headers: { origin: origin() },
  });
  expect(sent.status(), await sent.text()).toBe(200);
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL ?? '',
    viewport: PHONE,
  });
  const admin = await context.newPage();
  await useLanguage(admin, language);
  await admin.goto(await latestLinkTo(email));
  // Signed in: the staff app's first screen (the sign-in screens have the logo too).
  await expect(
    admin.getByRole('heading', { name: CATALOG[language]['onSite.title'] }),
  ).toBeVisible();
  return { context, admin };
}

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  test(`${language}: owner and admin see the link, copy it, and the referrals as counts`, async ({
    page,
    browser,
    browserName,
  }) => {
    const label = `${language}-${test.info().project.name}`;
    await signUpSiteByRequest(page, `refer-${label}`);
    await useLanguage(page, language);
    await page.setViewportSize(PHONE);
    // One site signed up through the link, so the list has a line.
    await signUpWithRef(page, (await section(page)).code, label);

    const card = await openRefer(page, language);
    await expect(card.getByText(m['refer.intro'], { exact: true })).toBeVisible();
    // One month for one location, as Terms §5 says (Lowry, Dec 18), in both languages.
    expect(m['refer.intro']).toContain(
      language === 'en' ? 'one free month for one location' : 'un mes gratis por una ubicación',
    );
    await expect(
      card.getByText(m['refer.capLine'].replace('{cap}', '12'), { exact: true }),
    ).toBeVisible();
    await expect(card.getByText(m['refer.cashLine'], { exact: true })).toBeVisible();
    await expect(card.getByRole('link', { name: m['refer.terms'] })).toHaveAttribute(
      'href',
      '/terms#5-referral-program',
    );
    await expect(card.getByText(m['refer.status.signed_up'], { exact: true })).toBeVisible();
    await expect(card.getByText(m['refer.siteLine'].split('{date}')[0] ?? '')).toBeVisible();
    // No name or email of the referred site anywhere on it.
    await expect(card).not.toContainText('Referred ');
    await expect(card).not.toContainText('@site-');

    // Copy link: a tap target of at least 44 px, and "Copied" said politely.
    const copy = card.getByRole('button', { name: m['refer.copy'] });
    const box = await copy.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    if (browserName === 'chromium')
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
        origin: origin(),
      });
    await copy.click();
    const status = card.getByRole('status');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    // Where the clipboard is not allowed, the link is selected for copying by hand.
    await expect(
      card.getByText(m['refer.copied'], { exact: true }).or(card.getByText(m['refer.selectHint'])),
    ).toBeVisible();

    await screenIsSound(page);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(PHONE.width);
    test.info().annotations.push({ type: 'scrollWidth@390', description: String(scrollWidth) });
    await shoot(page, `owner-${language}-390`);
    if (browserName !== 'webkit') {
      await page.setViewportSize(DESKTOP);
      await expectNoHorizontalScroll(page);
      await shoot(page, `owner-${language}-desktop`);
      await page.setViewportSize(PHONE);
    }

    // An admin sees the same section, and the same code.
    const { context, admin } = await adminOf(page, browser, language);
    const adminCard = await openRefer(admin, language);
    await expect(adminCard.getByTestId('refer-link')).toHaveValue(
      await card.getByTestId('refer-link').inputValue(),
    );
    await screenIsSound(admin);
    await shoot(admin, `admin-${language}-390`);
    if (browserName !== 'webkit') {
      await admin.setViewportSize(DESKTOP);
      await expectNoHorizontalScroll(admin);
      await shoot(admin, `admin-${language}-desktop`);
    }
    await context.close();
  });
}

test('sign-up with a referral link shows one quiet line; another code shows nothing', async ({
  page,
  browser,
}) => {
  const m = CATALOG.en;
  await signUpSiteByRequest(page, `refer-signup-${test.info().project.name}`);
  const { code } = await section(page);

  // A stranger's phone, not signed in.
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL ?? '',
    viewport: PHONE,
  });
  const visitor = await context.newPage();
  await useLanguage(visitor, 'en');
  await visitor.goto(`/signup?ref=${code.toLowerCase()}`);
  const line = visitor.getByTestId('signup-referred');
  await expect(line).toHaveText(m['signup.referred']);
  // It does not name the referring site.
  await expect(line).not.toContainText('Site refer-signup');
  await expectAccessible(visitor);
  await expectNoHorizontalScroll(visitor);
  await shoot(visitor, 'signup-390', 'main');

  await visitor.goto('/signup?ref=ZZZZZZZZ');
  await expect(visitor.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(visitor.getByLabel(m['signup.company'])).toBeVisible();
  await expect(visitor.getByTestId('signup-referred')).toHaveCount(0);
  // Nothing about it is kept: no cookie carries the code.
  const cookies = await context.cookies();
  expect(cookies.map((c) => c.value).join(' ')).not.toContain(code);
  await context.close();
});
