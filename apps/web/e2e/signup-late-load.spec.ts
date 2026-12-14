// Sign-up on a slow phone: the page's own data (the industries offered, the
// phone-capture setting) arrives only after the person has typed. What they
// typed stays, "Create my site" waits until the form is ready, and sign-up
// goes through. The answers are held, not delayed by a clock, so the order is
// the same on every run and every engine.
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
const STARTUP = ['**/api/packs', '**/api/leads/config'];

/** Holds the page's start-up answers until `release` is called. */
async function holdStartup(page: Page, onlyOne = false) {
  const held: Route[] = [];
  for (const path of STARTUP)
    await page.route(path, (route) => {
      held.push(route);
    });
  return {
    count: () => held.length,
    release: async () => {
      for (const route of held.splice(0)) {
        if (onlyOne && route.request().url().endsWith('/api/packs')) {
          const response = await route.fetch();
          const packs = (await response.json()) as { id: string }[];
          await route.fulfill({ response, json: packs.filter((p) => p.id === 'starter') });
        } else await route.continue();
      }
    },
  };
}

async function typeEverything(page: Page, email: string) {
  await page.getByLabel(m['signup.company']).fill('Late Load Foods');
  await page.getByLabel(m['signup.location']).fill('Plant 7');
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill(email);
}

async function expectTyped(page: Page, email: string) {
  await expect(page.getByLabel(m['signup.company'])).toHaveValue('Late Load Foods');
  await expect(page.getByLabel(m['signup.location'])).toHaveValue('Plant 7');
  await expect(page.getByLabel(m['signup.name'])).toHaveValue('Sam Lee');
  await expect(page.getByLabel(m['signup.email'])).toHaveValue(email);
}

test('what was typed before the page’s data arrived survives it, and sign-up goes through', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  const startup = await holdStartup(page);
  const email = `late-load-${Date.now()}@example.com`;
  await page.goto('/signup');
  await typeEverything(page, email);

  // Still loading: both answers are held, and the form cannot be sent yet.
  await expect.poll(startup.count).toBe(STARTUP.length);
  const submit = page.getByRole('button', { name: m['signup.submit'] });
  await expect(submit).toBeDisabled();

  // The data lands after the typing: nothing typed is lost.
  await startup.release();
  await expect(page.getByRole('radio').first()).toBeVisible();
  await expectTyped(page, email);

  await page.getByRole('radio', { name: 'Other site (general rules)' }).check();
  await expectTyped(page, email);
  const sent = page.waitForRequest('**/api/signup');
  await submit.click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  // What reached the server is what was typed.
  expect((await sent).postDataJSON()).toMatchObject({
    organizationName: 'Late Load Foods',
    locationName: 'Plant 7',
    name: 'Sam Lee',
    email,
  });
});

test('one industry offered, arriving after the typing: it is chosen, and nothing typed is lost', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  const startup = await holdStartup(page, true);
  const email = `late-load-one-${Date.now()}@example.com`;
  await page.goto('/signup');
  await typeEverything(page, email);
  await expect.poll(startup.count).toBe(STARTUP.length);
  await expect(page.getByRole('button', { name: m['signup.submit'] })).toBeDisabled();

  await startup.release();
  await expect(page.getByRole('button', { name: m['signup.submit'] })).toBeEnabled();
  await expectTyped(page, email);
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
});

/**
 * Puts a value in a field the way autofill can: in the input, with an input
 * event, but through the value setter React watches, so React does not count
 * it as a change. Typing that React missed looks exactly like this.
 */
async function fillUnnoticed(page: Page, label: string, value: string) {
  await page.getByLabel(label).evaluate((input: HTMLInputElement, v) => {
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

test('a value React did not see change survives the page’s data arriving, and is what is sent', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  const startup = await holdStartup(page);
  const email = `late-load-unnoticed-${Date.now()}@example.com`;
  // The order of the iPhone failure: the form is up, the fields are filled,
  // and only then do the industries and settings arrive and redraw it.
  await page.goto('/signup');
  await expect(page.getByLabel(m['signup.company'])).toBeVisible();
  await fillUnnoticed(page, m['signup.company'], 'Late Load Foods');
  await fillUnnoticed(page, m['signup.location'], 'Plant 7');
  await fillUnnoticed(page, m['signup.name'], 'Sam Lee');
  await fillUnnoticed(page, m['signup.email'], email);
  await expect.poll(startup.count).toBe(STARTUP.length);

  await startup.release();
  await expect(page.getByRole('radio').first()).toBeVisible();
  // The redraw never writes into what was typed.
  await expectTyped(page, email);

  await page.getByRole('radio', { name: 'Other site (general rules)' }).check();
  const sent = page.waitForRequest('**/api/signup');
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  expect((await sent).postDataJSON()).toMatchObject({
    organizationName: 'Late Load Foods',
    locationName: 'Plant 7',
    name: 'Sam Lee',
    email,
  });
});
