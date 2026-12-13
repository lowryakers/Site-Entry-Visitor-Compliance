// Records from a site's previous system (decision 0060): an owner keeps the
// visitor log from before Entrisa in Setup, downloads it and deletes it. The
// section is checked for WCAG 2.2 AA, sideways scrolling and field edges, and
// its screenshot is saved for review (apps/web/.e2e/screenshots/).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { staffEn } from '../src/i18n/staff-en.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const CSV = Buffer.from('Name,Company,Signed in\r\nAna Ruiz,Ruiz HVAC,2025-03-02 07:10\r\n');

test('an owner uploads a CSV from the old system, sees it listed, downloads it and deletes it', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `previous-${info.project.name}`);
  await page.goto('/app/setup#previous');
  const section = page.locator('#previous');
  await expect(section.getByRole('heading', { name: staffEn['previous.title'] })).toBeVisible();
  await expect(section.getByText(staffEn['previous.empty'])).toBeVisible();

  // The dates come first; half a range is refused before anything is sent.
  await section.getByLabel(staffEn['previous.from']).fill('2025-01-01');
  await expect(section.getByRole('alert')).toHaveText(staffEn['previous.datesInvalid']);
  await section.getByLabel(staffEn['previous.to']).fill('2025-12-31');
  await expect(section.getByRole('alert')).toHaveCount(0);

  await section.locator('input[type="file"]').setInputFiles({
    name: 'lobbytrack-visitors-2025.csv',
    mimeType: 'text/csv',
    buffer: CSV,
  });
  await expect(section.getByText('lobbytrack-visitors-2025.csv was uploaded.')).toBeVisible();
  const link = section.getByRole('link', { name: 'Download lobbytrack-visitors-2025.csv' });
  await expect(link).toBeVisible();
  await expect(section.getByText(/^Covers Jan 1, 2025 to Dec 31, 2025$/)).toBeVisible();
  await expect(section.getByText(/^Uploaded .+ by .+ · 1 KB$/)).toBeVisible();
  await screenIsSound(page);
  // No field left focused in the screenshots.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await section.scrollIntoViewIfNeeded();
  mkdirSync(SHOTS, { recursive: true });
  await section.screenshot({
    path: new URL(`${info.project.name}-previous-records.png`, SHOTS).pathname,
  });
  if (info.project.name === 'phone-android') {
    // For review: the section at an iPhone's width and at a desktop's.
    for (const [name, width] of [
      ['iphone-width-390', 390],
      ['desktop-1280', 1280],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await section.scrollIntoViewIfNeeded();
      await section.screenshot({
        path: new URL(`previous-records-${name}.png`, SHOTS).pathname,
      });
    }
    // And the audit packet that lists the file, kept as a PDF to look at.
    const packet = await page.request.get(
      '/api/staff/exports/visits.pdf?from=2025-06-01&to=2025-12-31',
    );
    expect(packet.status()).toBe(200);
    writeFileSync(new URL('previous-records-packet.pdf', SHOTS), await packet.body());
  }

  // The download is the same bytes, as a file.
  const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(file.suggestedFilename()).toBe('lobbytrack-visitors-2025.csv');
  expect(readFileSync(await file.path()).equals(CSV)).toBe(true);

  // A file that is not what its name says is refused, with the reason.
  await section.locator('input[type="file"]').setInputFiles({
    name: 'setup.csv',
    mimeType: 'text/csv',
    buffer: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 0x90)]),
  });
  await expect(section.getByText(/Upload a CSV or PDF file/)).toBeVisible();

  // Delete asks first, then the file is gone.
  await section.getByRole('button', { name: 'Delete lobbytrack-visitors-2025.csv' }).click();
  await screenIsSound(page);
  await section.getByRole('button', { name: staffEn['previous.confirmYes'] }).click();
  await expect(section.getByText('lobbytrack-visitors-2025.csv was deleted.')).toBeVisible();
  await expect(section.getByText(staffEn['previous.empty'])).toBeVisible();
});
