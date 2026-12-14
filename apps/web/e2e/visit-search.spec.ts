// The visit log's search and fixed views (decision 0069), from the real server:
// one box finds a name, company or host anywhere in it, accents or not; each
// view is in the address, so a reload and Back keep it; refused sign-ins are
// listed without a word of why. In English and Spanish, on every device.
import type { Browser, Page } from '@playwright/test';
import type { EntryConfig, Language } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSite, type Site } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const guestType = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'guest',
);

/** A sign-in sent the way the visitor's phone sends it, without the screens (they have their own suites). */
async function signIn(
  page: Page,
  site: Site,
  type: 'guest' | 'contractor',
  person: { firstName: string; lastName: string; company?: string },
  answers: Record<string, string>,
  ip: string,
  withHost = false,
) {
  const token = site.qrPath.split('/').at(-1) ?? '';
  const origin = new URL(page.url()).origin;
  const config = (await (await page.request.get(`/api/entry/${token}`)).json()) as EntryConfig;
  const t = config.visitorTypes.find((v) => v.key === type);
  if (!t) throw new Error(`no ${type}`);
  const res = await page.request.post(`/api/entry/${token}/visits`, {
    headers: { origin, 'x-forwarded-for': ip },
    data: {
      visitorTypeId: t.id,
      language: 'en',
      person: { ...person, phone: '435 851 0275' },
      answers,
      signatures: t.agreements.map((a) => ({
        revisionId: a.revisionId,
        contentHash: a.contentHash.en ?? '',
        signedName: `${person.firstName} ${person.lastName}`,
      })),
      ...(type === 'contractor' ? { documents: [] } : {}),
      ...(withHost ? { hostId: config.site.hosts[0]?.id } : {}),
    },
  });
  return ((await res.json()) as { outcome: string }).outcome;
}

/**
 * Three people: Ana López (signed out), Bo Chen (on site, no certificate, here
 * to see Sam Lee, the owner) and Cy Díaz (refused at the screening question).
 */
async function seed(page: Page, site: Site, ipBase: string) {
  expect(
    await signIn(
      page,
      site,
      'guest',
      { firstName: 'Ana', lastName: 'López', company: 'Río Welding' },
      { illness: 'no' },
      `${ipBase}.1`,
    ),
  ).toBe('signed_in');
  expect(
    await signIn(
      page,
      site,
      'contractor',
      { firstName: 'Bo', lastName: 'Chen', company: 'Chen Pest Control' },
      { work_area: 'Dock', hot_work: 'no' },
      `${ipBase}.2`,
      true,
    ),
  ).toBe('signed_in');
  expect(
    await signIn(
      page,
      site,
      'guest',
      { firstName: 'Cy', lastName: 'Díaz' },
      { illness: 'yes' },
      `${ipBase}.3`,
    ),
  ).toBe('blocked');
  const visits = (await (await page.request.get('/api/staff/visits')).json()) as {
    id: string;
    visitorName: string;
  }[];
  const ana = visits.find((v) => v.visitorName === 'Ana López');
  const out = await page.request.post(`/api/staff/visits/${ana?.id ?? ''}/sign-out`, {
    headers: { origin: new URL(page.url()).origin },
  });
  expect(out.status()).toBe(200);
}

/** The first three parts of an address no other test sends from. */
const ipFor = (project: string, language: Language) =>
  `10.${language === 'en' ? '240' : '242'}.${String(project.length)}`;

