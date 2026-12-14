// An owner hands an auditor the records: from the visit log, in one tap each,
// with the last twelve months already chosen.
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;
// Saved for review; CI uploads them per device (e2e-screenshots-<project>).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

async function download(page: Page, name: string): Promise<Buffer> {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name }).click(),
  ]);
  const path = await file.path();
  return readFile(path);
}

test('an owner downloads the audit packet and the spreadsheets from the log', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `export-${info.project.name}`);
  const type = PACKS.find((p) => p.id === 'starter')?.visitorTypes[0];
  if (!type) throw new Error('no visitor type');

  const last = `Export${info.workerIndex}`;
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

  await page.goto('/app/visits');
  await expect(page.getByRole('heading', { name: m['export.title'] })).toBeVisible();
  await screenIsSound(page);

  const pdf = await download(page, m['export.pdf']);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  const csv = (await download(page, m['export.csv'])).toString('utf8');
  expect(csv).toContain(`Ana,${last}`);
  // The roll calls held in the range, their own spreadsheet (decision 0069).
  const rollCalls = (await download(page, m['export.rollCalls'])).toString('utf8');
  expect(rollCalls).toContain('Roll call started,Started by,Finished,Finished by');
  const panel = page.getByRole('region', { name: m['export.title'] });
  mkdirSync(SHOTS, { recursive: true });
  const shot = (language: string) =>
    new URL(`${info.project.name}-export-panel-${language}.png`, SHOTS).pathname;
  await panel.screenshot({ path: shot('en') });

  // The same panel in Spanish: sound, and its downloads in Spanish.
  const es = CATALOG.es;
  await useLanguage(page, 'es');
  await page.goto('/app/visits');
  await expect(page.getByRole('heading', { name: es['export.title'] })).toBeVisible();
  await screenIsSound(page);
  await page.getByRole('region', { name: es['export.title'] }).screenshot({ path: shot('es') });
  const rollCallsEs = (await download(page, es['export.rollCalls'])).toString('utf8');
  expect(rollCallsEs).toContain('Inicio del pase de lista,Iniciado por');
  await useLanguage(page, 'en');
  await page.goto('/app/visits');

  // A range the server would refuse is never offered as a link.
  await page.getByLabel(m['export.from']).fill('2020-01-01');
  await expect(page.getByRole('alert')).toHaveText(m['export.invalid']);
  await expect(page.getByRole('link', { name: m['export.pdf'] })).toHaveCount(0);
});
