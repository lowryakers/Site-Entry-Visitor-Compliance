// The pictures for review of the daily staff screens' redesign
// (docs/screenshots/app-redesign/b/): every screen at 390px and 1280px in
// English, and On site in Spanish. SCREENSHOTS=1 to refresh; SHOTS_PREFIX
// names the set (before-, after-). Each screen is also checked for axe,
// sideways scroll and field edges as it is shot, in both languages.
import { mkdirSync } from 'node:fs';
import type { Browser, Page } from '@playwright/test';
import type { EntryConfig, Language, VisitSummary } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest, type Site } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const DIR = new URL('../../../docs/screenshots/app-redesign/b/', import.meta.url);
const PREFIX = process.env.SHOTS_PREFIX ?? 'after-';
const SIZES = {
  390: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  1280: { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
} as const;

const PEOPLE = [
  ['Ana', 'López', 'Mesa Freight'],
  ['Marcus', 'Okonkwo-Fitzgerald', 'Bright Line Electrical Contractors'],
  ['Kim', 'Ortega', ''],
] as const;

/** A guest signs in the way the visitor's phone sends it. */
async function signIn(page: Page, site: Site, n: number) {
  const [first, last, company] = PEOPLE[n] ?? PEOPLE[0];
  const token = site.qrPath.split('/').at(-1) ?? '';
  const origin = new URL(page.url()).origin;
  const config = (await (await page.request.get(`/api/entry/${token}`)).json()) as EntryConfig;
  const guest = config.visitorTypes.find((v) => v.key === 'guest');
  if (!guest) throw new Error('no guest');
  const res = await page.request.post(`/api/entry/${token}/visits`, {
    headers: { origin, 'x-forwarded-for': `10.253.${String(n)}.${String(Date.now() % 250)}` },
    data: {
      visitorTypeId: guest.id,
      language: 'en',
      person: { firstName: first, lastName: last, phone: '435 851 0275', company },
      answers: { illness: 'no' },
      signatures: guest.agreements.map((a) => ({
        revisionId: a.revisionId,
        contentHash: a.contentHash.en ?? '',
        signedName: `${first} ${last}`,
      })),
    },
  });
  expect(((await res.json()) as { outcome: string }).outcome).toBe('signed_in');
}

const at = (hour: number, minute = 0) => {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
const booking = (
  n: number,
  kind: 'delivery' | 'pickup' | 'visit',
  status: 'booked' | 'requested' | 'arrived' | 'no_show' | 'canceled',
  company: string,
  extra: Record<string, unknown> = {},
) => ({
  id: `00000000-0000-4000-8000-00000000000${String(n)}`,
  kind,
  status,
  code: `K7Q${String(n)}`,
  startsAt: at(7 + n),
  endsAt: at(8 + n),
  company,
  bookerName: 'Dana Reyes',
  bookerEmail: 'dana@example.com',
  reference: kind === 'visit' ? null : `PO-4471${String(n)}`,
  door: n === 1 ? 2 : null,
  driverName: n === 1 ? 'Luis Navarro' : null,
  driverPhone: n === 1 ? '435 851 0275' : null,
  trailer: n === 1 ? '53-118' : null,
  detailsPending: n !== 1,
  visitId: null,
  files: [],
  pendingFiles: [],
  ...extra,
});

async function shoot(page: Page, name: string, width: 390 | 1280) {
  mkdirSync(DIR, { recursive: true });
  // Fonts and the list's settle wait.
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: new URL(`${PREFIX}${name}-${String(width)}.png`, DIR).pathname,
    fullPage: true,
  });
}

