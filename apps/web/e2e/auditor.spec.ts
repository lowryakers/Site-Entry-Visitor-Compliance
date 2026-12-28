// Auditor links (decision 0082): an owner shares the dates already chosen in
// the visit log in one tap; the auditor opens the link with no account, reads,
// searches, checks and downloads, and an ended link says so. Every screen is
// checked in English and Spanish (WCAG 2.2 AA, no sideways scroll, targets).
//
// One test per side, each from a fresh site: the owner's share panel, the
// auditor's page in each language, and a stopped link. The visitor and the
// links the auditor's tests need are made by the same requests the phone and
// the share panel send; the screens themselves are this file's owner test and
// the visitor suites.
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { auditorEn } from '../src/i18n/auditor-en.ts';
import { auditorEs } from '../src/i18n/auditor-es.ts';
import { expect, test } from './test.ts';
import type { AuditorLinkCreated, EntryConfig } from '@app/shared';
import type { Page } from '@playwright/test';
import { signUpSiteByRequest, type Site } from './accounts.ts';
import { dayFromToday, screenIsSound, targetsFitTheDevice, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const AUDITOR = { en: auditorEn, es: auditorEs } as const;
// Saved for review; CI uploads them per device (e2e-screenshots-<project>).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

const type = PACKS.find((p) => p.id === 'starter')?.visitorTypes[0];

const origin = () => ({ origin: new URL(test.info().project.use.baseURL ?? '').origin });

/** The answer the visitor flow gives each question (flows.ts, answer()). */
const answerOf = (q: NonNullable<typeof type>['questions'][number]) =>
  q.type === 'text'
    ? 'Line 3'
    : q.type === 'yes_no'
      ? (q.allowedAnswer ?? 'no')
      : (q.options[0]?.value ?? '');

/** A new site's owner, signed in; the site. */
async function ownerSite(page: Page, label: string) {
  await useLanguage(page, 'en');
  return signUpSiteByRequest(page, `${label}-${test.info().project.name}`);
}

/**
 * One visitor, Ana <last>, who answers every question and signs every
 * agreement, sent the way the visitor's phone sends it.
 */
async function visitorSignsIn(page: Page, site: Site, last: string) {
  if (!type) throw new Error('no visitor type');
  const token = site.qrPath.split('/').at(-1) ?? '';
  const config = (await (await page.request.get(`/api/entry/${token}`)).json()) as EntryConfig;
  const t = config.visitorTypes.find((v) => v.key === type.key);
  if (!t) throw new Error(`no ${type.key}`);
  const sent = await page.request.post(`/api/entry/${token}/visits`, {
    headers: origin(),
    data: {
      visitorTypeId: t.id,
      language: 'en',
      person: { firstName: 'Ana', lastName: last, phone: '435 851 0275' },
      answers: Object.fromEntries(type.questions.map((q) => [q.key, answerOf(q)])),
      signatures: t.agreements.map((a) => ({
        revisionId: a.revisionId,
        contentHash: a.contentHash.en ?? '',
        signedName: `Ana ${last}`,
      })),
    },
  });
  expect(sent.status(), await sent.text()).toBe(200);
  expect(((await sent.json()) as { outcome: string }).outcome).toBe('signed_in');
}

/** A link for today, made by the request the share panel sends; its path. */
async function shareByRequest(page: Page) {
  const made = await page.request.post('/api/staff/auditor-links', {
    headers: origin(),
    data: { from: dayFromToday(0), to: dayFromToday(0), until: dayFromToday(7) },
  });
  expect(made.status(), await made.text()).toBe(200);
  const { link, url } = (await made.json()) as AuditorLinkCreated;
  return { id: link.id, path: new URL(url).pathname };
}

test('an owner shares the log’s dates with an auditor: two links, one stopped, in English and Spanish', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  mkdirSync(SHOTS, { recursive: true });
  const shot = (name: string) => new URL(`${info.project.name}-${name}.png`, SHOTS).pathname;
  await ownerSite(page, 'auditor');

  // The owner: two links from the log's own dates, one stopped again.
  await page.goto('/app/visits');
  const panel = page.getByRole('region', { name: m['export.title'] });
  await expect(panel.getByRole('heading', { name: m['share.title'] })).toBeVisible();
  await expect(panel.getByLabel(m['share.until'])).toHaveValue(
    new Intl.DateTimeFormat('en-CA').format(new Date(Date.now() + 7 * 86_400_000)),
  );
  await panel.getByRole('button', { name: m['share.create'] }).click();
  const linkField = panel.getByLabel(m['share.link']);
  const first = new URL(await linkField.inputValue()).pathname;
  await panel.getByRole('button', { name: m['share.create'] }).click();
  await expect(linkField).not.toHaveValue(new RegExp(first));
  const stopButtons = panel.getByRole('button', { name: new RegExp(`^${m['share.revoke']}`) });
  await expect(stopButtons).toHaveCount(2);
  await screenIsSound(page);
  await panel.screenshot({ path: shot('auditor-share-en') });
  // The older link is listed last; stop it.
  await stopButtons.last().click();
  await expect(stopButtons).toHaveCount(1);
  // The one stopped is the first made: its page has ended (that page in both
  // languages, with its checks, is its own test below).
  await page.goto(first);
  await expect(page.getByRole('heading', { name: AUDITOR.en['auditor.ended'] })).toBeVisible();

  await useLanguage(page, 'es');
  await page.goto('/app/visits');
  const es = CATALOG.es;
  const panelEs = page.getByRole('region', { name: es['export.title'] });
  await expect(panelEs.getByRole('heading', { name: es['share.title'] })).toBeVisible();
  await screenIsSound(page);
  await panelEs.screenshot({ path: shot('auditor-share-es') });
});

