// Staff emails and Help (decision 0085), in English and Spanish, on every
// device the suite runs on: the owner's Emails section on Setup, the red note
// on Hosts and On site when a host alert did not go through, and Help in the
// staff header. Each screen is checked for WCAG 2.2 AA, sideways scrolling and
// field edges, and saved for review (apps/web/.e2e/screenshots/staff-emails-*.png).
//
// Whether an alert went through is the outbox's own result, which the e2e API
// (EMAIL_TRANSPORT=file) never refuses; the API suite proves the note from a real
// refused send (apps/api/test/api/staff-emails.test.ts). Here the API's answer
// is marked, to check what the note looks like and that it reads well.
//
// One test per thing proved. Sign-up and the driver's visit are not these
// tests' subject (signUpSite's and the visitor suites' are): each test sets
// them up with the requests the form and the phone send, so the browser's work
// is the screen under test.
import { mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import type {
  EntryConfig,
  SignInRequest,
  SignInResponse,
  StaffEmailSettingsUpdate,
} from '@app/shared';
import { shownQuestions } from '@app/shared/rules';
import { expect, test } from './test.ts';
import { signUpSiteByRequest, type Site } from './accounts.ts';
import { E2E_PHONE, screenIsSound, staffNav, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text);

async function shoot(page: Page, part: Locator, name: string) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await part.scrollIntoViewIfNeeded();
  mkdirSync(SHOTS, { recursive: true });
  await part.screenshot({ path: new URL(`staff-emails-${name}.png`, SHOTS).pathname });
}

