// A stop answer ends the sign-in at the questions screen (decision 0091), in
// all four ways a visitor meets the questions: a first visit at the QR poster,
// "Welcome back", the invite at the gate, and the kiosk tablet. For each:
// (a) a stop answer, then Continue, is the stop screen; (b) no later screen
// and no later request follow it; (c) the site keeps only "stopped", and
// nothing of the answer is on the phone; (d) an answer changed back before
// Continue lets the sign-in go ahead as usual. Each site has a safety video
// (decision 0089): never shown after a stop, watched by those who go on.
// In English and Spanish.
import type { Browser, Page, Request, TestInfo } from '@playwright/test';
import type { RefusedSignIn, VisitSummary } from '@app/shared';
import type { Language } from '@app/shared/locale';
import { localize } from '@app/shared/locale';
import { shownQuestions } from '@app/shared/rules';
import { mkdirSync } from 'node:fs';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import {
  answer,
  buttonsAreBigEnough,
  fillContact,
  giveDocuments,
  screenIsSound,
  targetsFitTheDevice,
  toFullForm,
  useLanguage,
} from './flows.ts';
import { latestInviteTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';
import { inviteEn } from '../src/i18n/invite-en.ts';
import { inviteEs } from '../src/i18n/invite-es.ts';
import { videoEn } from '../src/i18n/video-en.ts';
import { videoEs } from '../src/i18n/video-es.ts';
import { addVideoByRequest } from './safety-video-setup.ts';

const food = PACKS.find((p) => p.id === 'food_plant');
const contractor = food?.visitorTypes.find((t) => t.key === 'contractor');
const visitor = food?.visitorTypes.find((t) => t.key === 'visitor');
type Type = NonNullable<typeof contractor>;
type Q = Type['questions'][number];

/** A visitor's own device, as this project has it: its own storage and address. */
async function onDevice(browser: Browser, info: TestInfo, language: Language) {
  const u = info.project.use;
  const context = await browser.newContext({
    baseURL: u.baseURL ?? '',
    serviceWorkers: 'block',
    ...(u.viewport ? { viewport: u.viewport } : {}),
    ...(u.userAgent ? { userAgent: u.userAgent } : {}),
    ...(u.deviceScaleFactor ? { deviceScaleFactor: u.deviceScaleFactor } : {}),
    ...(u.isMobile !== undefined ? { isMobile: u.isMobile } : {}),
    ...(u.hasTouch !== undefined ? { hasTouch: u.hasTouch } : {}),
  });
  const page = await context.newPage();
  await useLanguage(page, language);
  return page;
}

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
async function visitorScreen(page: Page, name: string) {
  await screenIsSound(page);
  await targetsFitTheDevice(page);
  await buttonsAreBigEnough(page);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname, fullPage: true });
}

const stops = (q: Q): q is Extract<Q, { type: 'yes_no' }> =>
  q.type === 'yes_no' && q.allowedAnswer !== undefined;

const radio = (
  page: Page,
  q: Extract<Q, { type: 'yes_no' }>,
  language: Language,
  allowed: boolean,
) => {
  const l = CATALOG[language];
  const yes = (q.allowedAnswer === 'yes') === allowed;
  return page
    .getByRole('group', { name: localize(q.label, language) })
    .getByRole('radio', { name: yes ? l['questions.yes'] : l['questions.no'] });
};

/**
 * Answers every question as the suites do, then the first one that can stop
 * entry so it stops; with `changeBack`, put right again before Continue.
 * Tapping an answer does nothing by itself: the questions stay on screen.
 */
async function answerWithStop(page: Page, type: Type, language: Language, changeBack = false) {
  const given: Record<string, string> = {};
  for (const q of type.questions)
    if (shownQuestions(type.questions, given).includes(q))
      given[q.key] = await answer(page, q, language);
  const q = shownQuestions(type.questions, given).find(stops);
  if (!q || !stops(q)) throw new Error(`${type.key} has no stopping question`);
  const heading = await page.getByRole('heading', { level: 1 }).textContent();
  await radio(page, q, language, false).check();
  // Nothing happens on the tap: no stop screen, the same screen.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading ?? '');
  if (changeBack) await radio(page, q, language, true).check();
  return q;
}

/** Every request the page sends to the API, in order. */
function watchRequests(page: Page) {
  const sent: string[] = [];
  page.on('request', (r: Request) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/api/')) sent.push(`${r.method()} ${url.pathname}`);
  });
  return sent;
}

