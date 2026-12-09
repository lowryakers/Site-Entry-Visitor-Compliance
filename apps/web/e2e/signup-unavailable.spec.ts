// Sign-up with nothing to choose (decision 0033): no industries offered, or the
// list would not load, says so and stops, rather than asking a required
// question with no answers. One industry offered is chosen for them.
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

for (const language of ['en', 'es'] as const satisfies Language[]) {
  for (const [label, answer] of [
    ['none offered', 'empty'],
    ['the list fails to load', 'network'],
  ] as const) {
    test(`${language}: ${label}, sign-up says so and cannot be submitted`, async ({ page }) => {
      const m = CATALOG[language];
      await useLanguage(page, language);
      await page.route('**/api/packs', (route) =>
        answer === 'empty' ? route.fulfill({ json: [] }) : route.abort(),
      );
      await page.goto('/signup');
      await expect(page.getByText(m['signup.unavailable.before'])).toBeVisible();
      await expect(page.getByRole('link', { name: 'hello@entrisa.com' })).toHaveAttribute(
        'href',
        'mailto:hello@entrisa.com',
      );
      await expect(page.getByRole('button', { name: m['signup.submit'] })).toBeDisabled();
      await expect(page.getByRole('group', { name: m['signup.industry'] })).toHaveCount(0);
      await expect(page.getByRole('radio')).toHaveCount(0);
      await screenIsSound(page);
    });
  }
}

test('one industry offered is chosen for them and shown, not asked', async ({ page }) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await page.route('**/api/packs', (route) =>
    route.fulfill({
      json: [
        {
          id: 'starter',
          name: { en: 'Other site (general rules)', es: 'Otro sitio (reglas generales)' },
          description: { en: 'General.', es: 'General.' },
          hasLean: false,
        },
      ],
    }),
  );
  let sentPackId: unknown;
  await page.route('**/api/signup', async (route) => {
    sentPackId = (route.request().postDataJSON() as { packId?: unknown }).packId;
    await route.fulfill({ json: { sent: true } });
  });
  await page.goto('/signup');
  await expect(page.getByText('Other site (general rules)', { exact: true })).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByText(m['signup.unavailable.before'])).toHaveCount(0);
  await page.getByLabel(m['signup.company']).fill('Site One');
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill(`one-${String(Date.now())}@example.com`);
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect.poll(() => sentPackId).toBe('starter');
  await screenIsSound(page);
});

for (const language of ['en', 'es'] as const) {
  for (const answer of ['empty', 'network'] as const) {
    test(`${language}, ${answer}: the unavailable notice keeps the industry question’s space, so the form does not shift`, async ({
      page,
    }) => {
      const m = CATALOG[language];
      await useLanguage(page, language);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/api/packs', async (route) => {
        await held;
        await (answer === 'empty' ? route.fulfill({ json: [] }) : route.abort());
      });
      await page.goto('/signup');
      // Where the form starts, and where the field after the industry block starts.
      const positions = () =>
        page.evaluate((name) => {
          const form = document.getElementById('signup');
          const label = [...document.querySelectorAll('label')].find((l) => l.textContent === name);
          if (!form || !label) throw new Error('no form');
          return {
            form: Math.round(form.getBoundingClientRect().top),
            next: Math.round(label.getBoundingClientRect().top),
          };
        }, m['signup.name']);
      await expect(page.locator('[aria-busy="true"]')).toBeVisible();
      const loading = await positions();
      release();
      const notice = page.getByRole('alert').filter({ hasText: m['signup.unavailable.before'] });
      await expect(notice).toBeVisible();
      const after = await positions();
      // Nothing above the form moves, and the notice takes the question's place.
      expect(Math.abs(after.form - loading.form)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.next - loading.next)).toBeLessThanOrEqual(2);
      // And fills it: from the notice to the next field is the form's usual
      // gap between fields, not an empty band.
      const box = await notice.boundingBox();
      if (!box) throw new Error('no notice');
      expect(after.next - (box.y + box.height)).toBeLessThanOrEqual(24);
      await screenIsSound(page);
    });
  }
}
