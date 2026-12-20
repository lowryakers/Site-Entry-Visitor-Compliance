// A tap is never lost to a screen that is still getting ready. On an iPhone
// (WebKit) a photo is made ready, and a certificate read, more slowly than on
// Android, and two things went wrong there:
//
// - The button under the finger moved between the press and the release: the
//   press landed on it, the release on whatever slid under it, and the browser
//   sent no click at all ("Reading your certificate…" coming and going above
//   Continue; a prompt filling in above On site's Sign out).
// - A guard returned without a word: Save, tapped while the chosen file was
//   still being made ready, saw no file yet and did nothing.
//
// Here the slow parts are held on purpose, with a gate the test opens, so the
// tap always lands inside them, on every device and engine:
// - while a certificate is read, Continue never moves (sampled every frame);
// - Continue or Save tapped while the file is made ready says so (aria-busy,
//   "Getting the file ready…", and a polite status), then goes on by itself;
// - On site's Sign out never moves once shown, while the prompts above it load.
import type { Browser, Page, Route, TestInfo } from '@playwright/test';
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import {
  answerAll,
  buttonsAreBigEnough,
  certificatePhoto,
  dayFromToday,
  driverArrives,
  fillContact,
  screenIsSound,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { readingEn } from '../src/i18n/reading-en.ts';
import { readingEs } from '../src/i18n/reading-es.ts';

const READ = { en: readingEn, es: readingEs } as const;
const starter = PACKS.find((p) => p.id === 'starter');
const contractor = starter?.visitorTypes.find((t) => t.key === 'contractor');
const rules = starter?.agreements.find((a) => a.key === 'site_rules');

/** Held until the test opens it: no timers, so the order is the same on every run. */
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened, hold: (route: Route) => opened.then(() => route.continue()) };
}

/**
 * Photos are made ready (shrunk) through createImageBitmap: held in the page
 * until `window.__openPrepare()`. Installed before the app loads.
 */
async function holdPhotoPreparing(page: Page) {
  await page.addInitScript(() => {
    const real = window.createImageBitmap.bind(window);
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    Object.assign(window, {
      __openPrepare: () => {
        open();
      },
    });
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) =>
      opened.then(() => real(...args))) as typeof createImageBitmap;
  });
}
const openPrepare = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { __openPrepare: () => void }).__openPrepare();
  });

/**
 * Every distinct place (from the top of the page, so scrolling does not count)
 * the element matching `selector` has been drawn at, sampled each frame from now.
 */
async function trackPlace(page: Page, selector: string) {
  await page.evaluate((sel) => {
    const places: number[] = [];
    Object.assign(window, { __places: places });
    const tick = () => {
      const el = document.querySelector(sel);
      if (el) {
        const top = Math.round(el.getBoundingClientRect().top + window.scrollY);
        if (places.at(-1) !== top) places.push(top);
      }
      requestAnimationFrame(tick);
    };
    tick();
  }, selector);
  return () => page.evaluate(() => (window as unknown as { __places: number[] }).__places);
}

/** A visitor's own device as this project has it (a kiosk tablet on its own). */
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
  return page;
}

const kioskPath = async (owner: Page) => {
  const points = (await (
    await owner.request.post('/api/staff/entry-points/kiosk', {
      headers: { origin: new URL(test.info().project.use.baseURL ?? '').origin },
    })
  ).json()) as { kind: string; url: string | null }[];
  return new URL(points.find((p) => p.kind === 'kiosk')?.url ?? '').pathname;
};