/** (a), (b): the stop screen, with nothing after it and no way on. */
async function expectStopped(
  page: Page,
  sent: string[],
  type: Type,
  q: Extract<Q, { type: 'yes_no' }>,
  language: Language,
) {
  const l = CATALOG[language];
  await expect(page.getByRole('heading', { name: l['blocked.title'] })).toBeVisible();
  if (q.blockedMessage)
    await expect(page.getByText(localize(q.blockedMessage, language))).toBeVisible();
  await expect(page.getByText(l['blocked.contact'])).toBeVisible();
  // No way back to change the answer, and no way on.
  await expect(page.getByRole('button', { name: l['blocked.back'] })).toHaveCount(0);
  await expect(page.getByRole('button', { name: l['common.continue'] })).toHaveCount(0);
  // The site decided: its screening check was asked, and nothing after it.
  const at = sent.findIndex((s) => /^POST \/api\/entry\/[^/]+\/screening$/.test(s));
  expect(at, sent.join('\n')).toBeGreaterThanOrEqual(0);
  // Long enough for anything still to come to have been sent.
  await page.waitForTimeout(1500);
  const after = sent.slice(at + 1);
  expect(
    after.filter((s) => /\/(visits|uploads|returning|invite|safety-video|video-tickets)\b/.test(s)),
    after.join('\n'),
  ).toEqual([]);
  // No later step's screen.
  for (const kind of type.documents)
    await expect(page.getByRole('heading', { name: l[`document.${kind}.title`] })).toHaveCount(0);
  for (const key of type.agreements) {
    const title = food?.agreements.find((a) => a.key === key)?.title[language] ?? key;
    await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { name: l['pass.title'] })).toHaveCount(0);
  // The site has a safety video (decision 0089): never after a stop.
  const v = VIDEO[language];
  await expect(page.getByRole('heading', { name: v['video.title'] })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: v['video.first.title'] })).toHaveCount(0);
  await expect(page.locator('video')).toHaveCount(0);
}

const VIDEO = { en: videoEn, es: videoEs } as const;

/**
 * A visitor who passed: the site's safety video comes, played to the end, then
 * Continue. Shows the site in these tests has a video, so "no video after a
 * stop" is a real check.
 */
async function watchVideo(page: Page, language: Language) {
  await expect(page.getByRole('heading', { name: VIDEO[language]['video.title'] })).toBeVisible();
  const player = page.locator('video');
  await expect
    .poll(() => player.evaluate((e: HTMLVideoElement) => e.readyState))
    .toBeGreaterThan(0);
  await player.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await expect(player).toHaveAttribute('data-watched', 'true', { timeout: 15_000 });
  await page.getByTestId('video-continue').click();
}

/**
 * (c): nothing of the questions on the phone (decision 0021). A kiosk keeps
 * the site's form itself, questions included, to sign people in with no
 * signal (decision 0090): that one entry may name them, but never holds an
 * answer ("key": value). Everything else holds nothing of them.
 */
async function nothingKept(page: Page, type: Type) {
  const entries = await page.evaluate(() =>
    Object.keys(localStorage).map((k) => ({
      key: k,
      text: `${k}=${localStorage.getItem(k) ?? ''}`.toLowerCase(),
    })),
  );
  const form = entries.filter((e) => e.key.startsWith('entrisa:kiosk:config:'));
  const kept = entries
    .filter((e) => !form.includes(e))
    .map((e) => e.text)
    .join('\n');
  for (const q of type.questions) {
    expect(kept).not.toContain(`"${q.key.toLowerCase()}"`);
    expect(kept).not.toContain(q.label.en.toLowerCase());
    for (const f of form) expect(f.text).not.toContain(`"${q.key.toLowerCase()}":`);
  }
}

/** (c): the site keeps one refusal, a name and a type only, and no visit for it. */
async function siteKeptOnlyStopped(owner: Page, name: string, visitsBefore: number) {
  const refused = (await (
    await owner.request.get('/api/staff/refusals')
  ).json()) as RefusedSignIn[];
  const theirs = refused.filter((r) => r.visitorName === name);
  expect(theirs).toHaveLength(1);
  expect(Object.keys(theirs[0] ?? {}).sort()).toEqual([
    'id',
    'refusedAt',
    'visitorName',
    'visitorTypeName',
  ]);
  const visits = (await (await owner.request.get('/api/staff/visits')).json()) as VisitSummary[];
  expect(visits.filter((v) => v.visitorName === name)).toHaveLength(visitsBefore);
}

const visitCount = async (owner: Page, name: string) =>
  ((await (await owner.request.get('/api/staff/visits')).json()) as VisitSummary[]).filter(
    (v) => v.visitorName === name,
  ).length;

async function signAll(page: Page, type: Type, language: Language) {
  const l = CATALOG[language];
  for (let i = 0; i < type.agreements.length; i++) {
    await page.getByLabel(l['agreement.typedOnly']).check();
    await page.getByRole('button', { name: l['agreement.sign'] }).click();
  }
}

