// An owner changes what visitors are asked and what they sign, and the next
// visitor sees exactly that. Every setup screen passes axe and fits a phone.
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, staffNav, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;
const starter = PACKS.find((p) => p.id === 'starter');

test('an owner adds a question and publishes new wording; the next visitor sees both', async ({
  page,
}, info) => {
  const driver = starter?.visitorTypes.find((t) => t.key === 'driver');
  const rules = starter?.agreements.find((a) => a.key === 'site_rules');
  if (!driver || !rules) throw new Error('starter pack changed');
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `setup-${info.project.name}`);

  // Setup overview.
  await (await staffNav(page)).getByRole('link', { name: m['nav.setup'], exact: true }).click();
  await expect(page.getByRole('heading', { name: m['setup.types'] })).toBeVisible();
  await screenIsSound(page);
  // Counts read as words do: "1 question", never "1 questions".
  await expect(page.getByText(/\b1 questions\b|\b1 agreements\b/)).toHaveCount(0);

  // Add a question to the driver type.
  await page.getByRole('link', { name: new RegExp(driver.name.en) }).click();
  await page
    .getByRole('button', { name: `${m['type.addQuestion']}: ${m['question.kind.text']}` })
    .click();
  const newest = page.locator('article').last();
  await newest.getByLabel(m['setup.english']).first().fill('Seal number');
  // A change not yet saved says so, next to the Save button at the end of the page.
  await expect(page.getByText(m['setup.unsaved'])).toBeVisible();
  await screenIsSound(page);
  await page.getByRole('button', { name: m['setup.save'] }).click();
  await expect(page.getByText(m['setup.saved'], { exact: true })).toBeVisible();
  await expect(page.getByText(m['setup.unsaved'])).toHaveCount(0);

  // Publish new wording for the site rules.
  await page.getByRole('link', { name: m['setup.back'] }).click();
  await page.getByRole('link', { name: new RegExp(rules.title.en) }).click();
  const wording = page.getByRole('group', { name: m['agreement.wording'] });
  await wording.getByLabel(m['setup.english']).fill('Hard hats on at all times.');
  await wording.getByLabel(m['setup.spanish']).fill('Casco puesto en todo momento.');
  await screenIsSound(page);
  await page.getByRole('button', { name: m['agreement.publish'].replace('{n}', '2') }).click();
  await expect(page.getByText(m['setup.saved'], { exact: true })).toBeVisible();

  // The next driver is asked the new question and signs the new wording.
  await page.goto(site.qrPath);
  await page.getByRole('button', { name: driver.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Ray');
  await page.getByLabel(m['details.lastName']).fill('Ortiz');
  await fillContact(page, 'en');
  await expect(page.getByLabel('Seal number')).toBeVisible();
  await answerAll(page, driver.questions, 'en');
  await page.getByLabel('Seal number').fill('SL-4421');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByText('Hard hats on at all times.')).toBeVisible();
});

test('the setup screens are not offered to a visitor’s QR link, and need a session', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await page.goto('/app/setup');
  await expect(page.getByRole('heading', { name: m['login.title'] })).toBeVisible();
});

// "Saved" is a promise to the owner that leaving now loses nothing, so it
// waits for the server. The PUT is held open here, not slowed: while it is
// held the screen still says the change is unsaved, and only the answer
// turns it into "Saved".
test('a type editor says "Saved" only once the server has the change', async ({ page }, info) => {
  const driver = starter?.visitorTypes.find((t) => t.key === 'driver');
  const [first, second] = driver?.questions ?? [];
  if (!driver || !first || !second) throw new Error('starter pack changed');
  await useLanguage(page, 'en');
  await signUpSite(page, `saved-waits-${info.project.name}`);
  await page.goto('/app/setup');
  await page.getByRole('link', { name: new RegExp(driver.name.en) }).click();

  let sent!: () => void;
  const putSent = new Promise<void>((resolve) => (sent = resolve));
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/staff/visitor-types/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    sent();
    await released;
    await route.fallback();
  });

  const rows = page.locator('section').filter({ hasText: m['type.questions'] });
  await rows.getByRole('button', { name: m['question.moveUp'] }).nth(1).click();
  await page.getByRole('button', { name: m['setup.save'] }).click();
  await putSent;
  await expect(page.getByText(m['setup.unsaved'], { exact: true })).toBeVisible();
  await expect(page.getByText(m['setup.saved'], { exact: true })).toHaveCount(0);

  release();
  await expect(page.getByText(m['setup.saved'], { exact: true })).toBeVisible();
  await expect(page.getByText(m['setup.unsaved'], { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(`1. ${second.label.en}`)).toBeVisible();
  await expect(page.getByText(`2. ${first.label.en}`)).toBeVisible();
});
