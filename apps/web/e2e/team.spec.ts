// An owner brings in a coworker: invited by email from Setup, signed in by the
// emailed link on their own phone, and seeing the site without its settings.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

test('an owner invites a coworker, who signs in as staff', async ({ page, browser }, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `team-${info.project.name}`);
  const email = `coworker-${info.project.name}-${Date.now()}@example.com`;

  await page.goto('/app/setup');
  await expect(page.getByRole('heading', { name: m['team.title'] })).toBeVisible();
  await page.getByLabel(m['team.name']).fill('Pat Lee');
  await page.getByLabel(m['team.email']).fill(email);
  await page.getByRole('button', { name: m['team.invite'] }).click();
  await expect(page.getByText(m['team.sent'].replace('{email}', email))).toBeVisible();
  await expect(page.getByText(`${email} · ${m['team.invited']}`)).toBeVisible();
  await screenIsSound(page);

  // The coworker, on their own phone.
  const theirs = await browser.newContext({ baseURL: info.project.use.baseURL ?? '' });
  const phone = await theirs.newPage();
  await phone.addInitScript(() => {
    localStorage.setItem('language', 'en');
  });
  await phone.goto(await latestLinkTo(email));
  await expect(phone.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await expect(phone.getByRole('link', { name: m['rollCall.start'] })).toBeVisible();
  // Not in the tabs, nor in the phone menu, open or not.
  await expect(
    phone.getByRole('link', { name: m['nav.setup'], exact: true, includeHidden: true }),
  ).toHaveCount(0);
  await theirs.close();
});