/** The API's answer at `path`, changed by `edit` on its way to the page. */
async function markAnswer(page: Page, path: string, edit: (json: unknown) => unknown) {
  await page.route(`**${path}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: edit(await response.json()) });
  });
}

const origin = () => ({ origin: new URL(test.info().project.use.baseURL ?? '').origin });

/**
 * A driver on site: the sign-in the visitor's phone sends at the site's QR
 * code (the details, answers that let them in, each agreement signed), which
 * driverArrives drives through the screens.
 */
async function driverOnSite(page: Page, site: Site, first: string) {
  const key = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
    (t) => t.key === 'driver',
  )?.key;
  if (!key) throw new Error('starter pack has no driver');
  const token = site.qrPath.split('/').pop() ?? '';
  const config = (await (await page.request.get(`/api/entry/${token}`)).json()) as EntryConfig;
  const type = config.visitorTypes.find((v) => v.key === key);
  if (!type) throw new Error('the site has no driver');
  const answers: Record<string, string> = {};
  for (const q of type.questions)
    if (shownQuestions(type.questions, answers).includes(q))
      answers[q.key] =
        q.type === 'yes_no'
          ? (q.allowedAnswer ?? 'no')
          : q.type === 'choice'
            ? (q.options[0]?.value ?? '')
            : 'Line 3';
  const request: SignInRequest = {
    visitorTypeId: type.id,
    language: 'en',
    person: { firstName: first, lastName: 'Muster', phone: E2E_PHONE },
    answers,
    signatures: type.agreements.map((a) => ({
      revisionId: a.revisionId,
      contentHash: a.contentHash.en ?? '',
      signedName: `${first} Muster`,
    })),
    documents: [],
  };
  const sent = await page.request.post(`/api/entry/${token}/visits`, {
    data: request,
    headers: origin(),
  });
  expect(sent.status(), `the sign-in answered ${await sent.text()}`).toBe(200);
  expect(((await sent.json()) as SignInResponse).outcome).toBe('signed_in');
}

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  /** A new site, signed in as its owner, with a driver on site, in `language`. */
  async function siteWithADriver(page: Page, label: string) {
    await useLanguage(page, 'en');
    const site = await signUpSiteByRequest(page, label);
    await driverOnSite(page, site, 'Rosa');
    await useLanguage(page, language);
    return site;
  }

  test(`${language}: the owner's emails, weekly on, the daily log on and off, saved`, async ({
    page,
  }, info) => {
    const device = info.project.name;
    await siteWithADriver(page, `staff-emails-${language}-${device}`);

    // Setup, Emails: the weekly line on, the daily log off until an address is typed.
    await page.goto('/app/setup#emails');
    const emails = page.locator('#emails');
    await expect(emails.getByRole('heading', { name: m['emails.title'] })).toBeVisible();
    await expect(emails.getByRole('switch', { name: m['emails.weekly'] })).toBeChecked();
    await screenIsSound(page);
    await shoot(page, emails, `setup-off-${language}-${device}`);
    const outside = `gate-${language}-${String(info.workerIndex)}@outside.example.org`;
    await emails.getByLabel(m['emails.dailyTo']).fill(outside);
    await emails.getByRole('button', { name: m['emails.dailyStart'] }).click();
    // The address is shown in full while the log is on.
    await expect(emails.getByText(outside, { exact: true })).toBeVisible();
    await expect(emails.getByText(m['settings.saved'], { exact: true })).toBeVisible();
    await screenIsSound(page);
    await shoot(page, emails, `setup-on-${language}-${device}`);
    await emails.getByRole('switch', { name: m['emails.weekly'] }).click();
    await expect(emails.getByRole('switch', { name: m['emails.weekly'] })).not.toBeChecked();
    await emails.getByRole('button', { name: m['emails.dailyStop'] }).click();
    await expect(emails.getByLabel(m['emails.dailyTo'])).toBeVisible();
    // Saved on the server, not only on screen.
    await page.reload();
    await expect(emails.getByRole('switch', { name: m['emails.weekly'] })).not.toBeChecked();
    await expect(emails.getByLabel(m['emails.dailyTo'])).toHaveValue('');
  });

  test(`${language}: Hosts, the red note when a host's alert did not go through`, async ({
    page,
  }, info) => {
    const device = info.project.name;
    await siteWithADriver(page, `staff-emails-hosts-${language}-${device}`);
    // Setup as the emails test above leaves it: the weekly line off, no daily log
    // (the PUT the Emails section sends).
    const update: StaffEmailSettingsUpdate = { weeklySummary: false, dailyLogTo: null, language };
    const saved = await page.request.put('/api/staff/email-settings', {
      data: update,
      headers: origin(),
    });
    expect(saved.status(), `email settings answered ${await saved.text()}`).toBe(200);

    // Hosts: the owner's address, its last alert marked as not through.
    await markAnswer(page, '/api/staff/content', (json) => {
      const content = json as { hosts: { alertFailed: boolean }[] };
      return { ...content, hosts: content.hosts.map((h) => ({ ...h, alertFailed: true })) };
    });
    await page.goto('/app/setup#hosts');
    const hosts = page.locator('#hosts');
    await expect(hosts.getByText(m['hosts.alertFailed'])).toBeVisible();
    await screenIsSound(page);
    await shoot(page, hosts, `hosts-${language}-${device}`);
  });

  test(`${language}: On site now, the red note on a visitor whose host was not told`, async ({
    page,
  }, info) => {
    const device = info.project.name;
    await siteWithADriver(page, `staff-emails-on-site-${language}-${device}`);

    // On site: the visitor whose host was not told.
    await markAnswer(page, '/api/staff/on-site', (json) =>
      (json as object[]).map((v) => ({ ...v, hostName: 'Luz Ortega', hostAlertFailed: true })),
    );
    await page.goto('/app');
    const note = page.getByText(fill(m['onSite.alertFailed'], { host: 'Luz Ortega' }));
    await expect(note).toBeVisible();
    await screenIsSound(page);
    await shoot(page, page.locator('main'), `on-site-${language}-${device}`);
  });

  test(`${language}: Help after a refused request, the email names the site, page and error`, async ({
    page,
  }, info) => {
    const device = info.project.name;
    const label = `staff-emails-help-${language}-${device}`;
    await siteWithADriver(page, label);

    // Help, after a request the API refused: the email names the site, the
    // page and that refusal's id, and the panel says when a reply comes.
    const refused = page.waitForResponse((r) => r.url().includes('/api/staff/visits/'));
    await page.goto('/app/visits/00000000-0000-4000-8000-000000000000');
    const errorId = ((await (await refused).json()) as { error: { id: string } }).error.id;
    expect(errorId).toMatch(/^[\w-]{4,}$/);
    // Help is beside Sign out, or at 820px and under in the menu. Closing
    // Help puts focus back on what opened it: Help, or the menu's button.
    const help = (await staffNav(page)).getByRole('button', { name: m['help.button'] });
    const menuButton = page.locator('button[aria-controls="staff-menu"]');
    const opener = (await menuButton.isVisible()) ? menuButton : help;
    await expect(help).toHaveAttribute('aria-expanded', 'false');
    await help.click();
    const panel = page.getByRole('region', { name: m['help.title'] });
    await expect(panel.getByText(m['help.replies'])).toBeVisible();
    await expect(panel.getByText(fill(m['help.lastError'], { id: errorId }))).toBeVisible();
    const link = panel.getByRole('link', {
      name: fill(m['help.email'], { email: 'hello@entrisa.com' }),
    });
    const href = (await link.getAttribute('href')) ?? '';
    expect(href.startsWith('mailto:hello@entrisa.com?')).toBe(true);
    const mail = new URLSearchParams(href.slice(href.indexOf('?') + 1));
    expect(mail.get('subject')).toContain(label);
    expect(mail.get('body')).toContain('/app/visits/00000000-0000-4000-8000-000000000000');
    expect(mail.get('body')).toContain(errorId);
    await screenIsSound(page);
    await shoot(page, page.locator('header'), `help-${language}-${device}`);
    await panel.getByRole('button', { name: m['help.close'] }).click();
    await expect(panel).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
}