/** A first visit's details screen for the type, filled in up to the questions. */
async function details(page: Page, path: string, type: Type, language: Language, first: string) {
  const l = CATALOG[language];
  await page.goto(path);
  const choose = page.getByRole('button', { name: type.name[language] });
  await toFullForm(page, language, choose);
  await choose.click();
  await page.getByLabel(l['details.firstName']).fill(first);
  await page.getByLabel(l['details.lastName']).fill('Ruiz');
  await fillContact(page, language);
}

for (const language of ['en', 'es'] as const) {
  const l = CATALOG[language];

  test(`${language}: first visit at the QR poster: a stop answer ends the sign-in at the questions`, async ({
    page: owner,
    browser,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'a visitor’s own phone');
    if (!contractor) throw new Error('food plant pack changed');
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `stop-first-${language}-${device}`, 'food_plant');
    await addVideoByRequest(owner);

    const page = await onDevice(browser, info, language);
    const sent = watchRequests(page);
    await details(page, site.qrPath, contractor, language, 'Ana');
    const q = await answerWithStop(page, contractor, language);
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await expectStopped(page, sent, contractor, q, language);
    await visitorScreen(page, `stop-screen-${language}-${device}`);
    await nothingKept(page, contractor);
    await siteKeptOnlyStopped(owner, 'Ana Ruiz', 0);

    // (d) Someone else changes the answer back before Continue: on as usual.
    const next = await onDevice(browser, info, language);
    await details(next, site.qrPath, contractor, language, 'Bea');
    await answerWithStop(next, contractor, language, true);
    await next.getByRole('button', { name: l['common.continue'] }).click();
    await giveDocuments(next, contractor.documents, language);
    await watchVideo(next, language);
    await signAll(next, contractor, language);
    await expect(next.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    expect(await visitCount(owner, 'Bea Ruiz')).toBe(1);
    const refused = (await (
      await owner.request.get('/api/staff/refusals')
    ).json()) as RefusedSignIn[];
    expect(refused.filter((r) => r.visitorName === 'Bea Ruiz')).toEqual([]);
  });

  test(`${language}: "Welcome back": a stop answer ends the sign-in at the questions`, async ({
    page: owner,
    browser,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'a visitor’s own phone');
    if (!visitor) throw new Error('food plant pack changed');
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(owner, `stop-back-${language}-${device}`, 'food_plant');
    const page = await onDevice(browser, info, language);

    // A first visit, so the phone remembers them.
    await details(page, site.qrPath, visitor, language, 'Ana');
    await answerWithStop(page, visitor, language, true);
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await signAll(page, visitor, language);
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    await page.getByRole('button', { name: l['pass.signOut'] }).click();
    await page.getByRole('button', { name: l['pass.confirmSignOut'] }).click();
    await expect(page.getByRole('heading', { name: l['pass.signedOut'] })).toBeVisible();
    // The site adds a safety video now: this phone has not watched it.
    await addVideoByRequest(owner);

    // Back again: "Welcome back", the questions fresh, a stop answer, Sign in.
    const sent = watchRequests(page);
    await page.goto(site.qrPath);
    await expect(
      page.getByRole('heading', { name: l['welcome.title'].replace('{name}', 'Ana') }),
    ).toBeVisible();
    // The agreements are asked for every visit: they would come after Sign in.
    await expect(page.getByRole('heading', { name: l['welcome.newTitle'] })).toBeVisible();
    const q = await answerWithStop(page, visitor, language);
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await expectStopped(page, sent, visitor, q, language);
    await screenIsSound(page);
    await nothingKept(page, visitor);
    await siteKeptOnlyStopped(owner, 'Ana Ruiz', 1);

    // (d) The next time, the answer changed back before Sign in: on as usual.
    await page.goto(site.qrPath);
    await expect(
      page.getByRole('heading', { name: l['welcome.title'].replace('{name}', 'Ana') }),
    ).toBeVisible();
    await answerWithStop(page, visitor, language, true);
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await watchVideo(page, language);
    await signAll(page, visitor, language);
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    expect(await visitCount(owner, 'Ana Ruiz')).toBe(2);
  });

  test(`${language}: the invite at the gate: a stop answer ends the sign-in at the questions`, async ({
    page: owner,
    browser,
  }, info) => {
    test.skip(info.project.name === 'tablet-kiosk', 'a visitor’s own phone');
    if (!food || !contractor) throw new Error('food plant pack changed');
    const device = info.project.name;
    await useLanguage(owner, 'en');
    const site = await signUpSiteByRequest(
      owner,
      `stop-invite-${language}-${device}`,
      'food_plant',
    );
    await addVideoByRequest(owner);
    const origin = new URL(info.project.use.baseURL ?? '').origin;
    const email = `stop-${language}-${device}-${Date.now()}@example.com`;
    const invites = (await (await owner.request.get('/api/staff/invites')).json()) as {
      today: string;
      visitorTypes: { id: string; name: { en: string } }[];
    };
    const typeId = invites.visitorTypes.find((t) => t.name.en === contractor.name.en)?.id;
    const made = await owner.request.post('/api/staff/invites', {
      headers: { origin },
      data: { name: 'Ana Ruiz', email, visitorTypeId: typeId, visitOn: invites.today, language },
    });
    expect(made.status()).toBe(200);

    // Before arriving: details, the certificate, every agreement.
    const page = await onDevice(browser, info, language);
    await page.goto(await latestInviteTo(email));
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await giveDocuments(page, contractor.documents, language);
    await signAll(page, contractor, language);
    // The video is offered here too; left for the gate, where it would follow Sign in.
    await page.getByRole('button', { name: VIDEO[language]['video.later'] }).click();
    const done = (language === 'es' ? inviteEs : inviteEn)['invite.done.title'];
    await expect(page.getByRole('heading', { name: done })).toBeVisible();

    // At the gate: the questions, a stop answer, Sign in.
    const sent = watchRequests(page);
    await page.goto(site.qrPath);
    await expect(page.getByRole('button', { name: l['welcome.signIn'] })).toBeVisible();
    const q = await answerWithStop(page, contractor, language);
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await expectStopped(page, sent, contractor, q, language);
    await screenIsSound(page);
    await nothingKept(page, contractor);
    await siteKeptOnlyStopped(owner, 'Ana Ruiz', 0);

    // (d) Later, the answer changed back before Sign in: the invite is still
    // open, and the pass follows with nothing more to do.
    await page.goto(site.qrPath);
    await expect(page.getByRole('button', { name: l['welcome.signIn'] })).toBeVisible();
    await answerWithStop(page, contractor, language, true);
    await page.getByRole('button', { name: l['welcome.signIn'] }).click();
    await watchVideo(page, language);
    await expect(page.getByRole('heading', { name: l['pass.title'] })).toBeVisible();
    expect(await visitCount(owner, 'Ana Ruiz')).toBe(1);
  });

  test(`${language}: the kiosk: a stop answer ends the sign-in at the questions`, async ({
    page: owner,
    browser,
  }, info) => {
    test.skip(info.project.name !== 'tablet-kiosk', 'the tablet at the door');
    if (!contractor) throw new Error('food plant pack changed');
    const device = info.project.name;
    await useLanguage(owner, 'en');
    await signUpSiteByRequest(owner, `stop-kiosk-${language}-${device}`, 'food_plant');
    await addVideoByRequest(owner);
    const points = (await (
      await owner.request.post('/api/staff/entry-points/kiosk', {
        headers: { origin: new URL(info.project.use.baseURL ?? '').origin },
      })
    ).json()) as { kind: string; url: string | null }[];
    const kiosk = new URL(points.find((p) => p.kind === 'kiosk')?.url ?? '').pathname;

    const page = await onDevice(browser, info, language);
    const sent = watchRequests(page);
    await details(page, kiosk, contractor, language, 'Ana');
    const q = await answerWithStop(page, contractor, language);
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await expectStopped(page, sent, contractor, q, language);
    await visitorScreen(page, `stop-screen-kiosk-${language}-${device}`);
    await nothingKept(page, contractor);
    await siteKeptOnlyStopped(owner, 'Ana Ruiz', 0);

    // Done: the next person starts afresh, with nothing of the last one.
    await page.getByRole('button', { name: l['kiosk.done.button'] }).click();
    const choose = page.getByRole('button', { name: contractor.name[language] });
    await expect(choose).toBeVisible();
    await choose.click();
    await expect(page.getByLabel(l['details.firstName'])).toHaveValue('');
    for (const question of contractor.questions)
      if (question.type !== 'text')
        await expect(
          page
            .getByRole('group', { name: localize(question.label, language) })
            .getByRole('radio', { checked: true }),
        ).toHaveCount(0);

    // (d) The answer changed back before Continue: on as usual.
    await page.getByLabel(l['details.firstName']).fill('Bea');
    await page.getByLabel(l['details.lastName']).fill('Ruiz');
    await fillContact(page, language);
    await answerWithStop(page, contractor, language, true);
    await page.getByRole('button', { name: l['common.continue'] }).click();
    await giveDocuments(page, contractor.documents, language);
    await watchVideo(page, language);
    await signAll(page, contractor, language);
    await expect(
      page.getByRole('heading', { name: l['kiosk.done.title'].replace('{name}', 'Bea') }),
    ).toBeVisible();
    expect(await visitCount(owner, 'Bea Ruiz')).toBe(1);
  });
}
