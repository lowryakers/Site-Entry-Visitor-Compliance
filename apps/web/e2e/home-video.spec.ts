// The front page's "See how it works" video (decision 0050) plays under the
// production Content Security Policy, with English captions showing.
import { expect, test } from './test.ts';

test('home page video under the CSP', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
      violations.push(message.text());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'See how it works' })).toBeVisible();
  const video = page.locator('video.how-video');
  await video.scrollIntoViewIfNeeded();

  // Press play, as a visitor does, and let it run.
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 })
    .toBeGreaterThan(0.5);

  const english = await video.evaluate((v: HTMLVideoElement) => {
    const track = Array.from(v.textTracks).find((t) => t.language === 'en');
    return { mode: track?.mode, label: track?.label };
  });
  expect(english).toEqual({ mode: 'showing', label: 'English' });
  expect(violations).toEqual([]);
});
