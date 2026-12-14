// Setup, Integrations (decision 0072): an owner saves a webhook address, sees
// its signing secret once, and stops sending. Refusals are explained. Checked
// in English and Spanish for WCAG 2.2 AA, sideways scrolling and field edges;
// screenshots are saved for review (apps/web/.e2e/screenshots/).
//
// No request leaves the machine: the address saved is an IP literal (no DNS
// lookup), no visitor signs in at this site, and the address is removed at
// the end, so nothing is ever delivered.
import { mkdirSync } from 'node:fs';
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { expectNoHorizontalScroll } from './support.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
// A public address that is never contacted (see above).
const ADDRESS = 'https://1.1.1.1/hooks/entrisa';

for (const language of ['en', 'es'] as const satisfies readonly Language[]) {
  test(`an owner sets up the sign-in webhook (${language})`, async ({ page }, info) => {
    const m = CATALOG[language];
    await useLanguage(page, 'en');
    await signUpSite(page, `hook-${language}-${info.project.name}`);
    await useLanguage(page, language); // registered last, so it wins on the next page load
    // Setup as a whole first, then opened straight at the section.
    await page.goto('/app/setup');
    await expect(page.locator('#integrations h2')).toBeVisible();
    // TEMPORARY diagnosis (iPhone, Spanish): which part, hidden, ends the overflow.
    const culprits = await page.evaluate(() => {
      const over = () =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const base = over();
      if (base <= 0) return 'none';
      const parts = [
        ...document.querySelectorAll(
          'header, header nav, header nav > *, main > *, main > * > * > *, main [id] , main section, main details, main form',
        ),
      ];
      const found: string[] = [];
      for (const el of parts) {
        const h = el as HTMLElement;
        const before = h.style.display;
        h.style.display = 'none';
        const now = over();
        h.style.display = before;
        if (now < base)
          found.push(
            `${h.tagName.toLowerCase()}#${h.id}.${h.className.slice(0, 40)} "${h.textContent.trim().slice(0, 40)}" -> ${String(now)}`,
          );
      }
      return `base=${String(base)} :: ${found.join(' || ')}`;
    });
    console.log(`OVERFLOW-DIAG ${language} ${culprits}`);
    await expectNoHorizontalScroll(page);
    await page.goto('/app/setup#integrations');
    const section = page.locator('#integrations');
    await expect(section.getByRole('heading', { name: m['integrations.title'] })).toBeVisible();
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

    // Stop sending.
    await section.getByRole('button', { name: m['integrations.remove'] }).click();
    await expect(section.getByRole('status')).toHaveText(m['integrations.removed']);
    await expect(section.getByRole('button', { name: m['integrations.save'] })).toBeVisible();
    await screenIsSound(page);
  });
}
