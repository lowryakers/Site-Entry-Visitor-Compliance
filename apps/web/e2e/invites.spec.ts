// Pre-registration invites (decision 0088), in a browser, in English and
// Spanish: staff invite a contractor; the contractor opens the emailed link on
// their phone, gives details, adds the certificate and signs before arriving;
// at the gate the poster recognises the phone, the screening questions are
// asked fresh, and Sign in gives the pass. An ended invite says so.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { localize } from '@app/shared/locale';
import { shownQuestions } from '@app/shared/rules';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { answer, giveDocuments, screenIsSound, targetsFitTheDevice, useLanguage } from './flows.ts';
import { latestInviteTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';
import { phone } from './reuse.ts';
import { inviteEn } from '../src/i18n/invite-en.ts';
import { inviteEs } from '../src/i18n/invite-es.ts';

const INVITE = { en: inviteEn, es: inviteEs } as const;
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname, fullPage: true });
};

const food = PACKS.find((p) => p.id === 'food_plant');
const contractor = food?.visitorTypes.find((t) => t.key === 'contractor');

/** Every visible button on a visitor's screen is at least 44 by 44 points. */
async function buttonsAreBigEnough(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button, [role=button], input[type=submit]')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ label: el.textContent.trim(), box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 43.5 || box.height < 43.5)
      .map(({ label, box }) => `${label} ${String(box.width)}x${String(box.height)}`),
  );
  expect(small).toEqual([]);
}

async function visitorScreen(page: Page, name: string) {
  await screenIsSound(page);
  await targetsFitTheDevice(page);
  await buttonsAreBigEnough(page);
  await shot(page, name);
}

test.skip(({ isMobile }) => !isMobile, 'a visitor’s own phone, and staff on theirs');

