// Pricing, Plain terms and the new legal versions (decision 0079). Axe and
// sideways scrolling at 390 and 320 run on every public page in shell.spec.ts;
// this file checks what is new here: the yearly plan comes first, the clock
// and the included / not-included lists are there and readable, the Plain
// terms page links each line to a Terms section that exists, and WCAG 2.2 AA
// holds on each. Screenshots go to the test's output (CI artifacts).
import { LEGAL_VERSIONS } from '@app/shared/legal';
import { DELIVERY_TEXT } from '../../api/src/site/delivery.ts';
import { PRICING_TEXT } from '../../api/src/site/pricing.ts';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

test('pricing: yearly first, the clock, what is and is not included', async ({ page }, info) => {
  await page.goto('/#pricing');
  const plans = page.locator('.price-grid .plan .tier');
  await expect(plans).toHaveText(['Yearly', 'Monthly']);
  await expect(page.locator('.price-facts .clock')).toContainText('14-day free trial');
  // As many as the pricing lists have (decision 0111 moved pre-registration
  // invites to Included), each one shown whole. The suite runs with scheduling
  // on, so scheduling goes just before the records line, which stays last
  // (decision 0115).
  const included = page.locator('.price-facts .incl li');
  await expect(included).toHaveText([
    ...PRICING_TEXT.included.en.slice(0, -1),
    DELIVERY_TEXT.included.en,
    ...PRICING_TEXT.included.en.slice(-1),
  ]);
  const notIncluded = page.locator('.price-facts .not-incl li');
  await expect(notIncluded).toHaveText(
    PRICING_TEXT.notIncluded.en.map(([item, why]) => (why ? `${item} (${why})` : item)),
  );
  await expect(page.getByRole('link', { name: 'Plain terms' }).first()).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectAccessible(page);
  const section = page.locator('section[aria-labelledby="pricing"]');
  await section.scrollIntoViewIfNeeded();
  await section.screenshot({ path: info.outputPath('pricing-en.png') });
});

test('plain terms: every line links to a section of the Terms that exists', async ({
  page,
}, info) => {
  await page.goto('/plain-terms');
  await expect(page.getByRole('heading', { level: 1, name: 'Plain terms' })).toBeVisible();
  const hrefs = await page
    .locator('main .plain-terms a')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
  expect(hrefs.length).toBeGreaterThan(5);
  await expectNoHorizontalScroll(page);
  await expectAccessible(page);
  await page.screenshot({ path: info.outputPath('plain-terms-en.png'), fullPage: true });
  await page.goto('/terms');
  for (const href of new Set(hrefs)) {
    const id = href.replace('/terms#', '');
    await expect(page.locator(`[id="${id}"]`), href).toHaveCount(1);
  }
});

for (const [path, heading] of [
  ['/terms', 'Records promise:'],
  ['/privacy', 'Auditor links.'],
  // The version in force, so a new DPA version is checked too.
  ['/dpa', `Version ${LEGAL_VERSIONS.dpa}.`],
] as const) {
  test(`${path}: the new version reads and passes WCAG 2.2 AA`, async ({ page }, info) => {
    await page.goto(path);
    const added = page.getByText(heading, { exact: true });
    await expect(added).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectAccessible(page);
    await added.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`${path.slice(1)}-en.png`) });
  });
}
