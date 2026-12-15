// Auditor links (decision 0082): an owner shares the dates already chosen in
// the visit log in one tap; the auditor opens the link with no account, reads,
// searches, checks and downloads, and an ended link says so. Every screen is
// checked in English and Spanish (WCAG 2.2 AA, no sideways scroll, targets).
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { auditorEn } from '../src/i18n/auditor-en.ts';
import { auditorEs } from '../src/i18n/auditor-es.ts';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import {
  answerAll,
  fillContact,
  screenIsSound,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const AUDITOR = { en: auditorEn, es: auditorEs } as const;
// Saved for review; CI uploads them per device (e2e-screenshots-<project>).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

test('an owner shares the log’s dates with an auditor, who reads, checks and downloads them', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  mkdirSync(SHOTS, { recursive: true });
  const shot = (name: string) => new URL(`${info.project.name}-${name}.png`, SHOTS).pathname;
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `auditor-${info.project.name}`);
  const type = PACKS.find((p) => p.id === 'starter')?.visitorTypes[0];
  if (!type) throw new Error('no visitor type');

  // One visitor, who answers every question and signs.
  const last = `Audited${info.workerIndex}`;
  await page.goto(site.qrPath);
  await page.getByRole('button', { name: type.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Ana');
  await page.getByLabel(m['details.lastName']).fill(last);
  await fillContact(page, 'en');
  await answerAll(page, type.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < type.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();

  // The owner: two links from the log's own dates, one stopped again.
  await page.goto('/app/visits');
  const panel = page.getByRole('region', { name: m['export.title'] });
  await expect(panel.getByRole('heading', { name: m['share.title'] })).toBeVisible();
  await expect(panel.getByLabel(m['share.until'])).toHaveValue(
    new Intl.DateTimeFormat('en-CA').format(new Date(Date.now() + 7 * 86_400_000)),
  );
  await panel.getByRole('button', { name: m['share.create'] }).click();
  const linkField = panel.getByLabel(m['share.link']);
  const stopped = new URL(await linkField.inputValue()).pathname;
  await panel.getByRole('button', { name: m['share.create'] }).click();
  await expect(linkField).not.toHaveValue(new RegExp(stopped));
  const shared = new URL(await linkField.inputValue()).pathname;
  const stopButtons = panel.getByRole('button', { name: new RegExp(`^${m['share.revoke']}`) });
  await expect(stopButtons).toHaveCount(2);
  await screenIsSound(page);
  await panel.screenshot({ path: shot('auditor-share-en') });
  // The older link is listed last; stop it.
  await stopButtons.last().click();
  await expect(stopButtons).toHaveCount(1);

  await useLanguage(page, 'es');
  await page.goto('/app/visits');
  const es = CATALOG.es;
  const panelEs = page.getByRole('region', { name: es['export.title'] });
  await expect(panelEs.getByRole('heading', { name: es['share.title'] })).toBeVisible();
  await screenIsSound(page);
  await panelEs.screenshot({ path: shot('auditor-share-es') });

  // The auditor: no account, just the link.
  await page.context().clearCookies();
  for (const language of ['en', 'es'] as const) {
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
  }

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: auditorEs['auditor.packet'] }).click(),
  ]);
  expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe('%PDF-');

  // The stopped link: the same answer as one that never was.
  for (const language of ['en', 'es'] as const) {
    const a = AUDITOR[language];
    await useLanguage(page, language);
    await page.goto(stopped);
    await expect(page.getByRole('heading', { name: a['auditor.ended'] })).toBeVisible();
    await screenIsSound(page);
    await page.screenshot({ path: shot(`auditor-ended-${language}`), fullPage: true });
  }
});
