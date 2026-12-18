// "Tell another plant manager" on On site (decision 0100), from the real
// server: hidden while Getting Started shows, there once the first visitor
// signs in, the site's own referral link in the email and LinkedIn links, and
// "Not now" gone for good across reloads. Staff, the demo and the review
// banner's turn are the API suite's (test/api/share-prompt.test.ts).
import type { Browser, Page } from '@playwright/test';
import type { EntryConfig, Language } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSite, type Site } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const card = (page: Page) =>
  page.getByRole('status').filter({ has: page.locator('#share-ask-title') });
const LINK = /\/signup\?ref=[2-9A-HJKMNP-Z]{8}$/;

/** The first visitor, sent the way the visitor's phone sends it. */
async function firstVisitor(page: Page, site: Site, ip: string) {
  const token = site.qrPath.split('/').at(-1) ?? '';
  const origin = new URL(page.url()).origin;
  const config = (await (await page.request.get(`/api/entry/${token}`)).json()) as EntryConfig;
  const guest = config.visitorTypes.find((v) => v.key === 'guest');
  if (!guest) throw new Error('no guest');
  const res = await page.request.post(`/api/entry/${token}/visits`, {
    headers: { origin, 'x-forwarded-for': ip },
    data: {
      visitorTypeId: guest.id,
      language: 'en',
      person: { firstName: 'Ana', lastName: 'López', phone: '435 851 0275' },
      answers: { illness: 'no' },
      signatures: guest.agreements.map((a) => ({
        revisionId: a.revisionId,
        contentHash: a.contentHash.en ?? '',
        signedName: 'Ana López',
      })),
    },
  });
  expect(((await res.json()) as { outcome: string }).outcome).toBe('signed_in');
}

const answered = (page: Page) =>
  page.waitForResponse(
    (r) => r.url().endsWith('/api/staff/share-prompt') && r.request().method() === 'POST',
  );

test('after the first visitor, with the site’s link; "Not now" is for good', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `share-${info.project.name}`);
  await page.goto('/app');
  await expect(page.getByRole('region', { name: m['start.title'] })).toBeVisible();
  await expect(page.getByText(m['tellAPlant.title'])).toHaveCount(0);

  await firstVisitor(page, site, `10.251.${info.project.name.length}.1`);
  await page.goto('/app');
  await expect(card(page)).toContainText(m['tellAPlant.text']);
  await expect(card(page)).toHaveAttribute('aria-live', 'polite');
  await expect(page.getByRole('region', { name: m['start.title'] })).toHaveCount(0);

  const email = card(page).getByRole('link', { name: m['tellAPlant.email'], exact: true });
  const linkedIn = card(page).getByRole('link', { name: m['tellAPlant.linkedin'] });
  const href = (await email.getAttribute('href')) ?? '';
  const mail = new URL(href);
  expect(mail.protocol).toBe('mailto:');
  expect(mail.pathname).toBe('');
  expect(href).toContain(`subject=${encodeURIComponent(m['tellAPlant.emailSubject'])}`);
  const body = decodeURIComponent(href.split('&body=')[1] ?? '');
  const link = body.split(': ').at(-1) ?? '';
  expect(link).toMatch(LINK);
  // Exactly this, percent-encoded: no recipient, and no "+" or raw "&" a mail app could misread.
  expect(href).toBe(
    `mailto:?subject=${encodeURIComponent(m['tellAPlant.emailSubject'])}&body=${encodeURIComponent(
      m['tellAPlant.emailBody'].replace('{link}', link),
    )}`,
  );
  await expect(linkedIn).toHaveAttribute(
    'href',
    `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`,
  );
  await expect(linkedIn).toHaveAttribute('target', '_blank');
  await expect(linkedIn).toHaveAttribute('rel', /noopener/);
  await expect(linkedIn).toHaveAccessibleName(
    `${m['tellAPlant.linkedin']} ${m['tellAPlant.newTab']}`,
  );
  console.log(`mailto: ${href}\nlinkedin: ${(await linkedIn.getAttribute('href')) ?? ''}`);

  // A click is recorded with its channel (the mail app itself is not opened here).
  const copied = answered(page);
  await card(page).getByRole('button', { name: m['tellAPlant.copy'] }).click();
  const copyRequest = (await copied).request();
  expect(copyRequest.postDataJSON()).toEqual({ action: 'shared', channel: 'copy' });
  expect(await (await copyRequest.response())?.json()).toEqual({ recorded: true });

  const sent = answered(page);
  await card(page).getByRole('button', { name: m['tellAPlant.notNow'] }).click();
  expect(await (await sent).json()).toEqual({ recorded: true });
  await expect(page.getByText(m['tellAPlant.title'])).toHaveCount(0);
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await expect(page.getByText(m['tellAPlant.title'])).toHaveCount(0);
});

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  test(`${language}: one polite card, 44px targets, a focus ring, Escape is "Not now"`, async ({
    page,
  }) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `share-${language}`);
    await useLanguage(page, language);
    // A set-up site: the server's answer and the visit check, set in flight.
    await setUp(page);
    await page.goto('/app');
    await expect(card(page)).toContainText(m['tellAPlant.text']);
    await expect(page.getByText(m['tellAPlant.text'])).toHaveCount(1);
    const targets = [
      card(page).getByRole('link', { name: m['tellAPlant.email'], exact: true }),
      card(page).getByRole('link', { name: m['tellAPlant.linkedin'] }),
      card(page).getByRole('button', { name: m['tellAPlant.copy'] }),
      card(page).getByRole('button', { name: m['tellAPlant.notNow'] }),
    ];
    for (const target of targets) {
      const box = await target.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await screenIsSound(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      await page.evaluate(() => window.innerWidth),
    );

    await targets[2]?.focus();
    const ring = await targets[2]?.evaluate((el) => getComputedStyle(el).outlineWidth);
    expect(parseFloat(ring ?? '0')).toBeGreaterThanOrEqual(2);
    const sent = answered(page);
    await page.keyboard.press('Escape');
    expect((await sent).request().postDataJSON()).toEqual({ action: 'dismissed' });
    await expect(page.getByText(m['tellAPlant.text'])).toHaveCount(0);
    await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeFocused();
  });
}

