// Reading the names on a paper sheet (decision 0110), on every device the
// suite runs on, against the fake reader (no sheet leaves the machine): an
// owner adds a sheet, asks for its names to be read, checks them beside the
// sheet (one field could not be read: blank and marked, never guessed),
// fixes it, confirms, and finds the rows with the search inside Paper sheets.
// Then the feature off, and a reading that comes back with nothing to check.
// Each screen is checked for WCAG 2.2 AA, sideways scrolling (also at 320 px),
// field edges and 44-point targets, and saved for review
// (apps/web/.e2e/screenshots/<device>-paper-scan-*.png). The audit packet is
// saved too (.e2e/paper-scan-packet-<device>.pdf), for its appendix page.
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import type { ScannedRowInput, ScannedRowsConfirm, SheetReadingResult } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { certificatePhoto, dayFromToday, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text);

/** Every control a person taps: at least 44 by 44 points. */
async function targetsAtLeast44(part: Locator) {
  const small = await part.evaluate((root) =>
    [
      ...root.querySelectorAll(
        'a, button, input:not([type=file]), textarea, label:has(input[type=file])',
      ),
    ]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        const b = el.getBoundingClientRect();
        return { label: (el.textContent || el.id).trim(), width: b.width, height: b.height };
      })
      .filter((b) => b.width < 43.5 || b.height < 43.5),
  );
  expect(small).toEqual([]);
}

async function shoot(page: Page, part: Locator, name: string) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await part.scrollIntoViewIfNeeded();
  mkdirSync(SHOTS, { recursive: true });
  await part.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname });
}

/** No sideways scroll at a phone's narrowest width either. */
async function fitsAt320(page: Page) {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 320, height: size?.height ?? 700 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);
  if (size) await page.setViewportSize(size);
}

/** A site with one paper sheet for today, added in Setup; the section, ready. */
async function siteWithSheet(page: Page, name: string, language: 'en' | 'es') {
  const m = CATALOG[language];
  await useLanguage(page, 'en');
  await signUpSiteByRequest(page, name);
  await useLanguage(page, language);
  await page.goto('/app/setup#paper');
  const section = page.locator('#paper');
  await expect(section.getByRole('heading', { name: m['paper.title'] })).toBeVisible();
  await section.getByLabel(m['paper.add'], { exact: true }).setInputFiles({
    ...certificatePhoto(),
    name: 'IMG_2041.png',
  });
  await expect(section.getByText(m['paper.added'], { exact: true })).toBeVisible();
  return section;
}

/** One tap reads the sheet and opens it beside what was read; the two halves. */
async function readSheet(page: Page, section: Locator, language: 'en' | 'es') {
  const m = CATALOG[language];
  await section.getByRole('button', { name: m['paper.read'] }).click();
  await expect(page).toHaveURL(/\/app\/setup\/paper-sheets\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: m['scan.title'] })).toBeVisible();
  return {
    sheet: page.getByRole('region', { name: m['scan.sheet'] }),
    rows: page.getByRole('region', { name: m['scan.rows'] }),
  };
}

/**
 * The sheet read and its rows confirmed by the same requests the check screen
 * sends: the unclear company filled in from the sheet, and the row the reading
 * missed added (Ana Ruiz, José Peña of Peña Electric, Lee Park).
 */
async function confirmByRequest(page: Page) {
  const headers = { origin: new URL(test.info().project.use.baseURL ?? '').origin };
  const sheets = (await (await page.request.get('/api/staff/paper-sheets')).json()) as {
    id: string;
  }[];
  const sheetId = sheets[0]?.id;
  if (!sheetId || sheets.length !== 1) throw new Error(`sheets: ${String(sheets.length)}`);
  const read = await page.request.post(`/api/staff/paper-sheets/${sheetId}/reading`, { headers });
  expect(read.status(), await read.text()).toBe(200);
  const result = (await read.json()) as SheetReadingResult;
  if (result.status !== 'read') throw new Error(`reading: ${result.status}`);
  const today = dayFromToday(0);
  const rows: ScannedRowInput[] = result.reading.rows.map((r) => ({
    date: r.date.value ?? today,
    visitorName: r.visitorName.value ?? '',
    company: r.company.value ?? (r.company.state === 'unclear' ? 'Peña Electric' : null),
    host: r.host.value,
    timeIn: r.timeIn.value,
    timeOut: r.timeOut.value,
  }));
  expect(rows.map((r) => r.visitorName)).toEqual(['Ana Ruiz', 'José Peña']);
  rows.push({ date: today, visitorName: 'Lee Park' });
  const confirmed = await page.request.post(`/api/staff/paper-sheets/${sheetId}/rows`, {
    headers,
    data: { readingId: result.reading.id, rows } satisfies ScannedRowsConfirm,
  });
  expect(confirmed.status(), await confirmed.text()).toBe(200);
}