async function owner(browser: Browser, width: 390 | 1280, label: string, language: Language) {
  const context = await browser.newContext({ ...SIZES[width], deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.254.${String(width % 250)}.9` });
  await useLanguage(page, language);
  await page.goto('/');
  const site = await signUpSiteByRequest(page, label, 'starter', 'Mesa Foods');
  return { context, page, site };
}

test('screenshots', async ({ browser }, info) => {
  test.skip(!process.env.SCREENSHOTS || info.project.name !== 'phone-android', 'on request');
  test.setTimeout(600_000);
  const only = process.env.SHOTS_ONLY?.split(',');
  const m = CATALOG.en;

  for (const width of [390, 1280] as const) {
    // A site that is set up: three people on site.
    const { context, page, site } = await owner(browser, width, `shots-b-${String(width)}`, 'en');
    for (let i = 0; i < PEOPLE.length; i++) await signIn(page, site, i);
    const visits = (await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[];
    const first = visits.find((v) => v.visitorName.startsWith('Marcus')) ?? visits[0];
    const want = (name: string) => !only || only.includes(name);

    if (want('onsite')) {
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
      await expect(page.getByText('Marcus Okonkwo-Fitzgerald')).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'onsite', width);
    }
    if (want('onsite-es') && width === 390) {
      await useLanguage(page, 'es');
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: CATALOG.es['onSite.title'] })).toBeVisible();
      await expect(page.getByText('Marcus Okonkwo-Fitzgerald')).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'onsite-es', width);
      await useLanguage(page, 'en');
    }
    if (want('rollcall')) {
      await page.goto('/app/roll-call');
      await expect(page.getByRole('heading', { name: m['rollCall.title'] })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'rollcall-start', width);
      await page.getByRole('button', { name: m['rollCall.begin'] }).click();
      await page.getByRole('button', { name: /Ana López/ }).click();
      await expect(page.getByRole('button', { name: /Ana López/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await screenIsSound(page);
      await shoot(page, 'rollcall-live', width);
      await page.getByRole('button', { name: m['rollCall.finish'] }).click();
      await page.getByRole('button', { name: m['rollCall.finish'] }).last().click();
      await expect(page.getByRole('button', { name: m['rollCall.newCall'] })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'rollcall-finished', width);
    }
    if (want('log')) {
      await page.goto('/app/visits');
      await expect(page.getByRole('heading', { name: m['log.title'] })).toBeVisible();
      await expect(page.getByText('Marcus Okonkwo-Fitzgerald')).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'log', width);
    }
    if (want('visit') && first) {
      await page.goto(`/app/visits/${first.id}`);
      await expect(page.getByRole('heading', { name: first.visitorName })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'visit', width);
    }
    if (want('invites')) {
      await page.goto('/app/invites');
      await expect(page.getByRole('heading', { level: 1, name: m['invites.title'] })).toBeVisible();
      await page.getByLabel(m['invites.name']).fill('Rosa Delgado');
      await page.getByLabel(m['invites.email']).fill('rosa@example.com');
      await page.getByRole('radio', { name: 'Contractor' }).check();
      await page.getByRole('button', { name: m['invites.send'] }).click();
      await expect(page.getByTestId('invite-row')).toHaveCount(1);
      await screenIsSound(page);
      await shoot(page, 'invites', width);
    }
    if (want('qr')) {
      await page.goto('/app/qr');
      await expect(page.getByRole('heading', { name: m['qr.title'] })).toBeVisible();
      await expect(page.locator('#tablet-title')).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'qr', width);
    }
    if (want('poster')) {
      const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
        id: string;
        kind: string;
      }[];
      const qr = points.find((p) => p.kind === 'qr');
      await page.goto(`/app/qr/${qr?.id ?? ''}/poster`);
      await expect(page.getByRole('button', { name: m['poster.print'] })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'poster', width);
    }
    if (want('preview')) {
      const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
        id: string;
        kind: string;
      }[];
      const qr = points.find((p) => p.kind === 'qr');
      await page.goto(`/app/preview/${qr?.id ?? ''}`);
      await expect(page.getByText(m['preview.banner'])).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'preview', width);
    }
    if (want('schedule')) {
      const headers = { origin: new URL(page.url()).origin };
      const current = await page.request.get('/api/staff/schedule/settings');
      const { bookingUrl: _, ...settings } = (await current.json()) as Record<string, unknown>;
      await page.request.put('/api/staff/schedule/settings', {
        data: { ...settings, enabled: true },
        headers,
      });
      await page.route('**/api/staff/schedule', async (route) => {
        const real = (await (await route.fetch()).json()) as Record<string, unknown>;
        await route.fulfill({
          json: {
            ...real,
            doors: 4,
            bookings: [
              booking(1, 'delivery', 'booked', 'Mesa Freight'),
              booking(2, 'pickup', 'requested', 'Bright Line Logistics Cooperative'),
              booking(3, 'visit', 'arrived', 'Western Pump & Valve'),
              booking(4, 'delivery', 'canceled', 'Sierra Cold Chain'),
            ],
          },
        });
      });
      await page.goto('/app/schedule');
      await expect(page.getByRole('heading', { name: m['schedule.title'] })).toBeVisible();
      await expect(page.getByText('Mesa Freight · Dana Reyes')).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'schedule', width);
      await page.unroute('**/api/staff/schedule');
      await page.goto('/app/schedule/poster');
      await expect(page.getByRole('button', { name: m['schedulePoster.print'] })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'schedule-poster', width);
    }
    if (want('help')) {
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
      if (width === 390) {
        await page.locator('[data-staff-menu-button]').click();
        await page.locator('#staff-menu').getByRole('button', { name: m['help.button'] }).click();
        // The menu's 220ms fade is over before anything is read.
        await expect(page.locator('#staff-menu')).toBeHidden();
      } else {
        await page.getByRole('banner').getByRole('button', { name: m['help.button'] }).click();
      }
      await expect(page.locator('#help-panel')).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'help', width);
      await page.getByRole('button', { name: m['feature.button'] }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await screenIsSound(page);
      await page.screenshot({
        path: new URL(`${PREFIX}feature-request-${String(width)}.png`, DIR).pathname,
      });
    }
    if (want('asks')) {
      // The three prompts, one at a time as the server would decide.
      await page.route('**/api/review-ask', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { show: true, url: 'https://g2.example/reviews' } })
          : route.fulfill({ json: { ok: true } }),
      );
      await page.goto('/app');
      await expect(page.getByText(m['reviewAsk.text'])).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'ask-review', width);
      await page.unroute('**/api/review-ask');
      await page.route('**/api/review-ask', (route) => route.fulfill({ json: { show: false } }));
      await page.route('**/api/testimonial-ask', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { show: true, name: 'Sam Lee', company: 'Mesa Foods' } })
          : route.fulfill({ json: { ok: true } }),
      );
      await page.goto('/app');
      await expect(page.getByText(m['testimonial.question'])).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'ask-testimonial', width);
      await page.getByRole('button', { name: m['testimonial.good'], exact: true }).click();
      await expect(page.getByText(m['testimonial.goodTitle'])).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'ask-testimonial-good', width);
      await page.unroute('**/api/testimonial-ask');
      await page.route('**/api/testimonial-ask', (route) =>
        route.fulfill({ json: { show: false } }),
      );
      await page.route('**/api/staff/share-prompt', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { show: true, link: 'http://localhost/signup?ref=ABCD2345' } })
          : route.fulfill({ json: { ok: true } }),
      );
      await page.goto('/app');
      await expect(page.getByText(m['tellAPlant.text'])).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'ask-share', width);
    }
    await context.close();
  }

  // At 320px, in Spanish (the longer strings), with text at 200%: nothing
  // scrolls sideways on any of these screens.
  if (!only || only.includes('narrow')) {
    const context = await browser.newContext({
      viewport: { width: 320, height: 640 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': '10.254.32.9' });
    await useLanguage(page, 'es');
    await page.goto('/');
    const site = await signUpSiteByRequest(page, 'shots-b-320', 'starter', 'Mesa Foods');
    for (let i = 0; i < PEOPLE.length; i++) await signIn(page, site, i);
    const visits = (await (await page.request.get('/api/staff/on-site')).json()) as VisitSummary[];
    const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
      id: string;
      kind: string;
    }[];
    const qr = points.find((p) => p.kind === 'qr')?.id ?? '';
    for (const zoom of ['100%', '200%'])
      for (const path of [
        '/app',
        '/app/roll-call',
        '/app/visits',
        `/app/visits/${visits[0]?.id ?? ''}`,
        '/app/invites',
        '/app/qr',
        `/app/qr/${qr}/poster`,
      ]) {
        await page.goto(path);
        await expect(page.locator('main h1').first()).toBeVisible();
        await page.evaluate((z) => {
          document.documentElement.style.fontSize = z;
        }, zoom);
        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(wide, `${path} at 320px, text ${zoom}`).toBeLessThanOrEqual(0);
      }
    await context.close();
  }

  // Every screen again in Spanish, at 390px: axe, sideways scroll, field edges.
  if (!only || only.includes('es'))
    for (const width of [390, 1280] as const) {
      const es = CATALOG.es;
      const { context, page, site } = await owner(
        browser,
        width,
        `shots-b-es-${String(width)}`,
        'es',
      );
      for (let i = 0; i < PEOPLE.length; i++) await signIn(page, site, i);
      const visits = (await (
        await page.request.get('/api/staff/on-site')
      ).json()) as VisitSummary[];
      const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
        id: string;
        kind: string;
      }[];
      const qr = points.find((p) => p.kind === 'qr')?.id ?? '';
      const headers = { origin: new URL(page.url()).origin };
      const current = await page.request.get('/api/staff/schedule/settings');
      const { bookingUrl: _, ...settings } = (await current.json()) as Record<string, unknown>;
      await page.request.put('/api/staff/schedule/settings', {
        data: { ...settings, enabled: true },
        headers,
      });
      const screens: [string, string][] = [
        ['/app', es['onSite.title']],
        ['/app/roll-call', es['rollCall.title']],
        ['/app/visits', es['log.title']],
        [`/app/visits/${visits[0]?.id ?? ''}`, visits[0]?.visitorName ?? ''],
        ['/app/invites', es['invites.title']],
        ['/app/qr', es['qr.title']],
        ['/app/schedule', es['schedule.title']],
      ];
      for (const [path, heading] of screens) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        await screenIsSound(page);
      }
      await page.goto('/app/roll-call');
      await page.getByRole('button', { name: es['rollCall.begin'] }).click();
      await expect(page.getByRole('button', { name: /Ana López/ })).toBeVisible();
      await screenIsSound(page);
      for (const path of [`/app/qr/${qr}/poster`, '/app/schedule/poster']) {
        await page.goto(path);
        await expect(page.locator('article')).toBeVisible();
        await screenIsSound(page);
      }
      await page.goto(`/app/preview/${qr}`);
      await expect(page.getByText(es['preview.banner'])).toBeVisible();
      await screenIsSound(page);
      await page.route('**/api/staff/share-prompt', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { show: true, link: 'http://localhost/signup?ref=ABCD2345' } })
          : route.fulfill({ json: { ok: true } }),
      );
      await page.route('**/api/testimonial-ask', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { show: true, name: 'Sam Lee', company: 'Mesa Foods' } })
          : route.fulfill({ json: { ok: true } }),
      );
      await page.goto('/app');
      await expect(page.getByText(es['testimonial.question'])).toBeVisible();
      await screenIsSound(page);
      await page.getByRole('button', { name: es['testimonial.good'], exact: true }).click();
      await screenIsSound(page);
      await page.unroute('**/api/testimonial-ask');
      await page.route('**/api/review-ask', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ json: { show: true, url: 'https://g2.example/reviews' } })
          : route.fulfill({ json: { ok: true } }),
      );
      await page.route('**/api/testimonial-ask', (route) =>
        route.fulfill({ json: { show: false } }),
      );
      await page.goto('/app');
      await expect(page.getByText(es['reviewAsk.text'])).toBeVisible();
      await screenIsSound(page);
      await page.unroute('**/api/review-ask');
      await page.route('**/api/review-ask', (route) => route.fulfill({ json: { show: false } }));
      await page.goto('/app');
      await expect(page.getByText(es['tellAPlant.text'])).toBeVisible();
      await screenIsSound(page);
      if (width === 390) {
        await page.locator('[data-staff-menu-button]').click();
        await page.locator('#staff-menu').getByRole('button', { name: es['help.button'] }).click();
        await expect(page.locator('#staff-menu')).toBeHidden();
      } else {
        await page.getByRole('banner').getByRole('button', { name: es['help.button'] }).click();
      }
      await expect(page.locator('#help-panel')).toBeVisible();
      await screenIsSound(page);
      await page.getByRole('button', { name: es['feature.button'] }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await screenIsSound(page);
      await context.close();
      // Getting Started's "Want us to set this up?", in Spanish.
      const fresh = await owner(browser, width, `shots-b-es-new-${String(width)}`, 'es');
      await fresh.page.goto('/app');
      await expect(fresh.page.getByRole('heading', { name: es['setupHelp.title'] })).toBeVisible();
      await screenIsSound(fresh.page);
      await fresh.context.close();
    }

  // A new site, before its first visitor: Getting Started, with "Want us to set this up?".
  if (!only || only.includes('setup-help'))
    for (const width of [390, 1280] as const) {
      const { context, page } = await owner(browser, width, `shots-b-new-${String(width)}`, 'en');
      await page.goto('/app');
      await expect(page.getByRole('heading', { name: m['setupHelp.title'] })).toBeVisible();
      await screenIsSound(page);
      await shoot(page, 'setup-help', width);
      await context.close();
    }
});
