// Setup, Integrations (decision 0077): an owner saves a webhook address, sees
// its signing secret once, and stops sending. Refusals are explained. Checked
// in English and Spanish for WCAG 2.2 AA, sideways scrolling and field edges;
// screenshots are saved for review (apps/web/.e2e/screenshots/).
//
// No request leaves the machine: the address saved is an IP literal (no DNS
// lookup), no visitor signs in at this site, and the address is removed at
// the end of every test that saves it, so nothing is ever delivered.
import { mkdirSync } from 'node:fs';
import type { Language } from '@app/shared/locale';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { expectNoHorizontalScroll } from './support.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
// A public address that is never contacted (see above).
const ADDRESS = 'https://1.1.1.1/hooks/entrisa';

/** A new site's owner, signed in, in the language under test. */
async function ownerIn(page: Page, language: Language, label: string) {
  await useLanguage(page, 'en');
  // Sign-up is not this test's subject: the same request the form sends.
  await signUpSiteByRequest(page, `${label}-${language}-${test.info().project.name}`);
  await useLanguage(page, language); // registered last, so it wins on the next page load
}

/** The page's own origin, sent with a staff request as the browser would. */
const origin = () => ({ origin: new URL(test.info().project.use.baseURL ?? '').origin });

/** Setup opened straight at Integrations; the section. */
async function openIntegrations(page: Page, language: Language) {
  await page.goto('/app/setup#integrations');
  const section = page.locator('#integrations');
  await expect(
    section.getByRole('heading', { name: CATALOG[language]['integrations.title'] }),
  ).toBeVisible();
  return section;
}

// One test per state, each from a fresh site: nothing saved (and the addresses
// refused there), saved with its secret shown once, and stopped.
for (const language of ['en', 'es'] as const satisfies readonly Language[]) {
  test(`an owner sets up the sign-in webhook: nothing saved, wrong addresses refused (${language})`, async ({
    page,
  }) => {
    const m = CATALOG[language];
    await ownerIn(page, language, 'hook');
    // Setup as a whole first, then opened straight at the section.
    await page.goto('/app/setup');
    await expect(page.locator('#integrations h2')).toBeVisible();
    await expectNoHorizontalScroll(page);
    const section = await openIntegrations(page, language);
    const field = section.getByLabel(m['integrations.address']);
    await expect(field).toHaveValue('');
    const save = section.getByRole('button', { name: m['integrations.save'] });
    await expect(save).toBeDisabled();
    await screenIsSound(page);

    // Refused, with the reason in the owner's language.
    await field.fill('http://hooks.example.com/in');
    await save.click();
    await expect(section.getByRole('alert')).toHaveText(m['integrations.refused.not_https']);
    await field.fill('https://192.168.1.20/in');
    await save.click();
    await expect(section.getByRole('alert')).toHaveText(m['integrations.refused.private_address']);
    await screenIsSound(page);
  });

  test(`an owner sets up the sign-in webhook: saved, its secret shown once (${language})`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    await ownerIn(page, language, 'hook-save');
    const section = await openIntegrations(page, language);
    const field = section.getByLabel(m['integrations.address']);
    const save = section.getByRole('button', { name: m['integrations.save'] });

    // Saved: the secret, once.
    await field.fill(ADDRESS);
    await save.click();
    await expect(
      section.getByRole('heading', { name: m['integrations.secretTitle'] }),
    ).toBeVisible();
    const secret = (await section.locator('code').textContent()) ?? '';
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    await expect(section.getByText(m['integrations.none'])).toBeVisible();
    await expect(section.getByRole('button', { name: m['integrations.saveNew'] })).toBeVisible();
    await screenIsSound(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    mkdirSync(SHOTS, { recursive: true });
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({
      path: new URL(`${info.project.name}-integrations-${language}.png`, SHOTS).pathname,
    });

    // The help is there when wanted.
    await section.getByText(m['integrations.verifyTitle']).click();
    await expect(section.getByText(m['integrations.verify2'])).toBeVisible();
    await screenIsSound(page);

    // Gone once dismissed, and never shown again, even after a reload.
    await section.getByRole('button', { name: m['integrations.done'] }).click();
    await expect(section.locator('code')).toHaveCount(0);
    await page.reload();
    await expect(section.getByLabel(m['integrations.address'])).toHaveValue(ADDRESS);
    await expect(section.getByText(m['integrations.none'])).toBeVisible();
    expect(await page.content()).not.toContain(secret);
    // Removed, so nothing is ever delivered (stopping from the page is the next test).
    const removed = await page.request.delete('/api/staff/webhook', { headers: origin() });
    expect(removed.status(), await removed.text()).toBe(200);
  });

  test(`an owner sets up the sign-in webhook: stop sending (${language})`, async ({ page }) => {
    const m = CATALOG[language];
    await ownerIn(page, language, 'hook-stop');
    // Saved already, by the same request the Save button sends.
    const saved = await page.request.post('/api/staff/webhook', {
      data: { url: ADDRESS },
      headers: origin(),
    });
    expect(saved.status(), await saved.text()).toBe(200);
    const section = await openIntegrations(page, language);
    await expect(section.getByLabel(m['integrations.address'])).toHaveValue(ADDRESS);

    // Stop sending.
    await section.getByRole('button', { name: m['integrations.remove'] }).click();
    await expect(section.getByRole('status')).toHaveText(m['integrations.removed']);
    await expect(section.getByRole('button', { name: m['integrations.save'] })).toBeVisible();
    await screenIsSound(page);
  });
}
