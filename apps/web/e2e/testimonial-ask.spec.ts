// The owner's testimonial prompt (decision 0103), against the real server: a
// new owner never sees it. For the prompt itself the server's "show" is set in
// flight, as a qualifying site gets it (21 days live, 25 check-ins, a paid
// plan); every answer still goes to the real server. Each step at 390px wide,
// in English and Spanish: axe, no sideways scroll, 44px targets.
import type { Page, Request } from '@playwright/test';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import { expect, test } from './test.ts';

const PREFILL = { name: 'Sam Rivera', company: 'Mesa Foods' };

/** The server's answer for a qualifying site, set in flight; answers pass through. */
const qualifies = (page: Page) =>
  page.route('**/api/testimonial-ask', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { show: true, ...PREFILL } })
      : route.continue(),
  );

/** The answer, once the real server has answered it. */
const answerSent = (page: Page) =>
  page
    .waitForResponse(
      (r) => r.url().endsWith('/api/testimonial-ask') && r.request().method() === 'POST',
    )
    .then((r): Request => r.request());

/** A step is sound at an iPhone's 390px: axe, no sideways scroll, every target 44px. */
async function stepIsSound(page: Page, heading: string) {
  await screenIsSound(page);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  const prompt = page.getByRole('region', { name: heading });
  await expect(prompt).toBeVisible();
  for (const target of await prompt.locator('button, input, textarea, label:has(input)').all()) {
    if (!(await target.isVisible())) continue;
    if ((await target.getAttribute('type')) === 'checkbox') continue; // its label is the target
    const box = await target.boundingBox();
    expect(
      box?.height,
      await target.evaluate((el) => el.outerHTML.slice(0, 80)),
    ).toBeGreaterThanOrEqual(44);
  }
  return width;
}

async function openPrompt(page: Page, language: 'en' | 'es', slug: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await useLanguage(page, 'en');
  await signUpSite(page, slug, 'starter', PREFILL.company);
  await useLanguage(page, language);
  await qualifies(page);
  // A qualifying site has had visitors, so On site shows no getting-started panel.
  await page.route('**/api/staff/visits?limit=1', (route) => route.fulfill({ json: [{}] }));
  await page.goto('/app');
  const m = CATALOG[language];
  await expect(page.getByRole('heading', { name: m['testimonial.question'] })).toBeVisible();
}

const shot = (page: Page, name: string) =>
  process.env.SCREENSHOTS
    ? page.screenshot({
        path: `../../docs/screenshots/testimonial-prompt/${name}.png`,
        fullPage: true,
      })
    : Promise.resolve();

test('a new owner never sees it, from the real server', async ({ page }) => {
  await useLanguage(page, 'en');
  const asked = page.waitForResponse(
    (r) => r.url().endsWith('/api/testimonial-ask') && r.request().method() === 'GET',
  );
  await signUpSite(page, 'testimonial-new');
  expect(await (await asked).json()).toEqual({ show: false });
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: CATALOG.en['onSite.title'] })).toBeVisible();
  await expect(page.getByText(CATALOG.en['testimonial.question'])).toHaveCount(0);
});

