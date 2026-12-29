// Appointment scheduling (decision 0047): an owner turns booking on, a carrier
// books a time, adds the driver and bill of lading (or doesn't), and the driver
// checks in with the booking attached. Every new screen passes axe.
import { mkdirSync } from 'node:fs';
import type { Locator, Page, Route } from '@playwright/test';
import type { ScheduleSettings, ScheduleSettingsUpdate } from '@app/shared';
import type { Language } from '@app/shared/locale';
import { bookingEn } from '../src/i18n/booking-en.ts';
import { bookingEs } from '../src/i18n/booking-es.ts';
import { expect, test } from './test.ts';
import { signUpSite, signUpSiteByRequest, type Site } from './accounts.ts';
import { textsTo } from './mailbox.ts';
import { answerAll, certificatePhoto, fillContact, staffNav, useLanguage } from './flows.ts';
import { tab } from './keyboard.ts';
import { CATALOG, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const BOOKING = { en: bookingEn, es: bookingEs } as const;
const en = CATALOG.en;
const driver = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find((t) => t.key === 'driver');
const before = (s: string) => s.split('{')[0] ?? s;

// A booking attaches to a check-in on the site's own day, so the browser (and
// so the site, which takes the browser's zone at sign-up) runs in a zone where
// it is not late evening now: the tests never straddle the site's midnight.
const ZONES = ['America/Denver', 'Asia/Tokyo', 'Europe/London', 'Pacific/Auckland'];
const hourIn = (zone: string) =>
  Number(
    new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: zone }).format(
      new Date(),
    ),
  );
const zone = ZONES.find((z) => hourIn(z) >= 1 && hourIn(z) <= 20) ?? 'America/Denver';
test.use({ timezoneId: zone });

/** The owner turns booking on in Setup: every day open, no minimum notice. */
async function turnOnBooking(page: Page): Promise<string> {
  await page.goto('/app/setup#scheduling');
  const section = page.locator('#scheduling');
  await expect(section.getByRole('heading', { name: en['scheduling.title'] })).toBeVisible();
  await section.getByLabel(en['scheduling.enabled']).check();
  const closed = section.getByLabel(en['scheduling.closed'], { exact: true });
  for (let i = 0; i < (await closed.count()); i++) await closed.nth(i).uncheck();
  const opens = section.getByLabel(/ opens$/);
  const closes = section.getByLabel(/ closes$/);
  for (let i = 0; i < 7; i++) {
    await opens.nth(i).fill('00:00');
    await closes.nth(i).fill('23:30');
  }
  await section
    .getByLabel(en['scheduling.notice'])
    .selectOption({ label: en['scheduling.noticeNone'] });
  await section.getByRole('button', { name: en['scheduling.save'] }).click();
  await expect(section.getByRole('status')).toHaveText(en['setup.saved']);
  await expectAccessible(page);
  const url = await section.locator('code').textContent();
  if (!url) throw new Error('no booking link');
  return new URL(url).pathname;
}

/**
 * The same as `turnOnBooking`, through the API (GET, then PUT the schedule
 * settings, as Setup's Save does), for a test whose subject is the booking and
 * not the Setup screen; `turnOnBooking` keeps that screen checked elsewhere here.
 */
async function turnOnBookingByRequest(page: Page): Promise<string> {
  const headers = { origin: new URL(test.info().project.use.baseURL ?? '').origin };
  const current = await page.request.get('/api/staff/schedule/settings');
  expect(current.status()).toBe(200);
  const { bookingUrl: _, ...settings } = (await current.json()) as ScheduleSettings;
  const update: ScheduleSettingsUpdate = {
    ...settings,
    enabled: true,
    hours: Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:30' })),
    minNoticeMinutes: 0,
  };
  const saved = await page.request.put('/api/staff/schedule/settings', { data: update, headers });
  expect(saved.status(), `saving the schedule answered ${await saved.text()}`).toBe(200);
  return new URL(((await saved.json()) as ScheduleSettings).bookingUrl).pathname;
}

