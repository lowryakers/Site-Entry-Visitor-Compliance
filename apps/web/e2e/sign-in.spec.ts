// The visitor's whole journey on a phone, for every visitor type in every
// pack, in both languages: QR link, details, questions, each agreement with a
// drawn signature, pass, sign-out. Every screen must pass axe and fit the phone.
import { expect, test } from './test.ts';
import { LANGUAGES, localize } from '@app/shared/locale';
import {
  answer,
  answerAll,
  drawSignature,
  expectStep,
  fillContact,
  giveDocuments,
  screenIsSound,
  scrollHintIsHonest,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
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
        // Every screen says where the visitor is: the type (when there is a
        // choice), details, each document, each agreement.
        const typeSteps = pack.visitorTypes.length > 1 ? 1 : 0;
        const steps = (t: typeof type) => typeSteps + 1 + t.documents.length + t.agreements.length;
        const total = steps(type);

        if (pack.visitorTypes.length > 1) {
          await expect(page.getByRole('heading', { name: m['entry.chooseType'] })).toBeVisible();
          if (new Set(pack.visitorTypes.map(steps)).size === 1)
            await expectStep(page, language, 1, total);
          else await expect(page.getByText(m['step.first'], { exact: true })).toBeVisible();
          await screenIsSound(page);
          await page.getByRole('button', { name: localize(type.name, language) }).click();
        }

        await expect(page.getByRole('heading', { name: m['details.title'] })).toBeVisible();
        if (total > 1) await expectStep(page, language, typeSteps + 1, total);
        // Nothing is folded away: the contact group, host and company are all in view.
        await expect(page.getByText(m['details.contactLegend'])).toBeVisible();
        await expect(page.getByLabel(m['details.host'])).toBeVisible();
        await expect(page.getByLabel(m['details.company'])).toBeVisible();
        await page.getByLabel(m['details.firstName']).fill(name.first);
        await page.getByLabel(m['details.lastName']).fill(name.last);
        await fillContact(page, language);
        // The site's questions are on the same screen as the visitor's details.
        if (type.questions.length) {
          await expect(page.getByRole('heading', { name: m['questions.title'] })).toBeVisible();
          await answerAll(page, type.questions, language);
        }
        await screenIsSound(page);
        await targetsFitTheDevice(page);
        await page.getByRole('button', { name: m['common.continue'] }).click();
        await giveDocuments(page, type.documents, language, { check: true });

        for (const [i, key] of type.agreements.entries()) {
          const agreement = pack.agreements.find((a) => a.key === key);
          if (!agreement) throw new Error(`unknown agreement ${key}`);
          await expect(
            page.getByRole('heading', { name: localize(agreement.title, language) }),
          ).toBeVisible();
          await expectStep(page, language, total - type.agreements.length + 1 + i, total);
          // The name just given is already there; the visitor only draws and signs.
          await expect(page.getByLabel(m['agreement.typeName'])).toHaveValue(
            `${name.first} ${name.last}`,
          );
          await scrollHintIsHonest(page, language);
          await drawSignature(page, info.project.use.hasTouch ? 'touch' : 'mouse');
          await screenIsSound(page);
          await targetsFitTheDevice(page);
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
  await fillContact(page, 'en');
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
  await giveDocuments(page, type.documents, 'en');
  for (let signed = 0; signed < type.agreements.length; signed++) {
    await page.getByLabel(m['agreement.typeName']).fill('Sam Lee');
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['blocked.title'] })).toBeVisible();
  await expect(page.getByText(screening.blockedMessage.en)).toBeVisible();
  await screenIsSound(page);

  // A mistaken tap: back to the details with everything kept, and the right
  // answer lets them through.
  await page.getByRole('button', { name: m['blocked.back'] }).click();
  await expect(page.getByLabel(m['details.firstName'])).toHaveValue('Sam');
  const allowed = screening.allowedAnswer === 'no' ? m['questions.no'] : m['questions.yes'];
  await page
    .getByRole('group', { name: screening.label.en })
    .getByRole('radio', { name: allowed })
    .check();
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, type.documents, 'en');
  for (let signed = 0; signed < type.agreements.length; signed++) {
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
});