/** The site's link (a kiosk's own on the tablet), as a contractor, up to the certificate. */
async function toCertificate(owner: Page, page: Page, qrPath: string, language: Language) {
  if (!contractor) throw new Error('starter pack changed');
  const l = CATALOG[language];
  const kiosk = test.info().project.name === 'tablet-kiosk';
  await page.goto(kiosk ? await kioskPath(owner) : qrPath);
  await page.getByRole('button', { name: contractor.name[language] }).click();
  await page.getByLabel(l['details.firstName']).fill('Ana');
  await page.getByLabel(l['details.lastName']).fill('Ruiz');
  await fillContact(page, language);
  await answerAll(page, contractor.questions, language);
  await page.getByRole('button', { name: l['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: l['document.insurance.title'] })).toBeVisible();
}

const nextStep = (page: Page, language: Language) =>
  page.getByRole('heading', { name: rules?.title[language] ?? '-' });

/** The visitor's Continue, whatever it says right now. */
const continueButton = (page: Page) => page.locator('button[form="document"]');

for (const language of ['en', 'es'] as const) {
  const l = CATALOG[language];
  const r = READ[language];

  test(`${language}: Continue never moves while the certificate is read`, async ({
    page: owner,
    browser,
  }, info) => {
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `still-${language}-${info.project.name}`);
    const page = await onDevice(browser, info, language);
    // The reading's screen code, then the reading itself: each held until opened.
    const ui = gate();
    const reading = gate();
    await page.route('**/assets/CertificateReading-*', ui.hold);
    await page.route('**/certificate-readings', reading.hold);
    await toCertificate(owner, page, site.qrPath, language);
    // A screen shorter than the step (as an iPhone's with its toolbars): the
    // buttons follow the form instead of resting at the bottom, so anything
    // that grows above them moves them.
    const width = page.viewportSize()?.width ?? 390;
    await page.setViewportSize({ width, height: 480 });

    await page.getByLabel(l['document.file']).setInputFiles(certificatePhoto());
    await page.getByLabel(l['document.expiresOn']).fill(dayFromToday(365));
    await expect(page.getByText(l['upload.saved'], { exact: true })).toBeVisible();
    const places = await trackPlace(page, 'button[form="document"]');
    // "Reading your certificate…" comes…
    ui.open();
    await expect(page.getByText(r['reading.reading'])).toBeVisible();
    await screenIsSound(page);
    // …and goes (a plain photo: nothing read).
    reading.open();
    await expect(page.getByText(r['reading.reading'])).toHaveCount(0);
    expect(await places()).toHaveLength(1);
    await continueButton(page).click();
    await expect(nextStep(page, language)).toBeVisible();
  });

  test(`${language}: Continue tapped while the photo is made ready goes on once it is`, async ({
    page: owner,
    browser,
  }, info) => {
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `ready-${language}-${info.project.name}`);
    const page = await onDevice(browser, info, language);
    // Sent inside the sign-in (the photo is shrunk in the page), not to the file store.
    await page.route('**/api/entry/*', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      const body = (await res.json()) as { site: Record<string, unknown> };
      body.site.uploads = 'inline';
      return route.fulfill({ response: res, json: body });
    });
    await holdPhotoPreparing(page);
    await toCertificate(owner, page, site.qrPath, language);

    await page.getByLabel(l['document.expiresOn']).fill(dayFromToday(365));
    await page.getByLabel(l['document.file']).setInputFiles(certificatePhoto());
    const button = continueButton(page);
    await expect(button).toHaveText(l['upload.preparing']);
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await button.click();
    await expect(
      page.getByRole('status').filter({ hasText: l['document.preparingQueued'] }),
    ).toHaveCount(1);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await buttonsAreBigEnough(page);
    await openPrepare(page);
    await expect(nextStep(page, language)).toBeVisible();
  });

  test(`${language}: staff Save tapped while the certificate is made ready saves it once it is`, async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'staff on their phone');
    if (!contractor) throw new Error('starter pack changed');
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    const site = await signUpSiteByRequest(page, `late-tap-${language}-${info.project.name}`);
    // A contractor signs in without their certificate.
    await page.goto(site.qrPath);
    await page.getByRole('button', { name: contractor.name.en }).click();
    await page.getByLabel(CATALOG.en['details.firstName']).fill('Rosa');
    await page.getByLabel(CATALOG.en['details.lastName']).fill('Tap');
    await fillContact(page, 'en');
    await answerAll(page, contractor.questions, 'en');
    await page.getByRole('button', { name: CATALOG.en['common.continue'] }).click();
    await page.getByRole('button', { name: CATALOG.en['document.skip'] }).click();
    for (let i = 0; i < contractor.agreements.length; i++) {
      await page.getByLabel(CATALOG.en['agreement.typedOnly']).check();
      await page.getByRole('button', { name: CATALOG.en['agreement.sign'] }).click();
    }
    await expect(page.getByRole('heading', { name: CATALOG.en['pass.title'] })).toBeVisible();

    await useLanguage(page, language);
    await holdPhotoPreparing(page);
    await page.goto('/app/visits');
    await page
      .getByRole('link', { name: /Rosa Tap/ })
      .first()
      .click();
    await page.getByRole('button', { name: m['documents.add'] }).click();
    const panel = page.getByRole('form', { name: m['documents.addTitle'] });
    await panel.getByLabel(m['documents.addExpires']).fill(dayFromToday(365));
    await panel.getByLabel(m['documents.addFile']).setInputFiles(certificatePhoto());
    const save = panel.locator('button[type="submit"]');
    await expect(save).toHaveText(m['documents.upload.preparing']);
    await expect(save).toHaveAttribute('aria-busy', 'true');
    await save.click();
    await expect(
      panel.getByRole('status').filter({ hasText: m['documents.addPreparingQueued'] }),
    ).toHaveCount(1);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await openPrepare(page);
    await expect(panel).toHaveCount(0);
    await expect(page.getByText(m['documents.addedLater'].split('{name}')[0] ?? '-')).toBeVisible();
  });
}

test('On site: Sign out never moves while the prompts above the list load', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSiteByRequest(page, `still-onsite-${info.project.name}`);
  await driverArrives(page, site.qrPath, 'Still');
  // The prompts above the list: the share card held, then shown; the others not shown.
  const share = gate();
  await page.route('**/api/staff/share-prompt', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await share.opened;
    return route.fulfill({ json: { show: true, link: 'https://entrisa.example/r/still' } });
  });
  for (const path of ['**/api/review-ask', '**/api/testimonial-ask'])
    await page.route(path, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { show: false } })
        : route.fallback(),
    );

  const onSite = page.waitForResponse((res) => res.url().endsWith('/api/staff/on-site'));
  await page.goto('/app');
  await onSite;
  const places = await trackPlace(page, 'button[aria-label^="Sign out: "]');
  share.open();
  const signOut = page.getByRole('button', { name: `${m['onSite.signOut']}: Still Muster` });
  await expect(signOut).toBeVisible();
  await expect(
    page.getByRole('link', { name: new RegExp(m['tellAPlant.linkedin']) }),
  ).toBeVisible();
  // The button appears only once the prompts above the list have settled, so
  // it can become visible before the next animation frame records where it
  // is (WebKit draws later than Chromium). Wait for that first frame, then
  // require that it was only ever in one place.
  await expect.poll(places).not.toHaveLength(0);
  expect(await places()).toHaveLength(1);
  await signOut.click();
  await page
    .getByRole('button', { name: m['onSite.confirmSignOut'].replace('{name}', 'Still Muster') })
    .click();
  await expect(page.getByText(m['onSite.empty'])).toBeVisible();
});