/**
 * Today's second open time, never the first. The first starts at the next half
 * hour, so a booking made a few seconds before it (CI: 20:29:59) reaches the
 * site after it has begun and is rightly refused as no longer offered. The
 * second is always at least 30 minutes away. Hours run to 23:30 and the zone is
 * one where it is not past 20:59, so today always has a second time, until a
 * booking is made: a delivery holds the one door for an hour, so pick every time
 * a test needs before it books (a move is fine: its own hour is not counted).
 */
const bookableTime = (page: Page, language: Language) =>
  page
    .getByRole('region', { name: BOOKING[language]['booking.time.today'] })
    .getByRole('button')
    .nth(1);

interface Booked {
  code: string;
  managePath: string;
  detailsPath: string;
  email: string;
}

/** A carrier books one of today's open times. */
async function book(
  page: Page,
  bookingPath: string,
  language: Language,
  company: string,
  check = false,
): Promise<Booked> {
  const b = BOOKING[language];
  const email = `${company.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}@example.com`;
  await page.goto(bookingPath);
  await expect(page.getByRole('heading', { name: b['booking.kind.title'] })).toBeVisible();
  if (check) await screenIsGood(page);
  await page.getByRole('button', { name: b['booking.kind.delivery'] }).click();
  await expect(page.getByRole('heading', { name: b['booking.time.title'] })).toBeVisible();
  if (check) await screenIsGood(page);
  await bookableTime(page, language).click();
  await expect(page.getByRole('heading', { name: b['booking.details.title'] })).toBeVisible();
  await page.getByLabel(b['booking.details.name']).fill('Kim Ortega');
  await page.getByLabel(b['booking.details.company']).fill(company);
  await page.getByLabel(b['booking.details.email']).fill(email);
  if (check) await screenIsGood(page);
  await page.getByRole('button', { name: b['booking.book'] }).click();
  await expect(page.getByRole('heading', { name: b['booking.done.booked'] })).toBeVisible();
  if (check) await screenIsGood(page);
  const code = (await page.locator('.font-mono').first().textContent())?.trim() ?? '';
  expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
  const href = async (l: Locator) => (await l.getAttribute('href')) ?? '';
  return {
    code,
    email,
    detailsPath: await href(page.getByRole('link', { name: b['booking.done.addDetails'] })),
    managePath: await href(page.getByRole('link', { name: b['booking.done.manage'] })),
  };
}

async function screenIsGood(page: Page) {
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
}

/** The driver finishes check-in from the about step: questions, then agreements. */
async function finishCheckIn(page: Page, language: Language) {
  if (!driver) throw new Error('starter pack has no driver');
  const m = CATALOG[language];
  await answerAll(page, driver.questions, language);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < driver.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
}

/** The staff Schedule's row for a company. */
async function scheduleRow(
  page: Page,
  company: string,
  language: Language = 'en',
): Promise<Locator> {
  await page.goto('/app/schedule');
  await expect(
    page.getByRole('heading', { name: CATALOG[language]['schedule.title'], level: 1 }),
  ).toBeVisible();
  return page.getByRole('listitem').filter({ hasText: company });
}

const SIZES = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1280, height: 800 },
} as const;

