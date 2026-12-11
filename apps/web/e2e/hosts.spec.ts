// A visitor says who they are here to see, and that person is told by email.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { textsTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;

test('an owner adds a host, a visitor picks them, and they are emailed', async ({ page }, info) => {
  const driver = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
    (t) => t.key === 'driver',
  );
  if (!driver) throw new Error('starter pack has no driver');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `hosts-${info.project.name}`);
  const hostEmail = `luz-${info.project.name}-${Date.now()}@example.com`;

  await page.goto('/app/setup');
  await expect(page.getByRole('heading', { name: m['hosts.title'] })).toBeVisible();
  await page.getByLabel(m['hosts.name']).fill('Luz Ortega');
  await page.getByLabel(m['hosts.email']).fill(hostEmail);
  await page.getByRole('button', { name: m['hosts.add'] }).click();
  await expect(page.getByText(hostEmail)).toBeVisible();
  await screenIsSound(page);

  await page.goto(site.qrPath);
  await page.getByRole('button', { name: driver.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Dee');
  await page.getByLabel(m['details.lastName']).fill(`Host${info.workerIndex}`);
  await fillContact(page, 'en');
  await page.getByLabel(m['details.host']).selectOption({ label: 'Luz Ortega' });
  await answerAll(page, driver.questions, 'en');
  await screenIsSound(page);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let i = 0; i < driver.agreements.length; i++) {
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect(page.getByText('Luz Ortega')).toBeVisible();

  await expect
    .poll(() => textsTo(hostEmail).join('\n'), { timeout: 10_000 })
    .toContain(`Dee Host${info.workerIndex}`);
});