const SHOWN = { show: true, link: 'http://localhost:5173/signup?ref=ABCD2345' } as const;

/** What a set-up site's owner gets: a visitor on record and the prompt shown. */
async function setUp(page: Page, show = true) {
  await page.route('**/api/staff/visits?limit=1', (route) => route.fulfill({ json: [{}] }));
  await page.route('**/api/staff/share-prompt', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: show ? SHOWN : { show: false } })
      : route.continue(),
  );
}

// The pictures for review (docs/screenshots/share-after-setup/): a 390px phone
// and a desktop, both languages, and On site once dismissed. SCREENSHOTS=1 to refresh.
test('screenshots', async ({ browser }, info) => {
  test.skip(!process.env.SCREENSHOTS || info.project.name !== 'phone-android', 'on request');
  const sizes = {
    phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    desktop: { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
  } as const;
  for (const [device, size] of Object.entries(sizes))
    for (const language of ['en', 'es'] as const) await shoot(browser, device, size, language);
  await shoot(browser, 'phone', sizes.phone, 'en', false);
});

async function shoot(
  browser: Browser,
  device: string,
  size: { viewport: { width: number; height: number }; isMobile: boolean; hasTouch: boolean },
  language: Language,
  show = true,
) {
  const context = await browser.newContext({ ...size, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({
    'x-forwarded-for': `10.252.${device.length}.${language === 'en' ? 1 : 2}${show ? 0 : 1}`,
  });
  await useLanguage(page, 'en');
  await signUpSite(page, `share-shot-${device}-${language}`, 'starter', 'Mesa Foods');
  await useLanguage(page, language);
  await setUp(page, show);
  await page.goto('/app');
  const m = CATALOG[language];
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  if (show) await expect(card(page)).toContainText(m['tellAPlant.text']);
  else await expect(page.getByText(m['tellAPlant.title'])).toHaveCount(0);
  console.log(
    `${device}-${language}${show ? '' : '-dismissed'} scrollWidth=${String(
      await page.evaluate(() => document.documentElement.scrollWidth),
    )} innerWidth=${String(await page.evaluate(() => window.innerWidth))}`,
  );
  await page.screenshot({
    path: `../../docs/screenshots/share-after-setup/${device}-${language}${show ? '' : '-dismissed'}.png`,
    fullPage: true,
  });
  await context.close();
}