// One test per screen, each from a fresh site with one sheet: the check screen
// as read, confirming it, and the search inside Paper sheets afterwards.
for (const language of ['en', 'es'] as const) {
  test(`${language}: an owner reads a paper sheet's names and checks them beside the sheet`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const device = info.project.name;
    const section = await siteWithSheet(page, `paper-scan-${language}-${device}`, language);
    const { sheet, rows } = await readSheet(page, section, language);
    await expect(sheet.getByRole('img', { name: m['scan.sheetAlt'] })).toBeVisible();
    await expect(rows.getByText(m['scan.check'], { exact: true })).toBeVisible();

    // Two rows. The second's company could not be read: blank and marked, its guess dropped.
    const row1 = rows.getByRole('group', { name: fill(m['scan.row'], { n: 1 }) });
    const row2 = rows.getByRole('group', { name: fill(m['scan.row'], { n: 2 }) });
    await expect(row1.getByLabel(m['scan.name'], { exact: true })).toHaveValue('Ana Ruiz');
    await expect(row1.getByLabel(m['scan.company'], { exact: true })).toHaveValue('Ruiz Hauling');
    await expect(row1.getByLabel(m['scan.timeIn'], { exact: true })).toHaveValue('8:15');
    // A one-day sheet's day fills the date the sheet left blank.
    await expect(row1.getByLabel(m['scan.date'], { exact: true })).toHaveValue(dayFromToday(0));
    await expect(row2.getByLabel(m['scan.name'], { exact: true })).toHaveValue('José Peña');
    const unclear = row2.getByLabel(m['scan.company'], { exact: true });
    await expect(unclear).toHaveValue('');
    await expect(unclear).toHaveAccessibleDescription(m['scan.unclear']);
    await expect(rows.getByText(m['scan.unclear'], { exact: false })).toHaveCount(1);
    // Neither the model's guess nor the screening column it returned is anywhere.
    await expect(page.getByText('Pena Electric')).toHaveCount(0);
    await expect(page.locator('input[value="no"]')).toHaveCount(0);

    // Beside each other on a wide screen; stacked on a phone, the sheet first.
    const a = await sheet.boundingBox();
    const b = await rows.boundingBox();
    if (!a || !b) throw new Error('not laid out');
    if ((page.viewportSize()?.width ?? 0) >= 1024) expect(a.x + a.width).toBeLessThanOrEqual(b.x);
    else expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
    await screenIsSound(page);
    await targetsAtLeast44(page.locator('main'));
    await fitsAt320(page);
    await shoot(page, page.locator('main'), `${device}-paper-scan-check-${language}`);
    if (device === 'phone-android' && language === 'en') {
      // The same screen on a desktop, for review.
      const phone = page.viewportSize();
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect
        .poll(async () => {
          const s = await sheet.boundingBox();
          const r = await rows.boundingBox();
          return s && r ? s.x + s.width <= r.x : false;
        })
        .toBe(true);
      await screenIsSound(page);
      await shoot(page, page.locator('main'), `desktop-paper-scan-check-${language}`);
      if (phone) await page.setViewportSize(phone);
    }
  });

  test(`${language}: an owner fixes what was read, confirms it, and is back in Paper sheets`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const device = info.project.name;
    const section = await siteWithSheet(page, `paper-confirm-${language}-${device}`, language);
    const { rows } = await readSheet(page, section, language);
    const row2 = rows.getByRole('group', { name: fill(m['scan.row'], { n: 2 }) });
    const unclear = row2.getByLabel(m['scan.company'], { exact: true });
    // Nothing is kept until confirmed: a name left out is caught first.
    await row2.getByLabel(m['scan.name'], { exact: true }).fill('');
    await rows.getByRole('button', { name: m['scan.confirm'] }).click();
    await expect(rows.getByRole('alert')).toHaveText(fill(m['scan.needName'], { n: 2 }));
    await row2.getByLabel(m['scan.name'], { exact: true }).fill('José Peña');
    await unclear.fill('Peña Electric');
    // The mark goes once the field is filled in from the sheet.
    await expect(unclear).not.toHaveAccessibleDescription(m['scan.unclear']);
    // A row the sheet has that the reading missed.
    await rows.getByRole('button', { name: m['scan.addRow'] }).click();
    const row3 = rows.getByRole('group', { name: fill(m['scan.row'], { n: 3 }) });
    await expect(row3.getByLabel(m['scan.name'], { exact: true })).toBeFocused();
    await row3.getByLabel(m['scan.name'], { exact: true }).fill('Lee Park');
    await rows.getByRole('button', { name: m['scan.confirm'] }).click();

    // Confirmed, and labelled for what it is.
    await expect(page.getByText(m['scan.confirmed'], { exact: true })).toBeVisible();
    await expect(rows.getByText(m['scan.label'], { exact: true })).toBeVisible();
    const confirmed = rows.getByRole('list', { name: m['scan.listLabel'] });
    await expect(confirmed.getByRole('listitem')).toHaveCount(3);
    await expect(confirmed.getByText('José Peña', { exact: true })).toBeVisible();
    await expect(confirmed.getByText(/Peña Electric/)).toBeVisible();
    await screenIsSound(page);
    await targetsAtLeast44(page.locator('main'));
    await shoot(page, rows, `${device}-paper-scan-confirmed-${language}`);

    // Back in Paper sheets: the count (the search inside it is the next test).
    await page.getByRole('link', { name: m['scan.back'] }).click();
    await expect(
      section.getByText(fill(m['paper.scannedMany'], { n: 3 }), { exact: true }),
    ).toBeVisible();
  });

  test(`${language}: an owner finds confirmed names with the search inside Paper sheets`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const device = info.project.name;
    const section = await siteWithSheet(page, `paper-search-${language}-${device}`, language);
    await confirmByRequest(page);
    await page.reload();
    await expect(
      section.getByText(fill(m['paper.scannedMany'], { n: 3 }), { exact: true }),
    ).toBeVisible();
    const search = section.getByRole('search', { name: m['paper.searchLabel'] });
    await search.getByLabel(m['paper.searchLabel'], { exact: true }).fill('peña');
    await search.getByRole('button', { name: m['paper.searchButton'] }).click();
    const found = search.getByRole('list', { name: m['paper.searchResults'] });
    await expect(found.getByRole('listitem')).toHaveCount(1);
    await expect(found.getByText('José Peña', { exact: true })).toBeVisible();
    await expect(found.getByText(m['scan.label'], { exact: true })).toBeVisible();
    await search.getByLabel(m['paper.searchLabel'], { exact: true }).fill('Nobody Here');
    await search.getByRole('button', { name: m['paper.searchButton'] }).click();
    await expect(search.getByText(m['paper.searchNone'], { exact: true })).toBeVisible();
    await search.getByLabel(m['paper.searchLabel'], { exact: true }).fill('Ruiz');
    await search.getByRole('button', { name: m['paper.searchButton'] }).click();
    await expect(found.getByRole('listitem')).toHaveCount(1);
    await screenIsSound(page);
    await targetsAtLeast44(section);
    await fitsAt320(page);
    await shoot(page, section, `${device}-paper-scan-list-${language}`);

    // Never in the visit log or its search.
    const log = await page.request.get('/api/staff/visits?q=Ruiz');
    expect(await log.text()).not.toContain('Ana Ruiz');

    if (language === 'en') {
      // The audit packet, kept for its appendix page (rendered for review).
      const pdf = await page.request.get(
        `/api/staff/exports/visits.pdf?${new URLSearchParams({
          from: dayFromToday(-1),
          to: dayFromToday(0),
          language,
        }).toString()}`,
      );
      expect(pdf.status()).toBe(200);
      writeFileSync(
        new URL(`../.e2e/paper-scan-packet-${device}.pdf`, import.meta.url),
        await pdf.body(),
      );
    }
  });
}

test('with AI reading off, Paper sheets is as it was: no reading, no search', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  // As a server without the key answers.
  await page.route('**/api/me', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...body, aiReading: false } });
  });
  const section = await siteWithSheet(page, `paper-scan-off-${info.project.name}`, 'en');
  await expect(section.getByRole('listitem')).toHaveCount(1);
  await expect(section.getByRole('button', { name: m['paper.read'] })).toHaveCount(0);
  await expect(section.getByRole('search')).toHaveCount(0);
  await screenIsSound(page);
});

test('a reading with nothing to check leaves the sheet as it is, said plainly', async ({
  page,
}, info) => {
  const m = CATALOG.es;
  // Failed, slow, refused or over a cap: the server answers the same "manual".
  await page.route('**/api/staff/paper-sheets/*/reading', (route) =>
    route.fulfill({ json: { status: 'manual' } }),
  );
  const section = await siteWithSheet(page, `paper-scan-manual-${info.project.name}`, 'es');
  await section.getByRole('button', { name: m['paper.read'] }).click();
  await expect(section.getByText(m['paper.readManual'], { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/setup#paper$/);
  await expect(section.getByText(m['paper.noNames'], { exact: true })).toBeVisible();
  await screenIsSound(page);
});