for (const language of ['en', 'es'] as const) {
  for (const size of ['phone', 'desktop'] as const) {
    test(`${language} ${size}: book -> add details -> check in`, async ({ page }, info) => {
      // Each size once: the phone size in the phone projects, the desktop size on the tablet.
      test.skip(
        (size === 'desktop') !== info.project.name.startsWith('tablet'),
        'one size per project',
      );
      await page.setViewportSize(SIZES[size]);
      const b = BOOKING[language];
      const m = CATALOG[language];
      await useLanguage(page, 'en');
      // Sign-up and Setup's booking switch are not this test's subject (the rest
      // of this file drives them in the browser): the same requests they send.
      const site = await signUpSiteByRequest(page, `book-${language}-${size}-${info.workerIndex}`);
      const bookingPath = await turnOnBookingByRequest(page);

      await useLanguage(page, language);
      const company = `Ruta ${language} ${size} ${info.workerIndex}`;
      const booked = await book(page, bookingPath, language, company, true);

      // The carrier's page: driver, phone, trailer and a bill of lading.
      await page.goto(booked.detailsPath);
      await expect(
        page.getByRole('heading', { name: b['booking.details.pageTitle'] }),
      ).toBeVisible();
      await screenIsGood(page);
      await page.getByLabel(b['booking.details.driverName']).fill('Dana Ruiz');
      await page.getByLabel(b['booking.details.driverPhone']).fill('435 851 0275');
      await page.getByLabel(b['booking.details.trailer']).fill('T-42');
      await page.getByRole('button', { name: b['booking.details.save'] }).click();
      await expect(page.getByText(b['booking.details.saved'], { exact: true })).toBeVisible();
      await page.getByLabel(b['booking.details.bol']).setInputFiles(certificatePhoto());
      await expect(
        page.getByRole('list', { name: b['booking.details.bolAdded'] }).getByRole('listitem'),
      ).toHaveText([new RegExp(`^${b['booking.details.addedPhoto'].split('{')[0] ?? ''}`)]);
      await screenIsGood(page);

      // At the gate, the link from the booking fills in the driver.
      await page.goto(`${site.qrPath}?booking=${booked.detailsPath.split('/').pop() ?? ''}`);
      await expect(page.getByText(before(m['entry.booking']) + booked.code)).toBeVisible();
      await expect(page).not.toHaveURL(/booking=/);
      await expect(page.getByLabel(m['details.firstName'])).toHaveValue('Dana');
      await expect(page.getByLabel(m['details.lastName'])).toHaveValue('Ruiz');
      // The booking said delivery: the driver is not asked again.
      const purpose = driver?.questions.find((q) => q.key === 'purpose');
      const delivery =
        purpose?.type === 'choice'
          ? purpose.options.find((o) => o.value === 'delivery')?.label[language]
          : undefined;
      if (!delivery) throw new Error('the driver has no delivery choice');
      await expect(page.getByRole('radio', { name: delivery })).toBeChecked();
      await screenIsGood(page);
      await finishCheckIn(page, language);
      await expect(page.getByText(new RegExp(`${booked.code}$`))).toBeVisible();

      // Staff see it arrived, with the driver, trailer and bill of lading.
      const row = await scheduleRow(page, company, language);
      await expect(row.getByText(m['schedule.status.arrived'], { exact: true })).toBeVisible();
      await expect(row).toContainText('Dana Ruiz');
      await expect(row).toContainText('T-42');
      await expect(row.getByRole('link', { name: m['schedule.bol'] })).toBeVisible();
      await screenIsGood(page);
      await page.goto('/app');
      await expect(page.getByText(before(m['onSite.booked'])).first()).toBeVisible();
    });
  }
}

