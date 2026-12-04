// The visitor's whole journey on a phone, for every visitor type in every
// pack, in both languages: QR link, details, questions, each agreement with a
// drawn signature, pass, sign-out. Every screen must pass axe and fit the phone.
import { expect, test, type Page } from '@playwright/test';
import { LANGUAGES, localize, type Language } from '@app/shared/locale';
import type { Pack } from '@app/shared';
import { CATALOG, entryUrl, PACKS } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll, trackPageErrors } from './support.ts';

type PackQuestion = Pack['visitorTypes'][number]['questions'][number];

async function useLanguage(page: Page, language: Language) {
  await page.addInitScript((lang) => {
    localStorage.setItem('language', lang);
  }, language);
}

async function screenIsSound(page: Page) {
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
}

async function answer(page: Page, q: PackQuestion, language: Language) {
  const label = localize(q.label, language);
  const m = CATALOG[language];
  switch (q.type) {
    case 'text':
      await page.getByLabel(label).fill('Line 3');
      return;
    case 'yes_no': {
      const value = q.allowedAnswer ?? 'no';
      await page
        .getByRole('group', { name: label })
        .getByRole('radio', { name: value === 'yes' ? m['questions.yes'] : m['questions.no'] })
        .check();
      return;
    }
    case 'choice': {
      const first = q.options[0];
      if (!first) throw new Error(`${q.key} has no options`);
      await page
        .getByRole('group', { name: label })
        .getByRole('radio', { name: localize(first.label, language) })
        .check();
      return;
    }
  }
}

/**
 * Draws a stroke the way the device delivers it: touch pointer events on a
 * phone, mouse pointer events otherwise. Playwright's simulated mouse produces
 * no pointer events at all in WebKit's iPhone mode, so it cannot stand in for
 * a finger there.
 */
async function drawSignature(page: Page, pointerType: 'touch' | 'mouse') {
  const pad = page.locator('svg[role="img"]');
  const box = await pad.boundingBox();
  if (!box) throw new Error('signature pad is not visible');
  const points = [
    [0.15, 0.6],
    [0.3, 0.3],
    [0.45, 0.7],
    [0.6, 0.35],
    [0.8, 0.6],
  ] as const;
  const at = ([x, y]: readonly [number, number]) => ({
    pointerId: 7,
    pointerType,
    isPrimary: true,
    bubbles: true,
    cancelable: true,
    buttons: 1,
    clientX: box.x + box.width * x,
    clientY: box.y + box.height * y,
  });
  const [start, ...rest] = points;
  await pad.dispatchEvent('pointerdown', at(start));
  for (const p of rest) await pad.dispatchEvent('pointermove', at(p));
  await pad.dispatchEvent('pointerup', { ...at(points[points.length - 1] ?? start), buttons: 0 });
  // Fail here, at the drawing, if the pad did not record a stroke.
  await expect(pad.locator('path')).toHaveAttribute('d', /L/);
}

let visitor = 0;

for (const pack of PACKS) {
  for (const type of pack.visitorTypes) {
    for (const language of LANGUAGES) {
      test(`${pack.id} / ${type.key} / ${language}: sign in, pass, sign out`, async ({
        page,
      }, info) => {
        const m = CATALOG[language];
        const errors = trackPageErrors(page);
        const name = { first: `Ana${info.workerIndex}x${++visitor}`, last: 'Ruiz' };
        await useLanguage(page, language);
        await page.goto(entryUrl(pack.id));

        if (pack.visitorTypes.length > 1) {
          await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
          await screenIsSound(page);
          await page.getByRole('button', { name: localize(type.name, language) }).click();
        }

        await expect(page.getByRole('heading', { name: m['details.title'] })).toBeVisible();
        await page.getByLabel(m['details.firstName']).fill(name.first);
        await page.getByLabel(m['details.lastName']).fill(name.last);
        await screenIsSound(page);
        await page.getByRole('button', { name: m['common.continue'] }).click();

        if (type.questions.length) {
          await expect(page.getByRole('heading', { name: m['questions.title'] })).toBeVisible();
          for (const q of type.questions) await answer(page, q, language);
          await screenIsSound(page);
          await page.getByRole('button', { name: m['common.continue'] }).click();
        }

        for (const key of type.agreements) {
          const agreement = pack.agreements.find((a) => a.key === key);
          if (!agreement) throw new Error(`unknown agreement ${key}`);
          await expect(
            page.getByRole('heading', { name: localize(agreement.title, language) }),
          ).toBeVisible();
          await page.getByLabel(m['agreement.typeName']).fill(`${name.first} ${name.last}`);
          await drawSignature(page, info.project.use.hasTouch ? 'touch' : 'mouse');
          await screenIsSound(page);
          await page.getByRole('button', { name: m['agreement.sign'] }).click();
        }

        await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
        await expect(page.getByText(`${name.first} ${name.last}`)).toBeVisible();
        await screenIsSound(page);

        await page.getByRole('button', { name: m['pass.signOut'] }).click();
        await page.getByRole('button', { name: m['pass.confirmSignOut'] }).click();
        await expect(page.getByRole('heading', { name: m['pass.signedOut'] })).toBeVisible();
        await screenIsSound(page);
        expect(errors).toEqual([]);
      });
    }
  }
}

