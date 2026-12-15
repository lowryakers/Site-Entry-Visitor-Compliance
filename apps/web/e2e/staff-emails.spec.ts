// Staff emails and Help (decision 0085), in English and Spanish, on every
// device the suite runs on: the owner's Emails section on Setup, the red note
// on Hosts and On site when a host alert did not go through, and Help in the
// staff header. Each screen is checked for WCAG 2.2 AA, sideways scrolling and
// field edges, and saved for review (apps/web/.e2e/screenshots/staff-emails-*.png).
//
// Whether an alert went through is the outbox's own result, which the e2e API
// (EMAIL_TRANSPORT=log) never refuses; the API suite proves the note from a real
// refused send (apps/api/test/api/staff-emails.test.ts). Here the API's answer
// is marked, to check what the note looks like and that it reads well.
import { mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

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

for (const language of ['en', 'es'] as const) {
  test(`${language}: the owner's emails, the red notes, and Help`, async ({ page }, info) => {
    const m = CATALOG[language];
    const device = info.project.name;
    await useLanguage(page, 'en');
    const site = await signUpSite(page, `staff-emails-${language}-${device}`);
    await driverArrives(page, site.qrPath, 'Rosa');
    await useLanguage(page, language);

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

    // Hosts: the owner's address, its last alert marked as not through.
    await markAnswer(page, '/api/staff/content', (json) => {
      const content = json as { hosts: { alertFailed: boolean }[] };
      return { ...content, hosts: content.hosts.map((h) => ({ ...h, alertFailed: true })) };
    });
    // Only the hash changes from the page above, so it is loaded again.
    await page.goto('/app/setup#hosts');
    await page.reload();
    const hosts = page.locator('#hosts');
    await expect(hosts.getByText(m['hosts.alertFailed'])).toBeVisible();
    await screenIsSound(page);
    await shoot(page, hosts, `hosts-${language}-${device}`);

    // On site: the visitor whose host was not told.
    await markAnswer(page, '/api/staff/on-site', (json) =>
      (json as object[]).map((v) => ({ ...v, hostName: 'Luz Ortega', hostAlertFailed: true })),
    );
    await page.goto('/app');
    const note = page.getByText(fill(m['onSite.alertFailed'], { host: 'Luz Ortega' }));
    await expect(note).toBeVisible();
    await screenIsSound(page);
    await shoot(page, page.locator('main'), `on-site-${language}-${device}`);

    // Help, after a request the API refused: the email names the site, the
    // page and that refusal's id, and the panel says when a reply comes.
    await page.unrouteAll();
    const refused = page.waitForResponse((r) => r.url().includes('/api/staff/visits/'));
    await page.goto('/app/visits/00000000-0000-4000-8000-000000000000');
    const errorId = ((await (await refused).json()) as { error: { id: string } }).error.id;
    expect(errorId).toMatch(/^[\w-]{4,}$/);
    const help = page.getByRole('button', { name: m['help.button'] });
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
    expect(mail.get('subject')).toContain(`staff-emails-${language}-${device}`);
    expect(mail.get('body')).toContain('/app/visits/00000000-0000-4000-8000-000000000000');
    expect(mail.get('body')).toContain(errorId);
    await screenIsSound(page);
    await shoot(page, page.locator('header'), `help-${language}-${device}`);
    await panel.getByRole('button', { name: m['help.close'] }).click();
    await expect(panel).toHaveCount(0);
    await expect(help).toBeFocused();
  });
}
