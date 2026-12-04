// The visitor's whole journey on a phone, for every visitor type in every
// pack, in both languages: QR link, details, questions, each agreement with a
// drawn signature, pass, sign-out. Every screen must pass axe and fit the phone.
import { expect, test } from '@playwright/test';
import { LANGUAGES, localize } from '@app/shared/locale';
import { answer, drawSignature, screenIsSound, useLanguage } from './flows.ts';
import { CATALOG, entryUrl, PACKS } from './packs.ts';
import { trackPageErrors } from './support.ts';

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
