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

test('the unavailable notice keeps the industry question’s space, so the form does not shift', async ({
  page,
}) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/packs', async (route) => {
    await held;
    await route.fulfill({ json: [] });
  });
  await page.goto('/signup');
  // The gap between the time zone and the name field is the industry block.
  const gap = () =>
    page.evaluate(
      ({ zone, name }) => {
        const below = (label: string) => {
          const el = [...document.querySelectorAll('label')].find((l) => l.textContent === label);
          const field = el && document.getElementById(el.htmlFor);
          if (!field) throw new Error(`no field ${label}`);
          return field.getBoundingClientRect();
        };
        return Math.round(below(name).top - below(zone).bottom);
      },
      { zone: m['signup.timezone'], name: m['signup.name'] },
    );
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  const loading = await gap();
  release();
  await expect(page.getByText(m['signup.unavailable.before'])).toBeVisible();
  expect(Math.abs((await gap()) - loading)).toBeLessThanOrEqual(2);
});