test('book -> check in without details', async ({ page }, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `nodetails-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  const company = `Plain Freight ${info.workerIndex}`;
  const booked = await book(page, bookingPath, 'en', company);

  // The driver never saw the email: they type the code on the usual check-in.
  if (!driver) throw new Error('starter pack has no driver');
  await page.goto(site.qrPath);
  await page.getByRole('button', { name: driver.name.en }).click();
  await page.getByLabel(en['details.firstName']).fill('Lee');
  await page.getByLabel(en['details.lastName']).fill('Park');
  await fillContact(page, 'en');
  await page.getByLabel(en['entry.bookingCode']).fill(booked.code.toLowerCase());
  await finishCheckIn(page, 'en');
  await expect(page.getByText(new RegExp(`${booked.code}$`))).toBeVisible();

  const row = await scheduleRow(page, company);
  await expect(row.getByText(en['schedule.status.arrived'], { exact: true })).toBeVisible();
});

// Decision 0126: a booking whose answer was lost is sent again with the same
// resend key, and the server gives back the booking it already made. The first
// send reaches the server and books the time, but its answer never arrives;
// the carrier taps Book again and sees their booking, and the site has one.
test('a booking whose answer was lost, sent again, is still one booking', async ({
  page,
}, info) => {
  const b = BOOKING.en;
  await useLanguage(page, 'en');
  await signUpSiteByRequest(page, `book-resend-${info.project.name}`);
  const bookingPath = await turnOnBookingByRequest(page);
  const company = `Resend Freight ${String(info.workerIndex)}`;
  const sent: { resendKey?: string }[] = [];
  await page.route('**/api/book/*/bookings', async (route) => {
    sent.push(route.request().postDataJSON() as { resendKey?: string });
    if (sent.length > 1) return route.fallback();
    // Booked by the server; the answer is lost on the way back.
    await route.fetch();
    return route.abort('connectionreset');
  });
  await page.goto(bookingPath);
  await page.getByRole('button', { name: b['booking.kind.delivery'] }).click();
  await bookableTime(page, 'en').click();
  await page.getByLabel(b['booking.details.name']).fill('Kim Ortega');
  await page.getByLabel(b['booking.details.company']).fill(company);
  await page
    .getByLabel(b['booking.details.email'])
    .fill(`resend-${String(Date.now())}@example.com`);
  const bookButton = page.getByRole('button', { name: b['booking.book'] });
  await bookButton.click();
  await expect(page.getByText(b['booking.failed'], { exact: true })).toBeVisible();
  await bookButton.click();
  await expect(page.getByRole('heading', { name: b['booking.done.booked'] })).toBeVisible();

  await expect(await scheduleRow(page, company)).toHaveCount(1);
  // Because both sends carried the one key made for this booking.
  expect(sent).toHaveLength(2);
  expect(sent[0]?.resendKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(sent[1]?.resendKey).toBe(sent[0]?.resendKey);
});

test('reschedule and cancel from the email', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `manage-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  const booked = await book(page, bookingPath, 'en', `Swift Lines ${info.workerIndex}`);

  // The confirmation email carries the same two links as the page. It is sent
  // just after the booking answers, so wait for it to arrive in the log.
  await expect
    .poll(() => textsTo(booked.email).join('\n'), { timeout: 10_000 })
    .toContain(booked.code);
  const mail = textsTo(booked.email).join('\n');
  const manage = mail.match(/https?:\/\/\S+\/bookings\/manage\/[A-Za-z0-9_-]+/)?.[0];
  expect(manage && new URL(manage).pathname).toBe(booked.managePath);
  expect(mail).toContain(booked.detailsPath);

  const b = BOOKING.en;
  await page.goto(booked.managePath);
  await expect(page.getByRole('heading', { name: b['booking.manage.title'] })).toBeVisible();
  await expect(page).toHaveURL(/\/bookings\/manage$/);
  await screenIsGood(page);
  await page.getByRole('button', { name: b['booking.manage.change'] }).click();
  const times = page.getByRole('region').getByRole('button', { pressed: false });
  await times.nth(1).click();
  await page
    .getByRole('button', { name: new RegExp(`^${before(b['booking.manage.confirmChange'])}`) })
    .click();
  await expect(page.getByText(b['booking.manage.changed'])).toBeVisible();
  await screenIsGood(page);

  await page.getByRole('button', { name: b['booking.manage.cancel'] }).click();
  await expect(page.getByRole('alertdialog')).toContainText(b['booking.manage.cancelConfirm']);
  await page.getByRole('button', { name: b['booking.manage.cancelYes'] }).click();
  await expect(page.getByText(b['booking.manage.canceled'])).toBeVisible();

  // The link no longer works once the booking is canceled.
  await page.goto(booked.managePath);
  await expect(page.getByText(b['booking.gone'])).toBeVisible();
  await screenIsGood(page);
});

