// No staff address shows a blank screen: an unknown one says "Page not found"
// with the way back, and a record that does not exist says so.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

test('unknown addresses and missing records say so, with the way back', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'not-found');
  const main = page.getByRole('main');

  for (const path of ['/app/nope', '/app/setup/nope/deeper', '/app/visits/a/b']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: m['staff.notFound'] }), path).toBeVisible();
    const back = page.getByRole('link', { name: m['staff.notFound.back'] });
    await expect(back, path).toHaveAttribute('href', /^\/app\/?$/);
    await screenIsSound(page);
  }
  await page.getByRole('link', { name: m['staff.notFound.back'] }).click();
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();

  // Records that do not exist, under addresses that do.
  await page.goto('/app/setup/types/nope');
  await expect(main).not.toBeEmpty();
  await expect(main.getByText(m['notFound.title'], { exact: true })).toBeVisible();
  await page.goto('/app/qr/nope/poster');
  await expect(main.getByText(m['qr.unavailable'])).toBeVisible();

  await page.goto('/app/visits/00000000-0000-4000-8000-000000000000');
  await expect(main.getByText(m['visit.notFound'])).toBeVisible();
  await expect(main.getByText(m['entry.loadFailed'])).toHaveCount(0);
  await expect(page.getByRole('link', { name: m['visit.back'] })).toHaveAttribute(
    'href',
    '/app/visits',
  );
  await screenIsSound(page);
});

test('a visit that cannot load (no answer) still says it failed, not that it is missing', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'visit-down');
  await page.route('**/api/staff/visits/*', (route) => route.abort());
  await page.goto('/app/visits/00000000-0000-4000-8000-000000000000');
  await expect(page.getByText(m['entry.loadFailed'])).toBeVisible();
  await expect(page.getByText(m['visit.notFound'])).toHaveCount(0);
});