for (const language of ['en', 'es'] as const) {
  test(`${language}: an invited contractor signs before arriving and is at the gate in the questions and one tap`, async ({
    page: owner,
    browser,
  }, info) => {
    if (!food || !contractor) throw new Error('food plant pack changed');
    const l = CATALOG[language];
    const i = INVITE[language];
    const device = info.project.name;
    await useLanguage(owner, language);
    const site = await signUpSiteByRequest(owner, `invite-${language}-${device}`, 'food_plant');

    // Staff: name, email, type (the day is today already), Send.
    const email = `ana-${language}-${device}-${Date.now()}@example.com`;
    await owner.goto('/app/invites');
    await expect(owner.getByRole('heading', { level: 1, name: l['invites.title'] })).toBeVisible();
    await screenIsSound(owner);
    await shot(owner, `invites-staff-${language}-${device}`);
    await owner.getByLabel(l['invites.name']).fill('Ana Ruiz');
    await owner.getByLabel(l['invites.email']).fill(email);
    await owner
      .getByRole('group', { name: l['invites.type'] })
      .getByRole('radio', { name: contractor.name[language] })
      .check();
    await owner
      .getByRole('group', { name: l['invites.language'] })
      .getByRole('radio', { name: language === 'es' ? 'Español' : 'English' })
      .check();
    await owner.getByRole('button', { name: l['invites.send'] }).click();
    await expect(owner.getByText(l['invites.sent'].replace('{email}', email))).toBeVisible();
    await expect(owner.getByTestId('invite-row').filter({ hasText: email })).toContainText(
      l['invites.status.sent'],
    );

    // The visitor, on their own phone, from the email.
    const link = await latestInviteTo(email);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);
    await page.goto(link);
    await expect(page.getByRole('heading', { name: i['invite.intro.title'] })).toBeVisible();
    // The link leaves the address bar once read.
    await expect(page).toHaveURL(/\/i$/);
    // No screening question on the invite: they are asked at the gate.
    for (const q of contractor.questions)
      await expect(page.getByText(localize(q.label, language))).toHaveCount(0);
    await expect(page.getByLabel(l['details.firstName'])).toHaveValue('Ana');
    await expect(page.getByLabel(l['details.lastName'])).toHaveValue('Ruiz');
    await visitorScreen(page, `invite-details-${language}-${device}`);
    await page.getByLabel(l['details.company']).fill('Ruiz Electric');
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await giveDocuments(page, contractor.documents, language, { check: true });
    for (const key of contractor.agreements) {
      const title = food.agreements.find((a) => a.key === key)?.title[language] ?? key;
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await page.getByLabel(l['agreement.typedOnly']).check();
      await page.getByRole('button', { name: l['agreement.sign'] }).click();
    }
    await expect(page.getByRole('heading', { name: i['invite.done.title'] })).toBeVisible();
    await visitorScreen(page, `invite-done-${language}-${device}`);

    // Staff see it ready.
    await owner.reload();
    await expect(owner.getByTestId('invite-row').filter({ hasText: email })).toContainText(
      l['invites.status.ready'],
    );

    // Nothing of the questions is on the phone (decision 0021).
    const kept = await page.evaluate(() =>
      Object.keys(localStorage)
        .map((k) => `${k}=${localStorage.getItem(k) ?? ''}`)
        .join('\n')
        .toLowerCase(),
    );
    for (const q of contractor.questions) expect(kept).not.toContain(`"${q.key.toLowerCase()}"`);

    // At the gate: the poster recognises the phone. The questions, fresh; Sign in.
    await page.goto(site.qrPath);
    await expect(
      page.getByRole('heading', { name: i['invite.welcome.title'].replace('{name}', 'Ana') }),
    ).toBeVisible();
    await expect(page.getByText(i['invite.welcome.ready'])).toBeVisible();
    // Everything was done before arriving: nothing new to sign or add.
    await expect(page.getByRole('heading', { name: l['welcome.newTitle'] })).toHaveCount(0);
    await visitorScreen(page, `invite-gate-${language}-${device}`);
    let actions = 0;
    let questions = 0;
    const given: Record<string, string> = {};
    for (const q of contractor.questions) {
      if (!shownQuestions(contractor.questions, given).includes(q)) continue;
      const group = page.getByRole('group', { name: localize(q.label, language) });
      if (q.type !== 'text')
        await expect(group.getByRole('radio', { checked: true })).toHaveCount(0);
      given[q.key] = await answer(page, q, language);
      questions += 1;
      actions += 1;
    }
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    actions += 1;
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    expect(actions - questions).toBeLessThanOrEqual(1);
    await info.attach(`invited-at-gate-${language}`, {
      body: JSON.stringify({ actions, questions }),
      contentType: 'application/json',
    });

    // The visit holds the invite's signatures, marked before arrival.
    await owner.reload();
    const row = owner.getByTestId('invite-row').filter({ hasText: email });
    await expect(row).toContainText(l['invites.status.arrived']);
    await row.getByRole('link', { name: l['invites.openVisit'] }).click();
    await expect(owner.getByText(l['visit.beforeArrival'])).toHaveCount(
      contractor.agreements.length,
    );

    // The link is used: it says so.
    const again = await phone(browser, info.project.use.baseURL ?? '', language);
    await again.goto(link);
    await expect(again.getByRole('heading', { name: i['invite.arrived.title'] })).toBeVisible();
  });

  test(`${language}: an ended invite says so, on the link`, async ({
    page: owner,
    browser,
  }, info) => {
    if (!food || !contractor) throw new Error('food plant pack changed');
    const i = INVITE[language];
    const device = info.project.name;
    await useLanguage(owner, 'en');
    await signUpSiteByRequest(owner, `invite-end-${language}-${device}`, 'food_plant');
    const email = `ended-${language}-${device}-${Date.now()}@example.com`;
    const origin = new URL(
      owner.url() === 'about:blank' ? (info.project.use.baseURL ?? '') : owner.url(),
    ).origin;
    const types = (await (await owner.request.get('/api/staff/invites')).json()) as {
      today: string;
      visitorTypes: { id: string }[];
    };
    const made = await owner.request.post('/api/staff/invites', {
      headers: { origin },
      data: {
        name: 'Ana Ruiz',
        email,
        visitorTypeId: types.visitorTypes[0]?.id,
        visitOn: types.today,
        language,
      },
    });
    expect(made.status()).toBe(200);
    const { id } = (await made.json()) as { id: string };
    const link = await latestInviteTo(email);
    const canceled = await owner.request.post(`/api/staff/invites/${id}/cancel`, {
      headers: { origin },
      data: {},
    });
    expect(canceled.status()).toBe(200);
    const page = await phone(browser, info.project.use.baseURL ?? '', language);
    await page.goto(link);
    await expect(page.getByRole('heading', { name: i['invite.canceled.title'] })).toBeVisible();
    await expect(page.getByText(i['invite.canceled.body'])).toBeVisible();
    await screenIsSound(page);
    await shot(page, `invite-ended-${language}-${device}`);
  });
}
