// An owner previewing their own visitor sign-in (decision 0057): from "Your
// site is ready", the real visitor screens with the site's own types,
// questions and agreements, a banner on every screen, the site's stop message
// for a failed screening answer, and a pass marked as a preview. Afterwards the
// site has no visit. On phones (Android here; iPhone in CI), in both languages.
import type { Page } from '@playwright/test';
import { localize, type Language } from '@app/shared/locale';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';
import { expect, test } from './test.ts';

const starter = PACKS.find((p) => p.id === 'starter');
const guest = starter?.visitorTypes.find((t) => t.key === 'guest');
const contractor = starter?.visitorTypes.find((t) => t.key === 'contractor');

// Set SCREENSHOTS=1 to refresh the PR's pictures (one phone at 390px).
const shoot = async (page: Page, name: string) => {
  if (process.env.SCREENSHOTS)
    await page.screenshot({
      path: `../../docs/screenshots/staff-preview/${name}.png`,
      fullPage: true,
    });
};

/** Switches the staff screens' language the way the toggle does, for the next page load. */
const switchTo = (page: Page, language: Language) =>
  page.evaluate((l) => {
    localStorage.setItem('language', l);
  }, language);

/** On phones only: Android here, and the iPhone in CI. */
const phonesOnly = (project: string) => {
  test.skip(!project.startsWith('phone'), 'a phone preview: Android, and iPhone in CI');
};

for (const language of ['en', 'es'] as const) {
  test(`${language}: an owner previews the sign-in; a stop, a PREVIEW pass, nothing saved`, async ({
    page,
  }, info) => {
    phonesOnly(info.project.name);
    if (!guest) throw new Error('the starter pack has no guest type');
    const m = CATALOG[language];
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpSite(page, `preview-${language}`, 'starter', 'Preview Foods');
    // The QR page offers it too, for this site's own QR code.
    const fromQr = page.getByRole('link', { name: CATALOG.en['preview.link'] });
    await expect(fromQr).toHaveAttribute('href', /^\/app\/preview\/[0-9a-f-]{36}$/);
    await switchTo(page, language);

    // "Your site is ready": a link beside the steps, not one of them.
    await page.goto('/app');
    const ready = page.getByRole('region', { name: m['start.title'] });
    await expect(ready.getByRole('listitem')).toHaveCount(2);
    await ready.getByRole('link', { name: m['preview.link'] }).click();
    await expect(page).toHaveURL(/\/app\/preview\/[0-9a-f-]{36}$/);

    const banner = page.getByRole('status').filter({ hasText: m['preview.banner'] });
    // Every screen: the banner once, nothing failing axe, nothing scrolling sideways.
    const screenIsPreview = async () => {
      await expect(banner).toHaveCount(1);
      // Each step starts at the top: the banner never sits over the site's name.
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      await expectAccessible(page);
      await expectNoHorizontalScroll(page);
    };

    // The site's own types, in the visitor's language.
    await expect(page.getByRole('button', { name: localize(guest.name, language) })).toBeVisible();
    await screenIsPreview();
    await shoot(page, `type-${language}`);
    await page.getByRole('button', { name: localize(guest.name, language) }).click();

    // A new visitor's empty form, then a failed screening answer.
    await expect(page.getByLabel(m['details.firstName'])).toHaveValue('');
    await screenIsPreview();
    await page.getByLabel(m['details.firstName']).fill('Ana');
    await page.getByLabel(m['details.lastName']).fill('Ruiz');
    await fillContact(page, language);
    await answerAll(page, guest.questions, language);
    const q = guest.questions.find((x) => x.type === 'yes_no' && x.allowedAnswer !== undefined);
    if (!q || q.type !== 'yes_no' || !q.blockedMessage) throw new Error('no stopping question');
    await page
      .getByRole('group', { name: localize(q.label, language) })
      .getByRole('radio', {
        name: q.allowedAnswer === 'no' ? m['questions.yes'] : m['questions.no'],
      })
      .check();
    // The stop comes at Continue, before the agreements (decision 0091).
    await page.getByRole('button', { name: m['common.continue'] }).click();

    // The site's own stop message.
    await expect(page.getByRole('heading', { name: m['blocked.title'] })).toBeVisible();
    await expect(page.getByText(localize(q.blockedMessage, language))).toBeVisible();
    await screenIsPreview();
    await shoot(page, `stop-${language}`);

    // Start again, the answer right this time, and through to the pass.
    await expect(page.getByRole('button', { name: m['blocked.back'] })).toHaveCount(0);
    await page.getByRole('button', { name: m['demo.tryAgain'] }).click();
    await page.getByRole('button', { name: localize(guest.name, language) }).click();
    await page.getByLabel(m['details.firstName']).fill('Ana');
    await page.getByLabel(m['details.lastName']).fill('Ruiz');
    await fillContact(page, language);
    await answerAll(page, guest.questions, language);
    await page
      .getByRole('group', { name: localize(q.label, language) })
      .getByRole('radio', {
        name: q.allowedAnswer === 'no' ? m['questions.no'] : m['questions.yes'],
      })
      .check();
    await page.getByRole('button', { name: m['common.continue'] }).click();
    for (let i = 0; i < guest.agreements.length; i++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    const pass = page.getByRole('region', { name: m['pass.title'] });
    await expect(pass.getByText(m['preview.passMark'], { exact: true })).toBeVisible();
    await expect(pass.getByText('Ana Ruiz')).toBeVisible();
    await expect(page.getByText(m['preview.passEnd'])).toBeVisible();
    // A preview pass has nothing to sign out of.
    await expect(page.getByRole('button', { name: m['pass.signOut'] })).toHaveCount(0);
    await screenIsPreview();
    await shoot(page, `pass-${language}`);

    // Nothing was saved: back on the site's own screens, no one is on site
    // and the log has no visit.
    await page.getByRole('link', { name: m['preview.exit'] }).last().click();
    await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
    await page.goto('/app/visits');
    await expect(page.getByRole('heading', { name: m['log.title'] })).toBeVisible();
    await expect(page.getByText('Ana Ruiz')).toHaveCount(0);
  });
}

test('a document step in the preview takes no file, and says so', async ({ page }, info) => {
  phonesOnly(info.project.name);
  if (!contractor || contractor.documents.length === 0)
    throw new Error('the starter pack’s contractor gives no document');
  const m = CATALOG.en;
  await signUpSite(page, 'preview-doc', 'starter');
  await page.getByRole('link', { name: m['preview.link'] }).click();
  await page.getByRole('button', { name: contractor.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Luis');
  await page.getByLabel(m['details.lastName']).fill('Mora');
  await fillContact(page, 'en');
  await answerAll(page, contractor.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByText(m['preview.document'])).toBeVisible();
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: m['preview.banner'] })).toHaveCount(1);
  await expectAccessible(page);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByLabel(m['agreement.typedOnly']).first()).toBeVisible();
});

test('without a session, the preview sends you to sign in', async ({ page }, info) => {
  phonesOnly(info.project.name);
  // Without a session the staff app sends the browser to sign in.
  await page.goto('/app/preview/00000000-0000-4000-8000-000000000000');
  await expect(page).toHaveURL(/\/login$/);
});
