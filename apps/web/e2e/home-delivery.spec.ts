// Delivery scheduling on the front page (decision 0047), in a real browser. The
// suite runs with SCHEDULING_ENABLED, so the section, the Included item, the
// video's line naming booking and the question are all there (the hero has no
// line of its own since decision 0115): WCAG 2.2 AA (axe), no
// sideways scroll at 320px, the section's link at least 44×44 with a visible
// focus ring, and the link reaches the dock page. Runs under the CSP fixture
// (e2e/test.ts): any violation fails. The flag-off page is checked byte for
// byte in the API suite (site-delivery.test.ts).
import { DELIVERY_TEXT, DOCK_PAGE } from '../../api/src/site/delivery.ts';
import { VIDEO_TEXT } from '../../api/src/site/video.ts';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const T = (key: keyof typeof DELIVERY_TEXT) => DELIVERY_TEXT[key].en;

test('the front page shows delivery scheduling, accessibly, and links to the dock page', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('.hero-copy p')).toHaveCount(2); // the lead and the fine print
  await expect(page.locator('section.how .sec-head p')).toHaveText(VIDEO_TEXT.lineScheduling.en);
  const section = page.locator('section[aria-labelledby="sched-h"]');
  await expect(section.getByRole('heading', { level: 2, name: T('heading') })).toBeVisible();
  await expect(section.getByText(T('body'))).toBeVisible();
  await expect(
    section.getByRole('list', { name: T('listLabel') }).getByRole('listitem'),
  ).toHaveText([T('capacity'), T('window'), T('code')]);
  await expect(page.locator('ul.incl').getByText(T('included'), { exact: true })).toBeVisible();
  await expectAccessible(page);

  // The question opens without script, and the page stays accessible open.
  const question = page.locator('details.faq', { hasText: T('faqQuestion') });
  await question.locator('summary').click();
  await expect(question.getByText(T('faqAnswer'))).toBeVisible();
  await expectAccessible(page);

  // The link: big enough to tap, and a focus ring a keyboard user can see.
  const link = section.getByRole('link', { name: T('more') });
  const box = await link.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  await link.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  const ring = await link.evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
  });
  expect(ring.style).not.toBe('none');
  expect(ring.width).toBeGreaterThanOrEqual(2);

  await link.click();
  await expect(page).toHaveURL(new RegExp(`${DOCK_PAGE}$`));
  await expect(page.locator('h1')).toHaveCount(1);

  // The narrowest phone in use (WCAG 1.4.10 reflow): nothing scrolls sideways.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await expectNoHorizontalScroll(page);
});