test('the details and manage pages survive a reload', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('phone'), 'a phone reloads the tab after the camera');
  await useLanguage(page, 'en');
  await signUpSite(page, `reload-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  const booked = await book(page, bookingPath, 'en', `Reload Co ${info.workerIndex}`);
  const b = BOOKING.en;

  await page.goto(booked.detailsPath);
  await expect(page).toHaveURL(/\/bookings\/details$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: b['booking.details.pageTitle'] })).toBeVisible();
  await expect(page.getByLabel(b['booking.details.driverName'])).toBeVisible();
  await expect(page.getByText(b['booking.gone'])).toHaveCount(0);

  await page.goto(booked.managePath);
  await expect(page).toHaveURL(/\/bookings\/manage$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: b['booking.manage.title'] })).toBeVisible();
});

// The upload a carrier sends can be recorded by the server's background check
// before the page names it (decision 0058; an iPhone run in CI, 49400001457).
// Here the race is forced: the same attach is sent just before the page's own.
// The page must still show the file as added, once, and no error.
test('a bill of lading the server recorded first still shows as added, once', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `bol-race-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  const booked = await book(page, bookingPath, 'en', `Race Freight ${info.workerIndex}`);
  const b = BOOKING.en;
  let raced = false;
  await page.route('**/api/bookings/details/*/bol', async (route: Route) => {
    const request = route.request();
    if (request.method() === 'POST' && !raced) {
      raced = true;
      const first = await page.request.post(request.url(), {
        headers: { 'content-type': 'application/json', origin: new URL(page.url()).origin },
        data: request.postData() ?? '',
      });
      expect(first.status(), await first.text()).toBe(200);
    }
    await route.continue();
  });
  await page.goto(booked.detailsPath);
  await page.getByLabel(b['booking.details.bol']).setInputFiles(certificatePhoto());
  await expect(
    page.getByRole('list', { name: b['booking.details.bolAdded'] }).getByRole('listitem'),
  ).toHaveText([new RegExp(`^${before(b['booking.details.addedPhoto'])}`)]);
  expect(raced).toBe(true);
  await expect(page.getByText(b['booking.failed'])).toHaveCount(0);
});

test('a details-pending note shows and nothing is blocked', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `pending-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  const company = `Late Info ${info.workerIndex}`;
  await book(page, bookingPath, 'en', company);

  const row = await scheduleRow(page, company);
  await expect(row.getByText(en['schedule.status.booked'], { exact: true })).toBeVisible();
  await expect(row.getByText(en['schedule.pending'])).toBeVisible();
  await screenIsGood(page);
  // Staff can still give it a door and mark it arrived.
  await row.getByLabel(en['schedule.doorFor'].replace('{company}', company)).selectOption('1');
  await row.getByRole('button', { name: en['schedule.arrived'], exact: true }).click();
  await expect(row.getByText(en['schedule.status.arrived'], { exact: true })).toBeVisible();
});

/** Tab until the locator has focus. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 60; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await tab(page);
  }
  throw new Error('never reached by Tab');
}

// On every device: a phone or tablet may have a keyboard too, and WebKit's Tab
// differs (tab() in e2e/keyboard.ts).
test('keyboard only: a booking from start to confirmation', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `keys-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  const b = BOOKING.en;

  await page.goto(bookingPath);
  await tabTo(page, page.getByRole('button', { name: b['booking.kind.delivery'] }));
  await page.keyboard.press('Enter');
  const heading = page.getByRole('heading', { name: b['booking.time.title'] });
  await expect(heading).toBeFocused();
  await tabTo(page, bookableTime(page, 'en'));
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { name: b['booking.details.title'] })).toBeFocused();
  await tabTo(page, page.getByLabel(b['booking.details.name']));
  await page.keyboard.type('Kim Ortega');
  await tab(page);
  await page.keyboard.type(`Keys Co ${info.workerIndex}`);
  await tab(page);
  await page.keyboard.type(`keys-${Date.now()}@example.com`);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: b['booking.done.booked'] })).toBeVisible();
  // The focus ring is visible on every control reached.
  await tabTo(page, page.getByRole('link', { name: b['booking.done.addDetails'] }));
  const outline = await page.evaluate(
    () => getComputedStyle(document.activeElement as Element).outlineStyle,
  );
  expect(outline).not.toBe('none');
});

