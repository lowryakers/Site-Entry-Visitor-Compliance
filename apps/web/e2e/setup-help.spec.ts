// Setup help (decision 0074), in English and Spanish, on every device the suite
// runs on: "Add a list" for hosts and the team, inviting Entrisa as helper,
// "Want us to set this up?" on "Your site is ready", and several previous-system
// files at once with a progress bar. Each screen is checked for WCAG 2.2 AA,
// sideways scrolling and field edges, and saved for review
// (apps/web/.e2e/screenshots/setup-help-*.png).
import { mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite, signUpSiteByRequest } from './accounts.ts';
import { certificatePhoto, screenIsSound, useLanguage } from './flows.ts';
import { subjectsTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text);

async function shoot(page: Page, part: Locator, name: string) {
  // No field left focused in the screenshot.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await part.scrollIntoViewIfNeeded();
  mkdirSync(SHOTS, { recursive: true });
  await part.screenshot({ path: new URL(`setup-help-${name}.png`, SHOTS).pathname });
}

/**
 * Adds a list the way "Add a list" does (POST with add: true), for tests whose
 * subject comes after it; the list itself is the subject of the tests above.
 */
async function addListByRequest(page: Page, to: 'hosts' | 'team', csv: string) {
  const headers = { origin: new URL(test.info().project.use.baseURL ?? '').origin };
  const sent = await page.request.post(`/api/staff/${to}/list`, {
    data: { csv, language: 'en', add: true },
    headers,
  });
  expect(sent.status(), `${to} list answered ${await sent.text()}`).toBe(200);
  const { list } = (await sent.json()) as { list: { added: number } };
  expect(list.added, `${to} list added`).toBe(csv.split('\n').length - 1);
}

