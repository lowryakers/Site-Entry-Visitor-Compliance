// The pack choice at sign-up (decision 0032): industry packs first, the general
// "Other site" option last, under customer-facing names that fit a phone row.
// The names are written out here, not read from the pack files, so a rename
// shows up as a failing test.
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const NAMES: Record<Language, { food: string; general: string }> = {
  en: { food: 'Food, beverage or supplement plant', general: 'Other site (general rules)' },
  es: {
    food: 'Planta de alimentos, bebidas o suplementos',
    general: 'Otro sitio (reglas generales)',
  },
};

for (const language of ['en', 'es'] as const) {
  for (const width of [390, 320]) {
    test(`${language} at ${String(width)}px: industry first, the general option last`, async ({
      page,
    }) => {
      const m = CATALOG[language];
      const names = NAMES[language];
      await page.setViewportSize({ width, height: 800 });
      await useLanguage(page, language);
      await page.goto('/signup');

      const kinds = page.getByRole('group', { name: m['signup.industry'] });
      const radios = kinds.getByRole('radio');
      await expect(radios).toHaveCount(2);
      await expect(radios.nth(0)).toHaveAccessibleName(names.food);
      await expect(radios.nth(1)).toHaveAccessibleName(names.general);
      // Nothing is chosen for them.
      for (const radio of await radios.all()) await expect(radio).not.toBeChecked();

      const setup = page.getByRole('group', { name: m['signup.setup'] });
      await kinds.getByRole('radio', { name: names.general, exact: true }).check();
      await expect(setup).toHaveCount(0);
      if (width === 320) await screenIsSound(page);

      await kinds.getByRole('radio', { name: names.food, exact: true }).check();
      await expect(setup).toBeVisible();
      await expect(setup.getByRole('radio')).toHaveCount(2);
      if (width === 320) await screenIsSound(page);
    });
  }
}