test('the Schedule nav item shows only once booking is on', async ({ page }, info) => {
  await useLanguage(page, 'en');
  const site: Site = await signUpSite(page, `nav-${info.workerIndex}`);
  expect(site.qrPath).toBeTruthy();
  await page.goto('/app');
  // Not in the tabs, nor in the phone menu, open or not.
  await expect(
    page.getByRole('link', { name: en['nav.schedule'], exact: true, includeHidden: true }),
  ).toHaveCount(0);
  await turnOnBooking(page);
  await page.goto('/app');
  await expect(
    (await staffNav(page)).getByRole('link', { name: en['nav.schedule'], exact: true }),
  ).toBeVisible();
});

// The booking notice and its privacy link: one test per page and language,
// each from its own site. Sign-up and Setup's booking switch are not their
// subject (the rest of this file drives them in the browser): the same
// requests they send. Each test makes at most one booking, after its picks.
for (const language of ['es', 'en'] as const) {
  test(`booking notice and privacy link under the Book button (${language})`, async ({
    page,
  }, info) => {
    const b = BOOKING[language];
    await useLanguage(page, 'en');
    await signUpSiteByRequest(page, `notice-${language}-${String(info.workerIndex)}`);
    const bookingPath = await turnOnBookingByRequest(page);
    await useLanguage(page, language);
    // Step 3: under the Book button.
    await page.goto(bookingPath);
    await page.getByRole('button', { name: b['booking.kind.delivery'] }).click();
    // Never the first time, which may start in seconds.
    await bookableTime(page, language).click();
    await expect(page.getByRole('heading', { name: b['booking.details.title'] })).toBeVisible();
    const notice = page.getByText(b['booking.notice'].split('{site}')[0] ?? '');
    await expect(notice).toBeVisible();
    const link = page.getByRole('link', { name: b['booking.noticeLink'] });
    await expect(link).toHaveAttribute('href', 'https://entrisa.com/privacy');
    await screenIsGood(page);
  });
}

test('booking notice and privacy link on the details page, in English and Spanish', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  await signUpSiteByRequest(page, `notice-details-${String(info.workerIndex)}`);
  const bookingPath = await turnOnBookingByRequest(page);
  // Booked in English, as a carrier does from the Book button.
  const { detailsPath } = await book(
    page,
    bookingPath,
    'en',
    `Notice Co ${String(info.workerIndex)}`,
  );
  // The details page: under the Save button.
  for (const lang of ['en', 'es'] as const) {
    const d = BOOKING[lang];
    await useLanguage(page, lang);
    await page.goto(detailsPath);
    await expect(page.getByRole('heading', { name: d['booking.details.pageTitle'] })).toBeVisible();
    await expect(page.getByText(d['booking.notice'].split('{site}')[0] ?? '')).toBeVisible();
    await expect(page.getByRole('link', { name: d['booking.noticeLink'] })).toHaveAttribute(
      'href',
      'https://entrisa.com/privacy',
    );
    await screenIsGood(page);
  }
});

test('the site name in the booking notice is text, never markup', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `escape-${String(info.workerIndex)}`);
  const bookingPath = await turnOnBooking(page);
  const name = '<b>&amp;"x"';
  await page.route('**/api/book/*', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...body, organizationName: name } });
  });
  const b = BOOKING.en;
  await page.goto(bookingPath);
  await page.getByRole('button', { name: b['booking.kind.delivery'] }).click();
  await page
    .getByRole('region', { name: b['booking.time.today'] })
    .getByRole('button')
    .first()
    .click();
  const notice = page.locator('p', { hasText: b['booking.notice'].split('{site}')[0] ?? '' });
  await expect(notice).toContainText(`appointment with ${name} and to check you in`);
  await expect(notice.locator('b')).toHaveCount(0);
});

// A time the site will not book, told for what it is (not "taken"), and the
// times shown again. The real server decides: the request leaves with its time
// moved to one that has begun, or one past the two weeks offered.
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