for (const language of ['en', 'es'] as const) {
  // Sign-up is not these tests' subject (it is signUpSite's): each signs up
  // with the same request the form sends, and sets up through the server
  // whatever came before its subject, so the browser's work is the subject.
  const tagOf = (info: { workerIndex: number }) =>
    `${language}${String(info.workerIndex)}${Date.now().toString(36)}`;

  test(`${language}: Setup, opened plainly and at a section, is sound`, async ({ page }, info) => {
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    await signUpSiteByRequest(page, `setup-help-open-${language}-${info.project.name}`);
    await useLanguage(page, language);
    // Setup opened plainly, then at a section: neither scrolls sideways.
    await page.goto('/app/setup');
    await expect(
      page.locator('#hosts').getByRole('button', { name: m['list.open'], exact: true }),
    ).toBeVisible();
    await screenIsSound(page);
    await page.goto('/app/setup#hosts');
    // Setup itself, before anything here is opened.
    await expect(
      page.locator('#hosts').getByRole('button', { name: m['list.open'], exact: true }),
    ).toBeVisible();
    await screenIsSound(page);
  });

  test(`${language}: hosts from a list, bad rows named, the rest added in one tap`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const tag = tagOf(info);
    await useLanguage(page, 'en');
    await signUpSiteByRequest(page, `setup-help-hosts-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await page.goto('/app/setup#hosts');

    // A pasted list, one row named as bad and why, the rest added in one tap.
    const hosts = page.locator('#hosts');
    await hosts.getByRole('button', { name: m['list.open'], exact: true }).click();
    await hosts
      .getByLabel(m['list.paste'], { exact: true })
      .fill(
        [
          'name,email,language',
          `Ana Ruiz,ana-${tag}@example.com,es`,
          `Bo Chen,bo-${tag}@example.com,en`,
          `,nobody-${tag}@example.com,en`,
          `Dee Fox,dee-${tag}@example.com,fr`,
        ].join('\n'),
      );
    const table = hosts.getByRole('table', { name: m['list.caption'], exact: true });
    await expect(table).toBeVisible();
    await expect(table.getByText(m['list.problem.name_missing'], { exact: true })).toBeVisible();
    await expect(
      table.getByText(m['list.problem.language_invalid'], { exact: true }),
    ).toBeVisible();
    await expect(
      hosts.getByText(fill(m['list.summary'], { good: 2, bad: 2 }), { exact: true }),
    ).toBeVisible();
    await screenIsSound(page);
    await shoot(page, hosts, `hosts-${language}-${info.project.name}`);
    await hosts.getByRole('button', { name: fill(m['list.add'], { n: 2 }), exact: true }).click();
    await expect(hosts.getByText(fill(m['list.added'], { n: 2 }), { exact: true })).toBeVisible();
    // Each added host's row: its address, and the language its row gave.
    await expect(
      hosts.getByText(`ana-${tag}@example.com · ${m['visit.language.es']}`, { exact: true }),
    ).toBeVisible();
    await expect(
      hosts.getByText(`bo-${tag}@example.com · ${m['visit.language.en']}`, { exact: true }),
    ).toBeVisible();
  });

  test(`${language}: team from a list, each person invited as staff`, async ({ page }, info) => {
    const m = CATALOG[language];
    const tag = tagOf(info);
    await useLanguage(page, 'en');
    await signUpSiteByRequest(page, `setup-help-team-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await page.goto('/app/setup#team');

    // Pasted from a spreadsheet (tabs), no header row.
    const team = page.locator('#team');
    await team.getByRole('button', { name: m['list.open'], exact: true }).click();
    await team
      .getByLabel(m['list.paste'], { exact: true })
      .fill(`Cy Diaz\tcy-${tag}@example.com\ten\nEve Ng\teve-${tag}@example.com\tes`);
    await expect(
      team.getByText(fill(m['list.summary'], { good: 2, bad: 0 }), { exact: true }),
    ).toBeVisible();
    await team.getByRole('button', { name: fill(m['list.add'], { n: 2 }), exact: true }).click();
    await expect(
      team.getByText(`cy-${tag}@example.com · ${m['team.invited']}`, { exact: true }),
    ).toBeVisible();
    await expect(
      team.getByText(`eve-${tag}@example.com · ${m['team.invited']}`, { exact: true }),
    ).toBeVisible();
    // The screen with the list's "added" notice and the invited rows (the
    // helper test below sets its team up through the server, without the notice).
    await expect(team.getByText(fill(m['list.added'], { n: 2 }), { exact: true })).toBeVisible();
    await screenIsSound(page);
  });

  test(`${language}: Entrisa as helper, one tap, its row says when access ends`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const tag = tagOf(info);
    await useLanguage(page, 'en');
    await signUpSiteByRequest(page, `setup-help-helper-${language}-${info.project.name}`);
    // The screen as the lists above leave it: two hosts, two invited staff.
    await addListByRequest(
      page,
      'hosts',
      `name,email,language\nAna Ruiz,ana-${tag}@example.com,es\nBo Chen,bo-${tag}@example.com,en`,
    );
    await addListByRequest(
      page,
      'team',
      `name,email,language\nCy Diaz,cy-${tag}@example.com,en\nEve Ng,eve-${tag}@example.com,es`,
    );
    await useLanguage(page, language);
    await page.goto('/app/setup#team');

    // The owner's one tap; its row says when its access ends.
    const team = page.locator('#team');
    await expect(
      team.getByText(`cy-${tag}@example.com · ${m['team.invited']}`, { exact: true }),
    ).toBeVisible();
    await team.getByRole('button', { name: m['helper.invite'], exact: true }).click();
    const ends = new RegExp(`^${m['helper.until'].replace('{date}', '.+')}$`);
    await expect(team.getByText(ends)).toBeVisible();
    await expect(team.getByRole('button', { name: m['helper.invite'] })).toHaveCount(0);
    await screenIsSound(page);
    await shoot(page, team, `team-${language}-${info.project.name}`);
  });

  test(`${language}: "Want us to set this up?" sends the form to Entrisa`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    const label = `setup-form-${language}-${info.project.name}`;
    await signUpSite(page, label);
    await useLanguage(page, language);
    await page.goto('/app/');
    const start = page.getByRole('region', { name: m['start.title'] });
    await expect(start).toBeVisible();
    const offer = start.getByRole('heading', { name: m['setupHelp.title'] });
    await expect(offer).toBeVisible();
    await screenIsSound(page);
    const before = subjectsTo('hello@entrisa.com').length;

    // One tap picks the file; it goes straight to the file store, then to Entrisa.
    await start.getByLabel(m['setupHelp.choose']).setInputFiles({
      ...certificatePhoto(),
      name: 'our-sign-in-form.jpg',
    });
    await expect(start.getByText(m['setupHelp.sent'])).toBeVisible();
    const link = start.getByRole('link', {
      name: fill(m['setupHelp.download'], { name: 'our-sign-in-form.jpg' }),
    });
    await expect(link).toBeVisible();
    await screenIsSound(page);
    await shoot(page, start, `form-${language}-${info.project.name}`);
    await expect
      .poll(() => subjectsTo('hello@entrisa.com').slice(before))
      .toContain(`Site ${label} asked for setup help`);

    // Owners and admins find it again on Setup, under the team.
    await page.goto('/app/setup#team');
    await expect(
      page.locator('#team').getByRole('heading', { name: m['setupHelp.formsTitle'] }),
    ).toBeVisible();
  });

  test(`${language}: several previous-system files at once, with a progress bar`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    await signUpSite(page, `previous-many-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await page.goto('/app/setup#previous');
    const section = page.locator('#previous');

    // The first file is held until the bar has been seen and checked.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    await page.route('**/api/staff/previous-records?*', async (route) => {
      if (first) {
        first = false;
        await held;
      }
      await route.continue();
    });

    const csv = (n: number) => ({
      name: `old-log-${String(n)}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(`Name,Signed in\r\nVisitor ${String(n)},2025-0${String(n)}-02 07:10\r\n`),
    });
    await section.locator('input[type="file"]').setInputFiles([csv(1), csv(2), csv(3)]);
    const bar = section.getByRole('progressbar', {
      name: fill(m['previous.progress'], { n: 1, total: 3 }),
    });
    await expect(bar).toBeVisible();
    await screenIsSound(page);
    await shoot(page, section, `previous-${language}-${info.project.name}`);
    release();

    await expect(section.getByText(fill(m['previous.uploadedMany'], { n: 3 }))).toBeVisible();
    await expect(section.getByRole('progressbar')).toHaveCount(0);
    for (const n of [1, 2, 3])
      await expect(
        section.getByRole('link', { name: fill(m['previous.download'], { name: csv(n).name }) }),
      ).toBeVisible();
  });
}
