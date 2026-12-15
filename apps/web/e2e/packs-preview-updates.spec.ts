// Packs after sign-up's choice (decision 0078), on phones, in both languages:
//
// - sign-up's "See what visitors will see" opens the chosen pack's visitor
//   screens in a new tab, ending on a PREVIEW pass, while the sign-up form
//   keeps what was typed;
// - a visitor type is copied, not yet offered; questions are reordered from
//   the list; the company and host fields are renamed, and a visitor sees the
//   new names in their language;
// - Setup's "Pack update available" and its page. Their two API answers are
//   stubbed here (a site's pack version cannot move inside one browser run);
//   the API suite applies a real update (test/api/pack-updates.test.ts).
import type { Page } from '@playwright/test';
import { localize } from '@app/shared/locale';
import { PackUpdate, PackUpdateApplied } from '@app/shared';
import { signUpSite } from './accounts.ts';
import { answerAll, fillContact, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';
import { expect, test } from './test.ts';

const food = PACKS.find((p) => p.id === 'food_plant');
const starter = PACKS.find((p) => p.id === 'starter');

// Set SCREENSHOTS=1 to refresh the PR's pictures.
const shoot = async (page: Page, project: string, name: string) => {
  if (process.env.SCREENSHOTS)
    await page.screenshot({
      path: `../../docs/screenshots/pack-preview-updates/${project}/${name}.png`,
      fullPage: true,
    });
};

const phonesOnly = (project: string) => {
  test.skip(!project.startsWith('phone'), 'phone screens: Android, and iPhone in CI');
};

/** Every visitor button at least 44 by 44 points (WCAG 2.5.8 asks 24; Apple's guide 44). */
async function visitorTargets(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('main button, footer button, main a, footer a')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { label: el.textContent.trim(), width: r.width, height: r.height };
      })
      .filter((b) => b.height < 43.5 || b.width < 43.5),
  );
  expect(small).toEqual([]);
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: sign-up's pack preview opens in a new tab and saves nothing`, async ({
    page,
    context,
  }, info) => {
    phonesOnly(info.project.name);
    if (!food) throw new Error('no food pack');
    const m = CATALOG[language];
    await useLanguage(page, language);
    await page.goto('/signup');
    await page.getByLabel(m['signup.company']).fill('Typed Foods');
    // No pack chosen yet: nothing to preview.
    await expect(page.getByRole('link', { name: m['signup.packPreview'] })).toHaveCount(0);
    await page.getByRole('radio', { name: localize(food.name, language), exact: true }).check();
    const link = page.getByRole('link', { name: m['signup.packPreview'] });
    // The setup chosen for them (lean, where the pack has one) is the one shown.
    await expect(link).toHaveAttribute('href', '/packs/food_plant/preview?setup=lean');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAccessibleName(
      `${m['signup.packPreview']} ${m['signup.packPreviewNewTab']}`,
    );
    await screenIsSound(page);
    await shoot(page, info.project.name, `signup-${language}`);

    const opened = context.waitForEvent('page');
    await link.click();
    const preview = await opened;
    await preview.waitForLoadState();
    const banner = preview.getByRole('status').filter({
      hasText: m['packPreview.banner'].replace('{pack}', localize(food.name, language)),
    });
    const sound = async (name: string) => {
      await expect(banner).toHaveCount(1);
      await expectAccessible(preview);
      await expectNoHorizontalScroll(preview);
      await visitorTargets(preview);
      await shoot(preview, info.project.name, `${name}-${language}`);
    };

    // The pack's own visitor types, in the person's language.
    const type = food.visitorTypes[0];
    if (!type) throw new Error('no type');
    await expect(
      preview.getByRole('button', { name: localize(type.name, language) }),
    ).toBeVisible();
    await sound('preview-types');
    await preview.getByRole('button', { name: localize(type.name, language) }).click();
    await preview.getByLabel(m['details.firstName']).fill('Ana');
    await preview.getByLabel(m['details.lastName']).fill('Ruiz');
    await fillContact(preview, language);
    // Lean: the essential questions.
    await answerAll(
      preview,
      type.questions.filter((q) => q.essential),
      language,
    );
    await sound('preview-details');
    await preview.getByRole('button', { name: m['common.continue'] }).click();
    if (type.documents.length) {
      await expect(preview.getByText(m['preview.document'])).toBeVisible();
      await preview.getByRole('button', { name: m['common.continue'] }).click();
    }
    const essential = food.agreements.filter((a) => a.essential && type.agreements.includes(a.key));
    for (let i = 0; i < essential.length; i++) {
      if (i === 0) await sound('preview-agreement');
      await preview.getByLabel(m['agreement.typedOnly']).check();
      await preview.getByRole('button', { name: m['agreement.sign'] }).click();
    }
    await expect(preview.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    const pass = preview.getByRole('region', { name: m['pass.title'] });
    await expect(pass.getByText(m['preview.passMark'], { exact: true })).toBeVisible();
    await expect(pass.getByText('Ana Ruiz')).toBeVisible();
    await expect(preview.getByText(m['packPreview.passEnd'])).toBeVisible();
    await sound('preview-pass');

    // The sign-up tab kept what was typed and chosen.
    await expect(page.getByLabel(m['signup.company'])).toHaveValue('Typed Foods');
    await expect(
      page.getByRole('radio', { name: localize(food.name, language), exact: true }),
    ).toBeChecked();
    await preview.getByRole('link', { name: m['packPreview.exit'] }).last().click();
    await expect(preview).toHaveURL(/\/signup$/);
  });

  test(`${language}: a type is copied, questions reordered, field names changed`, async ({
    page,
  }, info) => {
    // Also on the tablet: the details screen is the kiosk's too.

    const driver = starter?.visitorTypes.find((t) => t.key === 'driver');
    if (!driver) throw new Error('starter pack changed');
    const m = CATALOG[language];
    const site = await signUpSite(page, `editors-${language}-${info.project.name}`);
    await useLanguage(page, language);
    await page.goto('/app/setup');
    await expect(page.getByRole('heading', { name: m['setup.types'] })).toBeVisible();

    // Copy the driver type: the copy opens, named as a copy, not yet offered.
    await page.getByRole('link', { name: new RegExp(localize(driver.name, language)) }).click();
    await page.getByRole('button', { name: m['type.duplicate'] }).click();
    const copyName = `${localize(driver.name, language)} (${language === 'es' ? 'copia' : 'copy'})`;
    await expect(page.getByRole('heading', { level: 1, name: copyName })).toBeVisible();
    await expect(page.getByText(m['type.copyNotice'])).toBeVisible();
    await expect(page.getByRole('checkbox', { name: m['type.active'] })).not.toBeChecked();
    await screenIsSound(page);
    await shoot(page, info.project.name, `copy-${language}`);

    // Reorder from the list: the second question moves up, and stays there.
    const [first, second] = driver.questions;
    if (!first || !second) throw new Error('the driver type has fewer than two questions');
    const rows = page.locator('section').filter({ hasText: m['type.questions'] });
    await rows.getByRole('button', { name: m['question.moveUp'] }).nth(1).click();
    await expect(page.getByText(m['setup.unsaved'])).toBeVisible();
    await page.getByRole('button', { name: m['setup.save'] }).click();
    // Exact: "Saved" is inside "Unsaved changes", which stays on screen until
    // the save is answered, so a substring match passes while the PUT is in
    // flight and the reload cancels it.
    await expect(page.getByText(m['setup.saved'], { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(`1. ${localize(second.label, language)}`)).toBeVisible();
    await expect(page.getByText(`2. ${localize(first.label, language)}`)).toBeVisible();
    await screenIsSound(page);
    await shoot(page, info.project.name, `reordered-${language}`);

    // Rename the company and host fields, in both languages.
    await page.goto('/app/setup');
    await page.getByText(m['fieldLabels.title']).click();
    const company = page.getByRole('group', {
      name: m['fieldLabels.company'].replace('{default}', m['details.company']),
    });
    await company.getByLabel(m['setup.english']).fill('Carrier');
    await company.getByLabel(m['setup.spanish']).fill('Transportista');
    const host = page.getByRole('group', {
      name: m['fieldLabels.host'].replace('{default}', m['details.host']),
    });
    await host.getByLabel(m['setup.english']).fill('Dock office');
    await screenIsSound(page);
    await page.locator('details').getByRole('button', { name: m['setup.save'] }).click();
    await expect(page.getByText(m['fieldLabels.saved'])).toBeVisible();
    await screenIsSound(page);
    await shoot(page, info.project.name, `field-names-${language}`);

    // A visitor sees the site's names in their language; with no Spanish
    // name for the host field, a Spanish visitor sees ours in Spanish.
    await page.goto(site.qrPath);
    await page.getByRole('button', { name: localize(driver.name, language) }).click();
    await expect(page.getByLabel(language === 'es' ? 'Transportista' : 'Carrier')).toBeVisible();
    await expect(
      page.getByLabel(language === 'es' ? m['details.host'] : 'Dock office', { exact: false }),
    ).toBeVisible();
    await fillContact(page, language);
    await answerAll(page, driver.questions, language);
    await screenIsSound(page);
    await shoot(page, info.project.name, `visitor-field-names-${language}`);
  });

  test(`${language}: Setup offers a pack update, and applies it on the owner's tap`, async ({
    page,
  }, info) => {
    phonesOnly(info.project.name);
    const m = CATALOG[language];
    await signUpSite(page, `update-${language}-${info.project.name}`);
    await useLanguage(page, language);
    const packName = { en: 'Other site (general rules)', es: 'Otro sitio (reglas generales)' };
    const current = PackUpdate.parse({ status: 'current', packName, version: 2 });
    const available = PackUpdate.parse({
      status: 'available',
      packName,
      fromVersion: 1,
      toVersion: 2,
      changes: [
        {
          kind: 'agreement_reworded',
          typeName: null,
          subject: { en: 'Site rules', es: 'Reglas del sitio' },
          outcome: 'apply',
        },
        {
          kind: 'question_added',
          typeName: { en: 'Guest', es: 'Invitado' },
          subject: { en: 'Who is walking with you?', es: '¿Quién le acompaña?' },
          outcome: 'apply',
        },
        {
          kind: 'agreement_reworded',
          typeName: null,
          subject: { en: 'Confidentiality', es: 'Confidencialidad' },
          outcome: 'yours',
        },
        {
          kind: 'question_removed',
          typeName: { en: 'Contractor', es: 'Contratista' },
          subject: { en: 'Hot work?', es: '¿Trabajo en caliente?' },
          outcome: 'kept',
        },
      ],
    });
    let applied = false;
    await page.route('**/api/staff/pack-update', async (route) => {
      if (route.request().method() === 'POST') {
        expect(route.request().postDataJSON()).toEqual({ fromVersion: 1, toVersion: 2 });
        applied = true;
        await route.fulfill({
          json: PackUpdateApplied.parse({
            applied: 2,
            kept: 2,
            update: current,
          }),
        });
      } else {
        await route.fulfill({
          json: applied ? current : available,
        });
      }
    });

    await page.goto('/app/setup');
    const card = page.getByRole('region', { name: m['packUpdate.title'] });
    await expect(card).toBeVisible();
    await screenIsSound(page);
    await shoot(page, info.project.name, `update-card-${language}`);
    await card.getByRole('link', { name: m['packUpdate.see'] }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: m['packUpdate.pageTitle'] }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: m['packUpdate.willChange'] })).toBeVisible();
    await expect(page.getByText(m['packUpdate.outcome.yours'])).toBeVisible();
    await expect(page.getByText(m['packUpdate.outcome.kept'])).toBeVisible();
    // Nothing is applied by looking.
    expect(applied).toBe(false);
    await screenIsSound(page);
    await shoot(page, info.project.name, `update-page-${language}`);

    await page.getByRole('button', { name: m['packUpdate.apply'] }).click();
    await expect(
      page.getByText(m['packUpdate.applied'].replace('{applied}', '2').replace('{kept}', '2')),
    ).toBeVisible();
    expect(applied).toBe(true);
    await screenIsSound(page);
    await shoot(page, info.project.name, `update-applied-${language}`);
    await page.goto('/app/setup');
    await expect(page.getByRole('heading', { name: m['setup.types'] })).toBeVisible();
    await expect(page.getByRole('region', { name: m['packUpdate.title'] })).toHaveCount(0);
  });
}