/** Sends the booking (or the move) for a different start, worked out from the one chosen. */
const startsAtMoved = (to: (chosen: Date) => Date) => async (route: Route) => {
  const body = route.request().postDataJSON() as { startsAt: string };
  const startsAt = to(new Date(body.startsAt)).toISOString();
  await route.continue({ postData: JSON.stringify({ ...body, startsAt }) });
};
/**
 * 90 minutes before the second open time: a start that has begun. The second
 * time is at most an hour away, and the zone is past 01:00, so this is on the
 * half-hour grid, today, after opening, and already started.
 */
const begun = (chosen: Date) => new Date(chosen.getTime() - 90 * 60_000);
const pastTheTwoWeeks = (chosen: Date) => new Date(chosen.getTime() + 15 * 86_400_000);

/** From the booking page to pressing Book on today's second open time. */
async function pressBook(page: Page, bookingPath: string, language: Language) {
  const b = BOOKING[language];
  await page.goto(bookingPath);
  await page.getByRole('button', { name: b['booking.kind.delivery'] }).click();
  await bookableTime(page, language).click();
  await page.getByLabel(b['booking.details.name']).fill('Kim Ortega');
  await page.getByLabel(b['booking.details.company']).fill('Late Start Co');
  await page.getByLabel(b['booking.details.email']).fill(`late-${String(Date.now())}@example.com`);
  await page.getByRole('button', { name: b['booking.book'] }).click();
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: a time that has already started is said so, and the times come back`, async ({
    page,
  }, info) => {
    const b = BOOKING[language];
    await useLanguage(page, 'en');
    await signUpSite(page, `started-${language}-${info.workerIndex}`);
    const bookingPath = await turnOnBooking(page);
    await useLanguage(page, language);
    await page.route('**/api/book/*/bookings', startsAtMoved(begun));
    await pressBook(page, bookingPath, language);
    await expect(page.getByText(b['booking.time.started'])).toBeVisible();
    await expect(page.getByText(b['booking.time.taken'])).toHaveCount(0);
    await expect(page.getByRole('heading', { name: b['booking.time.title'] })).toBeVisible();
    await expect(bookableTime(page, language)).toBeVisible();
    await screenIsGood(page);
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({
      path: new URL(`${info.project.name}-booking-started-${language}.png`, SHOTS).pathname,
    });
  });
}

test('a time no longer within the site’s rules is said so, not "taken"', async ({ page }, info) => {
  const b = BOOKING.en;
  await useLanguage(page, 'en');
  await signUpSite(page, `unavailable-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  await page.route('**/api/book/*/bookings', startsAtMoved(pastTheTwoWeeks));
  await pressBook(page, bookingPath, 'en');
  await expect(page.getByText(b['booking.time.unavailable'])).toBeVisible();
  await expect(page.getByText(b['booking.time.taken'])).toHaveCount(0);
  await expect(bookableTime(page, 'en')).toBeVisible();
});

test('moving a booking to a time that has begun is said so, and the times come back', async ({
  page,
}, info) => {
  const b = BOOKING.en;
  await useLanguage(page, 'en');
  await signUpSite(page, `move-started-${info.workerIndex}`);
  const bookingPath = await turnOnBooking(page);
  const booked = await book(page, bookingPath, 'en', `Move Late ${info.workerIndex}`);
  await page.goto(booked.managePath);
  await page.getByRole('button', { name: b['booking.manage.change'] }).click();
  await page.route('**/api/bookings/manage/*/reschedule', startsAtMoved(begun));
  const times = page.getByRole('region').getByRole('button', { pressed: false });
  await times.nth(1).click();
  await page
    .getByRole('button', { name: new RegExp(`^${before(b['booking.manage.confirmChange'])}`) })
    .click();
  await expect(page.getByText(b['booking.time.started'])).toBeVisible();
  await expect(page.getByText(b['booking.time.taken'])).toHaveCount(0);
  await expect(times.first()).toBeVisible();
});
