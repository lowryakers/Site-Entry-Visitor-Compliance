// An evacuation: staff take a roll call of everyone on site, from a phone that
// loses signal partway through.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { driverArrives, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
const person = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name}\\b`) });

test('staff account for everyone on site, even without signal', async ({ page, context }, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `roll-${info.project.name}`);
  await driverArrives(page, site.qrPath, 'Ana');
  await driverArrives(page, site.qrPath, 'Bo');

  await page.goto('/app');
  await page.getByRole('link', { name: m['rollCall.start'] }).click();
  await screenIsSound(page);
  await page.getByRole('button', { name: m['rollCall.begin'] }).click();
  const count = page.getByRole('status');
  await expect(count).toHaveText(m['rollCall.count'].replace('{n}', '0').replace('{total}', '2'));

  const group = (name: string) => page.getByRole('region', { name });
  await expect(group(m['rollCall.groupMissing']).getByRole('button')).toHaveCount(2);
  await expect(page.getByText(m['rollCall.stillMissing'].replace('{n}', '2'))).toBeVisible();

  await person(page, 'Ana Muster').click();
  await expect(person(page, 'Ana Muster')).toHaveAttribute('aria-pressed', 'true');
  // Found people move to their own group; who is still missing stays on top.
  await expect(group(m['rollCall.groupAccounted'])).toContainText('Ana Muster');
  await expect(group(m['rollCall.groupMissing'])).toContainText('Bo Muster');
  await expect(group(m['rollCall.groupMissing'])).not.toContainText('Ana Muster');
  await screenIsSound(page);

  // Signal drops: the tap still counts, and is kept until it can be sent.
  await context.setOffline(true);
  await person(page, 'Bo Muster').click();
  await expect(count).toHaveText(m['rollCall.count'].replace('{n}', '2').replace('{total}', '2'));
  await expect(page.getByText(m['rollCall.offline'])).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(m['rollCall.offline'])).toBeHidden({ timeout: 15_000 });

  // Everyone accounted for: finishing needs no confirmation, and the record is kept.
  await page.getByRole('button', { name: m['rollCall.finish'] }).click();
  await expect(page.getByRole('heading', { name: m['rollCall.history'] })).toBeVisible();
  await expect(page.getByText(/· 2 of 2 · started by Sam Lee$/)).toBeVisible();
  await screenIsSound(page);
});

test('after finishing, the people not accounted for are listed, ready to print', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `rollend-${info.project.name}`);
  await driverArrives(page, site.qrPath, 'Cy');
  await driverArrives(page, site.qrPath, 'Di');
  await page.goto('/app/roll-call');
  await page.getByRole('button', { name: m['rollCall.begin'] }).click();
  await person(page, 'Cy Muster').click();
  await page.getByRole('button', { name: m['rollCall.finish'] }).click();
  await page.getByRole('button', { name: m['rollCall.finish'] }).click();

  const missing = page.getByRole('region', { name: m['rollCall.notAccounted'] });
  await expect(missing).toContainText('Di Muster');
  await expect(missing).not.toContainText('Cy Muster');
  await expect(page.getByRole('button', { name: m['rollCall.print'] })).toBeVisible();
  await expect(page.getByRole('button', { name: m['rollCall.newCall'] })).toBeVisible();
  await screenIsSound(page);
});
