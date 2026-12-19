// The certificate step when the file's sending code is slow to arrive
// (decision 0058, addendum): one tap on Continue, made while the chosen file is
// still being set up, reaches the next step instead of being dropped. Until
// then Continue says "Getting the file ready…" (aria-busy, still tappable),
// and a tap waits for it. The QR first visit, the kiosk and the invite page,
// in English and Spanish, on every device.
import { mkdirSync } from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import {
  answerAll,
  buttonsAreBigEnough,
  certificatePhoto,
  dayFromToday,
  fillContact,
  screenIsSound,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { latestInviteTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';

const starter = PACKS.find((p) => p.id === 'starter');
const contractor = starter?.visitorTypes.find((t) => t.key === 'contractor');
const rules = starter?.agreements.find((a) => a.key === 'site_rules');

/** How late the sending code arrives: long enough to tap within it. */
const LATE_MS = 3000;

/** A visitor's own device, as this project has it. */
async function onDevice(browser: Browser, info: TestInfo, language: Language) {
  const u = info.project.use;
  const context = await browser.newContext({
    baseURL: u.baseURL ?? '',
    serviceWorkers: 'block',
    ...(u.viewport ? { viewport: u.viewport } : {}),
    ...(u.userAgent ? { userAgent: u.userAgent } : {}),
    ...(u.deviceScaleFactor ? { deviceScaleFactor: u.deviceScaleFactor } : {}),
    ...(u.isMobile !== undefined ? { isMobile: u.isMobile } : {}),
    ...(u.hasTouch !== undefined ? { hasTouch: u.hasTouch } : {}),
  });
  const page = await context.newPage();
  await useLanguage(page, language);
  // Only the file's sending code is late; everything else as usual.
  await page.route('**/assets/upload-engine*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, LATE_MS));
    await route.continue();
  });
  return page;
}

/** The first visit's details for a contractor, then on to the certificate. */
async function toCertificate(page: Page, path: string, language: Language) {
  if (!contractor) throw new Error('starter pack changed');
  const l = CATALOG[language];
  await page.goto(path);
  await page.getByRole('button', { name: contractor.name[language] }).click();
  await page.getByLabel(l['details.firstName']).fill('Ana');
  await page.getByLabel(l['details.lastName']).fill('Ruiz');
  await fillContact(page, language);
  await answerAll(page, contractor.questions, language);
  await page.getByRole('button', { name: l['common.continue'] }).click();
}

/** Choose the photo, give the date, and tap Continue once, straight away. */
async function oneTap(page: Page, language: Language) {
  const l = CATALOG[language];
  await expect(page.getByRole('heading', { name: l['document.insurance.title'] })).toBeVisible();
  await page.getByLabel(l['document.file']).setInputFiles(certificatePhoto());
  await page.getByLabel(l['document.expiresOn']).fill(dayFromToday(365));
  await page.locator('button[form="document"]').click();
}

const nextStep = (page: Page, language: Language) =>
  page.getByRole('heading', { name: rules?.title[language] ?? '-' });

const kioskPath = async (owner: Page) => {
  const points = (await (
    await owner.request.post('/api/staff/entry-points/kiosk', {
      headers: { origin: new URL(test.info().project.use.baseURL ?? '').origin },
    })
  ).json()) as { kind: string; url: string | null }[];
  return new URL(points.find((p) => p.kind === 'kiosk')?.url ?? '').pathname;
};

for (const language of ['en', 'es'] as const) {
  test(`${language}: one tap on Continue while the file is being set up reaches the next step`, async ({
    page: owner,
    browser,
  }, info) => {
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `pending-${language}-${device}`, 'starter');
    const kiosk = device === 'tablet-kiosk';
    const page = await onDevice(browser, info, language);
    await toCertificate(page, kiosk ? await kioskPath(owner) : site.qrPath, language);
    await oneTap(page, language);
    await expect(nextStep(page, language)).toBeVisible();
  });

  test(`${language}: on the invite page, one tap on Continue while the file is being set up reaches the next step`, async ({
    page: owner,
    browser,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'an invite is opened on a phone');
    if (!contractor) throw new Error('starter pack changed');
    const l = CATALOG[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    await signUpSiteByRequest(owner, `pending-inv-${language}-${device}`, 'starter');
    const origin = new URL(info.project.use.baseURL ?? '').origin;
    const email = `pending-${language}-${device}-${Date.now()}@example.com`;
    const invites = (await (await owner.request.get('/api/staff/invites')).json()) as {
      today: string;
      visitorTypes: { id: string; name: { en: string } }[];
    };
    const made = await owner.request.post('/api/staff/invites', {
      headers: { origin },
      data: {
        name: 'Ana Ruiz',
        email,
        visitorTypeId: invites.visitorTypes.find((t) => t.name.en === contractor.name.en)?.id,
        visitOn: invites.today,
        language,
      },
    });
    expect(made.status()).toBe(200);
    const page = await onDevice(browser, info, language);
    await page.goto(await latestInviteTo(email));
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await oneTap(page, language);
    await expect(nextStep(page, language)).toBeVisible();
  });

  test(`${language}: while the file is being set up, Continue says so, and a submit then still goes on`, async ({
    page: owner,
    browser,
  }, info) => {
    const l = CATALOG[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `busy-${language}-${device}`, 'starter');
    const kiosk = device === 'tablet-kiosk';
    const page = await onDevice(browser, info, language);
    await toCertificate(page, kiosk ? await kioskPath(owner) : site.qrPath, language);
    await expect(page.getByRole('heading', { name: l['document.insurance.title'] })).toBeVisible();
    await page.getByLabel(l['document.file']).setInputFiles(certificatePhoto());
    await page.getByLabel(l['document.expiresOn']).fill(dayFromToday(365));
    const busy = page.getByRole('button', { name: l['upload.preparing'] });
    // Tappable, and says it is busy: a tap now is taken, not dropped (no-dropped-taps.spec.ts).
    await expect(busy).toBeEnabled();
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await buttonsAreBigEnough(page);
    const shots = new URL('../.e2e/screenshots/', import.meta.url);
    mkdirSync(shots, { recursive: true });
    await page.screenshot({
      path: new URL(`document-busy-${language}-${device}.png`, shots).pathname,
      fullPage: true,
    });
    // A submit while it is set up (as from the keyboard) is not lost either:
    // it goes on by itself once the file is ready.
    await page.locator('form#document').evaluate((f: HTMLFormElement) => {
      f.requestSubmit();
    });
    await expect(nextStep(page, language)).toBeVisible();
  });
}
