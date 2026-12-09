// The optional procedure text (decision 0031): never in the way, easy to copy,
// and a Word file. The ten-minute spec, which never opens it, proves it is not a step.
import { readFile } from 'node:fs/promises';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { expectNoHorizontalScroll } from './support.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

test('the procedure is optional: skipped, the site still goes live; opened, it copies and downloads', async ({
  page,
  context,
  browserName,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `procedure-${info.project.name}`);
  await page.goto('/app');

  // Skippable: a plain link beside the steps, not one of them, and the real
  // steps still work without it.
  const panel = page.getByRole('region', { name: m['start.title'] });
  const link = panel.getByRole('link', { name: m['start.procedureAction'] });
  await expect(link).toBeVisible();
  await expect(
    panel.getByRole('list').getByRole('link', { name: m['start.procedureAction'] }),
  ).toHaveCount(0);
  await expect(panel.getByRole('link', { name: m['start.posterAction'] })).toBeVisible();
  await page.goto(site.qrPath); // a visitor can already sign in; nothing waited for the procedure

  // Opened: filled from the setup, with the placeholders left for the plant.
  await page.goto('/app');
  await link.click();
  await expect(page.getByRole('heading', { level: 1, name: m['procedure.title'] })).toBeVisible();
  const article = page.getByRole('article', { name: m['procedure.title'] });
  await expect(article).toContainText('Site procedure-'); // the organization name signUpSite gave
  await expect(article).toContainText('Plant 1');
  await expect(article).not.toContainText('{{');
  await expect(article.locator('mark').first()).toBeVisible();
  await screenIsSound(page);
  await expectNoHorizontalScroll(page);

  // Copy. Only Chromium lets a test read the clipboard; elsewhere the button's own answer is checked.
  if (browserName === 'chromium')
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: m['procedure.copy'] }).click();
  await expect(page.getByRole('button', { name: m['procedure.copied'] })).toBeVisible();
  if (browserName === 'chromium') {
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain('VISITOR AND CONTRACTOR ENTRY PROCEDURE');
    expect(text).toContain('Plant 1');
    expect(text).not.toMatch(/\{\{|\*\*|^#/m);
  }

  // The Word file.
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: m['procedure.docx'] }).click(),
  ]);
  expect(file.suggestedFilename()).toBe('visitor-and-contractor-entry-procedure.docx');
  expect((await readFile(await file.path())).subarray(0, 2).toString()).toBe('PK');
});

test('Setup lists the procedure, and the screen works in Spanish', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `procedure-es-${info.project.name}`);
  await useLanguage(page, 'es'); // registered last, so it wins on the next page load
  await page.goto('/app/setup');
  await page.getByRole('link', { name: CATALOG.es['setup.procedureOpen'] }).click();
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: CATALOG.es['procedure.title'],
    }),
  ).toBeVisible();
  await screenIsSound(page);
});