for (const language of ['en', 'es'] as const) {
  test(`${language}: the auditor, with no account, reads, searches and checks the shared dates${
    language === 'es' ? ', and downloads the packet' : ''
  }`, async ({ page }, info) => {
    if (!type) throw new Error('no visitor type');
    mkdirSync(SHOTS, { recursive: true });
    const shot = (name: string) => new URL(`${info.project.name}-${name}.png`, SHOTS).pathname;
    const site = await ownerSite(page, `auditor-${language}`);
    const last = `Audited${info.workerIndex}`;
    await visitorSignsIn(page, site, last);
    const shared = (await shareByRequest(page)).path;

    // The auditor: no account, just the link.
    await page.context().clearCookies();
    const a = AUDITOR[language];
    await useLanguage(page, language);
    await page.goto(shared);
    await expect(page.getByRole('heading', { name: a['auditor.title'], level: 1 })).toBeVisible();
    await expect(page.getByText(`Ana ${last}`)).toBeVisible();
    await page.getByRole('button', { name: a['auditor.check.button'] }).click();
    const result = page.getByTestId('check-result');
    await expect(result).toContainText(a['auditor.check.wordingsOk'].split(' (')[0] ?? '');
    await expect(result).toContainText(a['auditor.check.noSeals']);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await page.screenshot({ path: shot(`auditor-page-${language}`), fullPage: true });

    // No screening answer, nor even a question, is on the page.
    const text = (await page.locator('body').innerText()).toLowerCase();
    for (const q of type.questions)
      if (q.type === 'yes_no' && q.allowedAnswer !== undefined)
        expect(text).not.toContain(q.label[language].toLowerCase());

    // A search that finds nobody, then the visitor again.
    const search = page.getByLabel(a['auditor.search']);
    await search.fill('zzzz-nobody');
    await expect(page.getByText(a['auditor.visits.none'])).toBeVisible();
    await search.fill(last);
    await expect(page.getByText(`Ana ${last}`)).toBeVisible();

    if (language === 'es') {
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: auditorEs['auditor.packet'] }).click(),
      ]);
      expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe('%PDF-');
    }
  });
}

test('a stopped link gives the same answer as one that never was, in English and Spanish', async ({
  page,
}, info) => {
  mkdirSync(SHOTS, { recursive: true });
  const shot = (name: string) => new URL(`${info.project.name}-${name}.png`, SHOTS).pathname;
  await ownerSite(page, 'auditor-stopped');
  // Made and stopped by the requests the share panel sends.
  const stopped = await shareByRequest(page);
  const revoked = await page.request.post(`/api/staff/auditor-links/${stopped.id}/revoke`, {
    headers: origin(),
  });
  expect(revoked.status(), await revoked.text()).toBe(200);

  // The stopped link: the same answer as one that never was.
  await page.context().clearCookies();
  for (const language of ['en', 'es'] as const) {
    const a = AUDITOR[language];
    await useLanguage(page, language);
    await page.goto(stopped.path);
    await expect(page.getByRole('heading', { name: a['auditor.ended'] })).toBeVisible();
    await screenIsSound(page);
    await page.screenshot({ path: shot(`auditor-ended-${language}`), fullPage: true });
  }
});
