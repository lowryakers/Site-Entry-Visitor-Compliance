// Draft a setup from the paper form (decision 0078), in English and Spanish, on
// every device the suite runs on. The API runs the fake reader (no form leaves
// the machine): pasted text and a made-up photo each become a draft next to
// the original (kept only in the page: the server deletes the form at once);
// the screen asks for a blank form; a visitor type is added only after its
// preview; a draft the Pack check refuses, or a filled-in form, says so; and
// without the key the screens are gone.
// Each screen is checked for WCAG 2.2 AA, sideways scrolling and field edges,
// and saved for review (apps/web/.e2e/screenshots/paper-form-*.png).
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { certificatePhoto, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text);

async function shoot(page: Page, name: string) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({
    path: new URL(`paper-form-${name}.png`, SHOTS).pathname,
    fullPage: true,
  });
}

// The fake's markers (apps/api/src/paper-forms/reader.ts).
const FAKE_INVALID = 'FAKE: INVALID';
const FAKE_FILLED_IN = 'FAKE: FILLED IN';
const FORM = 'Acme Foods visitor sign-in\n1. Stay with your host.\n2. No photos on the floor.';

for (const language of ['en', 'es'] as const) {
  test(`${language}: pasted text → a draft beside it → preview → add one visitor type`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const device = info.project.name;
    await useLanguage(page, 'en');
    await signUpSite(page, `paper-form-${language}-${device}`);
    await useLanguage(page, language);

    await page.goto('/app/setup');
    await page.locator('#types').getByRole('link', { name: m['paperForm.open'] }).click();
    await expect(page.getByRole('heading', { level: 1, name: m['paperForm.title'] })).toBeVisible();
    // Blank forms only, said before anything can be chosen or pasted.
    const blank = page.getByRole('note').filter({ hasText: m['paperForm.blankTitle'] });
    await expect(blank).toContainText(m['paperForm.blankBody']);
    await screenIsSound(page);
    await shoot(page, `start-${language}-${device}`);
    await blank.screenshot({
      path: new URL(`paper-form-blank-${language}-${device}.png`, SHOTS).pathname,
    });

    await page.getByLabel(m['paperForm.paste']).fill(FORM);
    await page.getByRole('button', { name: m['paperForm.draftText'] }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: m['paperForm.draftTitle'] }),
    ).toBeVisible();

    // The draft, next to the original, in the form's own words.
    const visitor = page.getByRole('region', { name: /^Visitor/ });
    await expect(visitor).toBeVisible();
    await expect(page.getByRole('region', { name: m['paperForm.original'] })).toContainText(
      'Stay with your host.',
    );
    await expect(
      visitor.getByText('2. No photos on the floor.', { exact: false }).first(),
    ).toBeVisible();
    await expect(page.getByText(m['paperForm.nativeRead']).first()).toBeVisible();
    await expect(page.getByText(m['paperForm.unsure']).first()).toBeVisible();
    // The server's copy is already gone: the original shows from this page only.
    const deletes = page.getByRole('region', { name: m['paperForm.original'] });
    await expect(deletes).toContainText(m['paperForm.onlyHere'].split('{date}')[0] ?? '');
    await screenIsSound(page);
    await shoot(page, `draft-${language}-${device}`);
    // Reloaded: nothing of the form is left to show, only the draft.
    await page.reload();
    await expect(visitor).toBeVisible();
    await expect(deletes).toContainText(m['paperForm.formDeleted'].split('{date}')[0] ?? '');
    await expect(deletes).not.toContainText('Stay with your host.');

    // Nothing is added before a preview.
    const add = visitor.getByRole('button', {
      name: fill(m['paperForm.approve'], { name: language === 'en' ? 'Visitor' : 'Visitante' }),
    });
    await expect(add).toBeDisabled();
    await visitor.getByRole('button', { name: m['paperForm.preview'] }).click();
    const preview = visitor.getByRole('region', { name: m['paperForm.previewTitle'] });
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: 'Español' }).click();
    await expect(preview.getByText('Visitante', { exact: true })).toBeVisible();
    await expect(add).toBeEnabled();
    await screenIsSound(page);
    await shoot(page, `preview-${language}-${device}`);

    await add.click();
    await expect(
      visitor.getByText(
        fill(m['paperForm.added'], { name: language === 'en' ? 'Visitor' : 'Visitante' }),
      ),
    ).toBeVisible();
    // The contractor is still only a draft; the visitor type is on Setup now.
    await expect(
      page
        .getByRole('region', { name: /^Contractor/ })
        .getByRole('button', { name: m['paperForm.preview'] }),
    ).toBeVisible();
    await visitor.getByRole('link', { name: m['paperForm.edit'] }).click();
    await expect(page).toHaveURL(/\/app\/setup\/types\//);
  });

  test(`${language}: a photo, and a draft the check refuses`, async ({ page }, info) => {
    const m = CATALOG[language];
    const device = info.project.name;
    await useLanguage(page, 'en');
    await signUpSite(page, `paper-photo-${language}-${device}`);
    await useLanguage(page, language);
    await page.goto('/app/setup/from-form');

    // A made-up photo, straight to the file store as every upload.
    await page.getByLabel(m['paperForm.choose']).setInputFiles(certificatePhoto());
    await expect(page.getByRole('region', { name: /^Visitor/ })).toBeVisible();
    const original = page.getByRole('region', { name: m['paperForm.original'] });
    await expect(original.getByRole('img', { name: m['paperForm.photoAlt'] })).toBeVisible();
    await screenIsSound(page);

    await page.getByRole('link', { name: m['paperForm.backToStart'] }).click();
    await expect(page.getByRole('heading', { name: m['paperForm.drafts'] })).toBeVisible();
    await page.getByLabel(m['paperForm.paste']).fill(`${FORM}\n${FAKE_INVALID}`);
    await page.getByRole('button', { name: m['paperForm.draftText'] }).click();
    await expect(page.getByText(m['paperForm.failure.invalid'])).toBeVisible();
    await expect(page.getByRole('button', { name: m['paperForm.preview'] })).toHaveCount(0);
    await screenIsSound(page);
    await shoot(page, `failed-${language}-${device}`);

    // A filled-in copy: deleted, nothing drafted, and the owner told why.
    await page.getByRole('link', { name: m['paperForm.backToStart'] }).click();
    await page.getByLabel(m['paperForm.paste']).fill(`${FORM}\n${FAKE_FILLED_IN}`);
    await page.getByRole('button', { name: m['paperForm.draftText'] }).click();
    await expect(page.getByText(m['paperForm.failure.filled_in'])).toBeVisible();
    await expect(page.getByRole('button', { name: m['paperForm.preview'] })).toHaveCount(0);
    await screenIsSound(page);

    // Deleted now, on the owner's word.
    await page.getByRole('button', { name: m['paperForm.discard'] }).click();
    await expect(page.getByRole('heading', { level: 1, name: m['paperForm.title'] })).toBeVisible();
  });
}

test('key unset: no link on Setup, and the screens are not there', async ({ page }) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await signUpSite(page, 'paper-form-off');
  // The session as a server without ANTHROPIC_API_KEY answers it.
  await page.route('**/api/me', async (route) => {
    const res = await route.fetch();
    const session = (await res.json()) as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...session, paperFormDrafts: false } });
  });
  await page.goto('/app/setup');
  await expect(page.locator('#types')).toBeVisible();
  await expect(page.getByRole('link', { name: m['paperForm.open'] })).toHaveCount(0);
  for (const path of [
    '/app/setup/from-form',
    '/app/setup/from-form/00000000-0000-4000-8000-000000000000',
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: m['staff.notFound'] }), path).toBeVisible();
  }
});