test('a failed screening question stops entry with the site’s message', async ({ page }) => {
  const pack = PACKS.find((p) =>
    p.visitorTypes.some((t) => t.questions.some((q) => q.type === 'yes_no' && q.allowedAnswer)),
  );
  test.skip(!pack, 'no pack has a screening question');
  if (!pack) return;
  const type = pack.visitorTypes.find((t) =>
    t.questions.some((q) => q.type === 'yes_no' && q.allowedAnswer),
  );
  const screening = type?.questions.find((q) => q.type === 'yes_no' && q.allowedAnswer);
  if (!type || screening?.type !== 'yes_no' || !screening.blockedMessage)
    throw new Error('no screening question');
  const m = CATALOG.en;

  await useLanguage(page, 'en');
  await page.goto(entryUrl(pack.id));
  await page.getByRole('button', { name: type.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Sam');
  await page.getByLabel(m['details.lastName']).fill('Lee');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (const q of type.questions) {
    if (q.key === screening.key) {
      const wrong = screening.allowedAnswer === 'no' ? m['questions.yes'] : m['questions.no'];
      await page
        .getByRole('group', { name: q.label.en })
        .getByRole('radio', { name: wrong })
        .check();
    } else await answer(page, q, 'en');
  }
  await page.getByRole('button', { name: m['common.continue'] }).click();
  for (let signed = 0; signed < type.agreements.length; signed++) {
    await page.getByLabel(m['agreement.typeName']).fill('Sam Lee');
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['blocked.title'] })).toBeVisible();
  await expect(page.getByText(screening.blockedMessage.en)).toBeVisible();
  await screenIsSound(page);
});

test('scanning the QR code again leads back to the pass, to sign out', async ({ page }) => {
  const pack = PACKS[0];
  const type = pack?.visitorTypes.find((t) =>
    t.questions.every((q) => q.type !== 'yes_no' || !q.allowedAnswer),
  );
  if (!pack || !type) throw new Error('no suitable visitor type');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await page.goto(entryUrl(pack.id));
  await page.getByRole('button', { name: type.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Lee');
  await page.getByLabel(m['details.lastName']).fill('Chan');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  if (type.questions.length) {
    for (const q of type.questions) await answer(page, q, 'en');
    await page.getByRole('button', { name: m['common.continue'] }).click();
  }
  for (let signed = 0; signed < type.agreements.length; signed++) {
    await page.getByLabel(m['agreement.typeName']).fill('Lee Chan');
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();

  await page.goto(entryUrl(pack.id));
  await expect(page.getByRole('heading', { name: m['entry.alreadySignedIn'] })).toBeVisible();
  await page.getByRole('button', { name: m['entry.viewPass'] }).click();
  await expect(page.getByText('Lee Chan')).toBeVisible();
});

test('a QR code that is not active says so, and nothing else', async ({ page }) => {
  await useLanguage(page, 'es');
  await page.goto('/e/AAAAAAAAAAAAAAAAAAAAAAAA');
  await expect(
    page.getByRole('heading', { name: CATALOG.es['entry.notFound.title'] }),
  ).toBeVisible();
  await screenIsSound(page);
});
