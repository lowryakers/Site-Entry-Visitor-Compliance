// A paper day turned into a record (decision 0087), in English and Spanish, on
// every device the suite runs on: an owner adds a photo of the day's paper
// sheet in Setup with its dates and the names on it, and sees it listed. The
// section is checked for WCAG 2.2 AA, sideways scrolling, field edges and
// 44-point targets, before and after, and saved for review
// (apps/web/.e2e/screenshots/<device>-paper-sheets-<language>.png).
import { mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { certificatePhoto, dayFromToday, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text);

/** Every control in the section a person taps: at least 44 by 44 points. */
async function targetsAtLeast44(section: Locator) {
  const small = await section.evaluate((root) =>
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
  // No field left focused in the screenshot.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await part.scrollIntoViewIfNeeded();
  mkdirSync(SHOTS, { recursive: true });
  await part.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname });
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: an owner adds a photo of a paper day's sheet, with its dates and names`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    // Sign-up is not this test's subject: the same request the form sends.
    await signUpSiteByRequest(page, `paper-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await page.goto('/app/setup#paper');
    const section = page.locator('#paper');
    await expect(section.getByRole('heading', { name: m['paper.title'] })).toBeVisible();
    await expect(section.getByText(m['paper.empty'], { exact: true })).toBeVisible();
    // The blank sheet people fill in is one tap away (decision 0072).
    await expect(section.getByRole('link', { name: m['paper.print'] })).toHaveAttribute(
      'href',
      '/api/staff/paper-sheet.pdf',
    );
    // Today unless changed: the common case is one tap and a photo.
    await expect(section.getByLabel(m['paper.from'], { exact: true })).toHaveValue(dayFromToday(0));
    await expect(section.getByLabel(m['paper.to'], { exact: true })).toHaveValue(dayFromToday(0));
    await screenIsSound(page);
    await targetsAtLeast44(section);
    await shoot(page, section, `${info.project.name}-paper-sheets-${language}`);

    // A day still to come is refused before anything is sent.
    await section.getByLabel(m['paper.to'], { exact: true }).fill(dayFromToday(1));
    await expect(section.getByRole('alert')).toHaveText(m['paper.datesFuture']);
    await section.getByLabel(m['paper.to'], { exact: true }).fill(dayFromToday(0));
    await expect(section.getByRole('alert')).toHaveCount(0);

    // The names, optional and last; then the photo, which is sent at once.
    await section
      .getByLabel(m['paper.namesLabel'], { exact: true })
      .fill('Ana Ruiz\n\nJosé Peña\n');
    await section.getByLabel(m['paper.add'], { exact: true }).setInputFiles({
      ...certificatePhoto(),
      name: 'IMG_2041.png',
    });
    await expect(section.getByText(m['paper.added'], { exact: true })).toBeVisible();
    await expect(section.getByText(m['paper.empty'], { exact: true })).toHaveCount(0);
    const list = section.getByRole('list', { name: m['paper.listLabel'] });
    await expect(list.getByText(fill(m['paper.names'], { n: 2 }), { exact: true })).toBeVisible();
    await expect(
      list.getByRole('link', { name: fill(m['paper.download'], { name: 'IMG_2041.png' }) }),
    ).toBeVisible();
    // The names box is cleared for the next sheet; the dates stay.
    await expect(section.getByLabel(m['paper.namesLabel'], { exact: true })).toHaveValue('');
    await screenIsSound(page);
    await targetsAtLeast44(section);
    await shoot(page, section, `${info.project.name}-paper-sheets-added-${language}`);
  });
}

// Decision 0126: a sheet can never be removed (decision 0087), so a send whose
// answer was lost must not make a second one. The first add reaches the server
// and is recorded, but its answer never arrives: "Not saved". Picking the same
// file again resends it with the id made when it was first picked, and the
// server answers with the sheet it has. One sheet is listed, never two.
test('a sheet whose answer was lost, picked again after "Not saved", is still one sheet', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await signUpSiteByRequest(page, `paper-resend-${info.project.name}`);
  await page.goto('/app/setup#paper');
  const section = page.locator('#paper');
  await expect(section.getByText(m['paper.empty'], { exact: true })).toBeVisible();

  const sent: { clientId?: string }[] = [];
  await page.route(
    (url) => url.pathname === '/api/staff/paper-sheets',
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent.push(route.request().postDataJSON() as { clientId?: string });
      if (sent.length > 1) return route.fallback();
      // Recorded by the server; the answer is lost on the way back.
      await route.fetch();
      return route.abort('connectionreset');
    },
  );
  const photo = { ...certificatePhoto(), name: 'IMG_2041.png' };
  const pick = section.getByLabel(m['paper.add'], { exact: true });
  await pick.setInputFiles(photo);
  await expect(section.getByText(m['setup.saveFailed'].split('{')[0] ?? '')).toBeVisible();
  await expect(pick).toBeEnabled();
  await pick.setInputFiles(photo);
  await expect(section.getByText(m['paper.added'], { exact: true })).toBeVisible();

  const list = section.getByRole('list', { name: m['paper.listLabel'] });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  // The server's own list, read again, says the same.
  await page.reload();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  // Because both sends carried the one id made when the file was first picked.
  expect(sent).toHaveLength(2);
  expect(sent[0]?.clientId).toMatch(/^[0-9a-f-]{36}$/);
  expect(sent[1]?.clientId).toBe(sent[0]?.clientId);
});