for (const language of ['en', 'es'] as const) {
  const m = CATALOG[language];

  test(`${language}: step 1, then a positive rating: a quote form, publish unticked, sent`, async ({
    page,
  }) => {
    await openPrompt(page, language, `testimonial-good-${language}`);
    // Step 1: one polite region, three plain choices and "Not now".
    const status = page.getByRole('status').filter({ hasText: m['testimonial.question'] });
    await expect(status).toHaveAttribute('aria-live', 'polite');
    const choices = page.getByRole('group', { name: m['testimonial.question'] });
    for (const r of ['good', 'okay', 'poor'] as const)
      await expect(
        choices.getByRole('button', { name: m[`testimonial.${r}`], exact: true }),
      ).toBeVisible();
    await expect(page.getByRole('button', { name: m['testimonial.notNow'] })).toBeVisible();
    // No G2 link at any step: the G2 banner asks everyone alike, apart from this.
    await expect(page.getByRole('link', { name: /G2/ })).toHaveCount(0);
    console.log(
      `scrollWidth ${language} step 1: ${await stepIsSound(page, m['testimonial.question'])}`,
    );
    await shot(page, `step1-${language}`);

    await choices.getByRole('button', { name: m['testimonial.good'], exact: true }).click();
    await expect(page.getByRole('heading', { name: m['testimonial.goodTitle'] })).toBeFocused();
    const publish = page.getByRole('checkbox', { name: m['testimonial.publish'] });
    await expect(publish).not.toBeChecked();
    await expect(page.getByLabel(m['testimonial.name'])).toHaveValue(PREFILL.name);
    await expect(page.getByLabel(m['testimonial.company'])).toHaveValue(PREFILL.company);
    await expect(page.getByRole('link', { name: /G2/ })).toHaveCount(0);
    console.log(
      `scrollWidth ${language} positive: ${await stepIsSound(page, m['testimonial.goodTitle'])}`,
    );
    await shot(page, `positive-${language}`);

    await page.getByLabel(m['testimonial.quote']).fill('Sign-in takes a minute now.');
    await page.getByLabel(m['testimonial.title']).fill('Plant manager');
    const sent = answerSent(page);
    await page.getByRole('button', { name: m['testimonial.send'] }).click();
    expect((await sent).postDataJSON()).toEqual({
      action: 'sent',
      rating: 'good',
      quote: 'Sign-in takes a minute now.',
      name: PREFILL.name,
      title: 'Plant manager',
      company: PREFILL.company,
      okToPublish: false,
    });
    await expect(page.getByRole('heading', { name: m['testimonial.thanks'] })).toBeFocused();
    console.log(
      `scrollWidth ${language} thanks: ${await stepIsSound(page, m['testimonial.thanks'])}`,
    );
    await shot(page, `thanks-${language}`);
    await page
      .getByRole('region', { name: m['testimonial.thanks'] })
      .getByRole('button', { name: m['testimonial.close'] })
      .click();
    await expect(page.getByText(m['testimonial.thanks'])).toHaveCount(0);
    await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeFocused();
  });

  test(`${language}: a rating that is not positive: private feedback, no publish box`, async ({
    page,
  }) => {
    await openPrompt(page, language, `testimonial-poor-${language}`);
    await page
      .getByRole('group', { name: m['testimonial.question'] })
      .getByRole('button', { name: m['testimonial.poor'], exact: true })
      .click();
    await expect(page.getByRole('heading', { name: m['testimonial.badTitle'] })).toBeFocused();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /G2/ })).toHaveCount(0);
    console.log(
      `scrollWidth ${language} negative: ${await stepIsSound(page, m['testimonial.badTitle'])}`,
    );
    await shot(page, `negative-${language}`);
    await page
      .getByRole('textbox', { name: m['testimonial.badTitle'] })
      .fill('The poster could be bigger.');
    const sent = answerSent(page);
    await page.getByRole('button', { name: m['testimonial.send'] }).click();
    expect((await sent).postDataJSON()).toEqual({
      action: 'sent',
      rating: 'poor',
      feedback: 'The poster could be bigger.',
    });
    await expect(page.getByRole('heading', { name: m['testimonial.thanks'] })).toBeVisible();
  });

  test(`${language}: "Not now" by tap, and Escape on a later step, each a dismissal`, async ({
    page,
  }) => {
    await openPrompt(page, language, `testimonial-later-${language}`);
    const sent = answerSent(page);
    await page.getByRole('button', { name: m['testimonial.notNow'] }).click();
    expect((await sent).postDataJSON()).toEqual({ action: 'dismissed' });
    await expect(page.getByText(m['testimonial.question'])).toHaveCount(0);
    await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeFocused();

    await page.goto('/app');
    await page
      .getByRole('group', { name: m['testimonial.question'] })
      .getByRole('button', { name: m['testimonial.okay'], exact: true })
      .click();
    const again = answerSent(page);
    await page.keyboard.press('Escape');
    expect((await again).postDataJSON()).toEqual({ action: 'dismissed' });
    await expect(page.getByText(m['testimonial.badTitle'])).toHaveCount(0);
  });
}