for (const language of ['en', 'es'] as const) {
  test(`${language}: search, the fixed views, reload and Back, and refusals`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    // Sign-up is in English (its own suites cover Spanish); the log is then read in the language.
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `search-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await seed(page, site, ipFor(info.project.name, language));
    const names = page.locator('main li').locator('span:first-child');
    const view = (key: keyof typeof m) => page.getByRole('button', { name: m[key], exact: true });

    await page.goto('/app/visits');
    await expect(names).toHaveText(['Bo Chen', 'Ana López']);
    await screenIsSound(page);

    // Part of a name, without the accent; then the company, accent typed.
    const search = page.getByLabel(m['log.search']);
    await search.fill('lop');
    await expect(names).toHaveText(['Ana López']);
    await search.fill('río');
    await expect(names).toHaveText(['Ana López']);
    // The host they came to see.
    await search.fill('sam l');
    await expect(names).toHaveText(['Bo Chen']);
    await search.fill('');
    await expect(names).toHaveCount(2);

    // Each view, and every view button big enough to tap.
    for (const key of [
      'log.view.all',
      'log.view.documents',
      'log.view.refused',
      'log.view.onSite',
      'log.view.week',
    ] as const) {
      const box = await view(key).boundingBox();
      expect(box?.height ?? 0, key).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0, key).toBeGreaterThanOrEqual(44);
    }
    await view('log.view.documents').click();
    await expect(view('log.view.documents')).toHaveAttribute('aria-pressed', 'true');
    await expect(names).toHaveText(['Bo Chen']);
    await screenIsSound(page);

    // A reload keeps it; so does opening the visit and coming Back.
    await page.reload();
    await expect(view('log.view.documents')).toHaveAttribute('aria-pressed', 'true');
    await expect(names).toHaveText(['Bo Chen']);
    await page.getByRole('link', { name: /Bo Chen/ }).click();
    await expect(page.getByRole('heading', { name: 'Bo Chen' })).toBeVisible();
    await page.goBack();
    await expect(view('log.view.documents')).toHaveAttribute('aria-pressed', 'true');
    await expect(names).toHaveText(['Bo Chen']);

    await view('log.view.onSite').click();
    await expect(names).toHaveText(['Bo Chen']);
    // Back undoes a view, as a step.
    await page.goBack();
    await expect(view('log.view.documents')).toHaveAttribute('aria-pressed', 'true');

    await view('log.view.week').click();
    await expect(names).toHaveText(['Bo Chen', 'Ana López']);

    // Refused: who and when, never why. Not a link: there is no more to open.
    await view('log.view.refused').click();
    await expect(names).toHaveText(['Cy Díaz']);
    await expect(page.getByText(m['log.refused.status'])).toBeVisible();
    await expect(page.getByText(m['log.refused.note'])).toBeVisible();
    await expect(page.getByRole('link', { name: /Cy Díaz/ })).toHaveCount(0);
    const illness = guestType?.questions.find((q) => q.key === 'illness');
    await expect(page.locator('main')).not.toContainText(illness?.label[language] ?? '-');
    await screenIsSound(page);
    await search.fill('diaz');
    await expect(names).toHaveText(['Cy Díaz']);
    await search.fill('lopez');
    await expect(page.getByText(m['log.refused.empty'])).toBeVisible();
    await screenIsSound(page);
    await page.getByRole('button', { name: m['log.clear'] }).click();
    await expect(view('log.view.all')).toHaveAttribute('aria-pressed', 'true');
    await expect(search).toHaveValue('');
    await expect(names).toHaveText(['Bo Chen', 'Ana López']);
  });
}

// Pictures for review (docs/screenshots/visit-search/): Chromium with the
// iPhone 14 and Pixel 7 profiles, both languages, at twice the pixels.
// SCREENSHOTS=1 to refresh.
test('screenshots', async ({ browser, playwright }, info) => {
  test.skip(!process.env.SCREENSHOTS || info.project.name !== 'phone-android', 'on request');
  const { defaultBrowserType: _iphoneEngine, ...iphone } = playwright.devices['iPhone 14'];
  const { defaultBrowserType: _androidEngine, ...android } = playwright.devices['Pixel 7'];
  for (const [device, profile] of Object.entries({ iphone, android }))
    for (const language of ['en', 'es'] as const) await shoot(browser, device, profile, language);
});

async function shoot(browser: Browser, device: string, profile: object, language: Language) {
  const context = await browser.newContext({ ...profile, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `search-shot-${device}-${language}`, 'starter', 'Mesa Foods');
  await useLanguage(page, language);
  await seed(page, site, `10.241.${String(device.length)}`);
  const dir = '../../docs/screenshots/visit-search';
  const names = page.locator('main li').locator('span:first-child');
  for (const [view, expected] of [
    ['documents', 'Bo Chen'],
    ['refused', 'Cy Díaz'],
  ] as const) {
    await page.goto(`/app/visits?view=${view}`);
    await expect(names).toHaveText([expected]);
    await page.screenshot({ path: `${dir}/${device}-${language}-${view}.png`, fullPage: true });
  }
  await page.goto('/app/visits?q=lop');
  await expect(names).toHaveText(['Ana López']);
  await page.screenshot({ path: `${dir}/${device}-${language}-search.png`, fullPage: true });
  await context.close();
}