test('scanning the QR code again leads back to the pass, to sign out', async ({ page }) => {
  // The shared answers always pass screening, so any visitor type will do.
  const pack = PACKS[0];
  const type = pack?.visitorTypes[0];
  if (!pack || !type) throw new Error('no visitor type');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await page.goto(entryUrl(pack.id));
  await page.getByRole('button', { name: type.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Lee');
  await page.getByLabel(m['details.lastName']).fill('Chan');
  await fillContact(page, 'en');
  await answerAll(page, type.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, type.documents, 'en');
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

test('a question appears only when an earlier answer calls for it', async ({ page }) => {
  const pack = PACKS.find((p) => p.visitorTypes.some((t) => t.questions.some((q) => q.showIf)));
  test.skip(!pack, 'no pack has a conditional question');
  if (!pack) return;
  const type = pack.visitorTypes.find((t) => t.questions.some((q) => q.showIf));
  const conditional = type?.questions.find((q) => q.showIf);
  const trigger = type?.questions.find((q) => q.key === conditional?.showIf?.question);
  if (!type || !conditional?.showIf || trigger?.type !== 'yes_no')
    throw new Error('unsupported condition');
  const m = CATALOG.en;

  await useLanguage(page, 'en');
  await page.goto(entryUrl(pack.id));
  await page.getByRole('button', { name: type.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Kai');
  await page.getByLabel(m['details.lastName']).fill('Moana');
  await fillContact(page, 'en');

  const triggerGroup = page.getByRole('group', { name: trigger.label.en });
  const conditionalLabel = page.getByText(conditional.label.en);
  const other = conditional.showIf.equals === 'yes' ? m['questions.no'] : m['questions.yes'];
  const match = conditional.showIf.equals === 'yes' ? m['questions.yes'] : m['questions.no'];
  await triggerGroup.getByRole('radio', { name: other }).check();
  await expect(conditionalLabel).toBeHidden();
  await triggerGroup.getByRole('radio', { name: match }).check();
  await expect(conditionalLabel).toBeVisible();
  await screenIsSound(page);
});

test('a returning visitor’s details are remembered on their own phone, and can be cleared', async ({
  page,
}) => {
  const pack = PACKS[0];
  const type = pack?.visitorTypes[0];
  if (!pack || !type) throw new Error('no visitor type');
  const m = CATALOG.en;
  await useLanguage(page, 'en');

  const signIn = async () => {
    await page.getByRole('button', { name: type.name.en }).click();
    await answerAll(page, type.questions, 'en');
    await page.getByRole('button', { name: m['common.continue'] }).click();
    await giveDocuments(page, type.documents, 'en');
    for (let signed = 0; signed < type.agreements.length; signed++) {
      await page.getByLabel(m['agreement.typedOnly']).check();
      await page.getByRole('button', { name: m['agreement.sign'] }).click();
    }
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  };

  await page.goto(entryUrl(pack.id));
  await page.getByRole('button', { name: type.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill('Diaz');
  await fillContact(page, 'en', { phone: '+1 (435) 851-0275', email: 'rosa@example.com' });
  await page.getByLabel(m['details.company']).fill('Diaz Electric');
  await page.getByRole('button', { name: m['common.back'] }).click();
  await signIn();

  // Next visit, same phone: everything is filled in already, behind Edit on
  // "Welcome back" (decision 0081).
  await page.goto(entryUrl(pack.id));
  await page.getByRole('button', { name: m['entry.someoneElse'] }).click();
  await page.getByRole('button', { name: m['welcome.change'] }).click();
  await page.getByRole('button', { name: type.name.en }).click();
  await expect(page.getByLabel(m['details.firstName'])).toHaveValue('Rosa');
  await expect(page.getByLabel(m['details.company'])).toHaveValue('Diaz Electric');
  await expect(page.getByLabel(m['details.phone'])).toHaveValue('+1 (435) 851-0275');
  await expect(page.getByLabel(m['details.email'])).toHaveValue('rosa@example.com');
  await screenIsSound(page);

  // Someone else on the same phone starts fresh.
  await page
    .getByRole('button', { name: m['details.notYou'].replace('{name}', 'Rosa Diaz') })
    .click();
  await expect(page.getByLabel(m['details.firstName'])).toHaveValue('');
  await expect(page.getByLabel(m['details.phone'])).toHaveValue('');
  await expect(page.getByLabel(m['details.email'])).toHaveValue('');
});

test('long agreement wording says there is more to read, and signing does not wait for it', async ({
  page,
}) => {
  const pack = PACKS.find((p) => p.id === 'starter');
  const type = pack?.visitorTypes.find((t) => t.agreements.length > 0);
  if (!pack || !type) throw new Error('starter pack has no agreement');
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  await page.goto(entryUrl(pack.id));
  await page.getByRole('button', { name: type.name.en }).click();
  await page.getByLabel(m['details.firstName']).fill('Long');
  await page.getByLabel(m['details.lastName']).fill('Read');
  await fillContact(page, 'en');
  await answerAll(page, type.questions, 'en');
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await giveDocuments(page, type.documents, 'en');
  // A small window, so the wording is certainly taller than its box.
  await page.setViewportSize({ width: 360, height: 560 });
  expect(await scrollHintIsHonest(page, 'en')).toBe(true);
  await screenIsSound(page);
});
