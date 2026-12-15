// The ten-minute setup, measured. A person's minutes cannot be timed in CI, but
// what they are made of can: every action a person takes and every new screen
// they face, from "sign up" to the first visitor signed in. The budgets below
// are the promise. A change that adds a step fails here, so it can only land
// as a deliberate decision to raise a budget, never by drift.
//
// The two first-visitor evals (billing off, billing on) also run a stopwatch
// (stopwatch.ts, decision 0073): each step's wall time, per device, printed as
// a table; the waits the app causes may add up to APP_WAIT_LIMIT_MS at most.
import { PNG } from 'pngjs';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './test.ts';
import { latestLinkTo } from './mailbox.ts';
import { shownQuestions } from '@app/shared/rules';
import { signUpSite, signUpSiteByRequest } from './accounts.ts';
import { latestInviteTo } from './mailbox.ts';
import { phone } from './reuse.ts';
import { inviteEn } from '../src/i18n/invite-en.ts';
import { answer, fillContact } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';
import {
  billingOn,
  CHECKOUT_ACTIONS,
  CHECKOUT_FIELDS,
  CHECKOUT_TITLE,
  checkoutSteps,
} from './billing-double.ts';
import { APP_WAIT_LIMIT_MS, Stopwatch, type StepKind } from './stopwatch.ts';

// Set to exactly what the flow takes today (December 2026, lean food plant
// pack). It was 12 / 6 and 10 / 5 before sign-up was pre-filled, the
// getting-started panel was added, and details and questions became one screen.
// The visitor's 9th action is their email or phone, required since decision
// 0044 (it was 8); screens stay at 4.
const BUDGET = {
  owner: { actions: 8, screens: 4 },
  visitor: { actions: 9, screens: 4 },
};

const m = CATALOG.en;

/**
 * Counts a person's actions and the distinct screens (h1 headings) they pass
 * through; with a stopwatch, times each step as well.
 */
class Person {
  actions = 0;
  readonly screens: string[] = [];
  private readonly page: Page;
  private readonly watch: Stopwatch | undefined;
  private readonly who: string;
  constructor(page: Page, timing?: { watch: Stopwatch; who: string }) {
    this.page = page;
    this.watch = timing?.watch;
    this.who = timing?.who ?? '';
  }

  /** One action. Timed as `kind`, until `until` passes (see stopwatch.ts). */
  async act(
    work: () => Promise<unknown>,
    timing: { step: string; kind: StepKind; until?: () => Promise<unknown> } = {
      step: '',
      kind: 'typing',
    },
  ): Promise<void> {
    this.actions += 1;
    await this.timed(timing.step, timing.kind, work, timing.until);
  }

  /** A wait that is not an action of the person's (a page opening, an email arriving). */
  async wait(
    step: string,
    kind: StepKind,
    work: () => Promise<unknown>,
    until?: () => Promise<unknown>,
  ): Promise<void> {
    await this.timed(step, kind, work, until);
  }

  private async timed(
    step: string,
    kind: StepKind,
    work: () => Promise<unknown>,
    until?: () => Promise<unknown>,
  ): Promise<void> {
    if (!this.watch) {
      await work();
      if (until) await until();
      await this.look();
      return;
    }
    await this.watch.step(this.who, step, kind, work, until, () => this.look());
  }

  /**
   * Records the screen now showing, if it is a new one. Only settled screens
   * count (requests finished, nothing loading): a flash of "Signing you in…"
   * is not a screen anyone reads, and counting it would make the measure
   * depend on timing.
   */
  async look(): Promise<void> {
    await this.page.waitForLoadState('networkidle');
    const heading = this.page.locator('h1').first();
    // Checked and read in one step: the heading read is the one checked, so a
    // next screen starting to load in between can never be recorded.
    let text = '';
    await expect
      .poll(async () => {
        text = (await heading.textContent())?.trim() ?? '';
        return text;
      })
      .not.toBe(m['common.loading']);
    if (text && this.screens.at(-1) !== text) this.screens.push(text);
  }
}

/** A typing step: timed, never counted (stopwatch.ts). */
const typing = (step: string) => ({ step, kind: 'typing' as const });

/** Prints the stopwatch's table, then holds the app's waits to the limit. */
async function stopwatchHolds(watch: Stopwatch, info: TestInfo, name: string) {
  await watch.report(info, name);
  expect(
    watch.countedMs,
    `the app's waits on ${info.project.name}, see the ${name} table`,
  ).toBeLessThanOrEqual(APP_WAIT_LIMIT_MS);
}

function logoPng(): Buffer {
  const png = new PNG({ width: 120, height: 40 });
  png.data.fill(200);
  return PNG.sync.write(png);
}

test('a food plant sets up and signs in its first visitor within the budget', async ({
  page,
}, info) => {
  const food = PACKS.find((p) => p.id === 'food_plant');
  const visitorType = food?.visitorTypes.find((t) => t.key === 'visitor');
  if (!food || !visitorType) throw new Error('food plant pack changed');
  await page.addInitScript(() => {
    localStorage.setItem('language', 'en');
  });
  const email = `ten-${info.project.name}-${Date.now()}@example.com`;
  const company = `Ten Minute Foods ${info.project.name}`;
  const watch = new Stopwatch();

  // ── The owner ────────────────────────────────────────────────────────────
  // Site name, time zone and the lean setup are filled in for them.
  const owner = new Person(page, { watch, who: 'owner' });
  await owner.wait(
    'open sign-up',
    'load',
    () => page.goto('/signup'),
    () => expect(page.getByLabel(m['signup.company'])).toBeVisible(),
  );
  await owner.act(() => page.getByLabel(m['signup.company']).fill(company), typing('company'));
  await owner.act(
    () => page.getByRole('radio', { name: food.name.en }).check(),
    typing('industry'),
  );
  await expect(page.getByRole('radio', { name: m['signup.setup.lean'] })).toBeChecked();
  await owner.act(() => page.getByLabel(m['signup.name']).fill('Sam Lee'), typing('name'));
  await owner.act(() => page.getByLabel(m['signup.email']).fill(email), typing('email'));
  await owner.act(() => page.getByRole('button', { name: m['signup.submit'] }).click(), {
    step: 'submit sign-up',
    kind: 'load',
    until: () => expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible(),
  });

  let link = '';
  await owner.wait('sign-in link arrives', 'mail', async () => {
    link = await latestLinkTo(email);
  });
  // Everything left to go live is on the first screen.
  await owner.act(() => page.goto(link), {
    step: 'open the link',
    kind: 'load',
    until: () => expect(page.getByRole('heading', { name: m['start.title'] })).toBeVisible(),
  });
  await owner.act(
    () =>
      page
        .getByLabel(m['branding.choose'])
        .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng() }),
    {
      // Choosing the file is the person's; the upload until the logo shows is the app's.
      step: 'add logo (upload)',
      kind: 'load',
      until: () =>
        expect(
          page.getByRole('img', { name: m['branding.alt'].replace('{name}', company) }),
        ).toBeVisible(),
    },
  );
  await owner.act(() => page.getByRole('link', { name: m['start.posterAction'] }).click(), {
    step: 'Print poster',
    kind: 'load',
    until: () => expect(page.getByRole('article', { name: m['poster.open'] })).toBeVisible(),
  });
  const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
    url: string;
  }[];
  const qrUrl = points[0]?.url;
  if (!qrUrl) throw new Error('no QR link');

  // ── The first visitor, on their own phone ────────────────────────────────
  const visitor = new Person(page, { watch, who: 'visitor' });
  const chooseType = page.getByRole('button', { name: visitorType.name.en });
  await visitor.wait(
    'open the QR link',
    'load',
    () => page.goto(new URL(qrUrl).pathname),
    () => expect(chooseType).toBeVisible(),
  );
  await visitor.act(() => chooseType.click(), {
    step: 'choose visitor type',
    kind: 'load',
    until: () => expect(page.getByLabel(m['details.firstName'])).toBeVisible(),
  });
  await visitor.act(
    () => page.getByLabel(m['details.firstName']).fill('Ana'),
    typing('first name'),
  );
  await visitor.act(() => page.getByLabel(m['details.lastName']).fill('Ruiz'), typing('last name'));
  await visitor.act(() => fillContact(page, 'en'), typing('phone'));
  for (const q of visitorType.questions.filter((x) => x.essential)) {
    await visitor.act(
      () =>
        page
          .getByRole('group', { name: q.label.en })
          .getByRole('radio', { name: m['questions.no'] })
          .check(),
      typing(`answer ${q.key}`),
    );
  }
  const leanAgreements = food.agreements.filter(
    (a) => a.essential && visitorType.agreements.includes(a.key),
  );
  // Each tap that leaves a screen waits for the next one: an agreement, then the pass.
  const next = (i: number) => () => {
    const agreement = leanAgreements[i];
    return expect(
      page.getByRole('heading', { name: agreement ? agreement.title.en : m['pass.title'] }),
    ).toBeVisible();
  };
  await visitor.act(() => page.getByRole('button', { name: m['common.continue'] }).click(), {
    step: 'Continue',
    kind: 'load',
    until: next(0),
  });
  for (const [i, agreement] of leanAgreements.entries()) {
    await expect(page.getByLabel(m['agreement.typeName'])).toHaveValue('Ana Ruiz');
    await visitor.act(
      () => page.getByLabel(m['agreement.typedOnly']).check(),
      typing(`agree ${agreement.key}`),
    );
    await visitor.act(() => page.getByRole('button', { name: m['agreement.sign'] }).click(), {
      step: `sign ${agreement.key}`,
      kind: 'load',
      until: next(i + 1),
    });
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();

  // ── The budgets ──────────────────────────────────────────────────────────
  const report = {
    owner: { actions: owner.actions, screens: owner.screens.length },
    visitor: { actions: visitor.actions, screens: visitor.screens.length },
  };
  await info.attach('ten-minute-setup', {
    body: JSON.stringify(
      { ...report, ownerScreens: owner.screens, visitorScreens: visitor.screens },
      null,
      2,
    ),
    contentType: 'application/json',
  });
  expect(
    report.owner.actions,
    `owner actions ${JSON.stringify(owner.screens)}`,
  ).toBeLessThanOrEqual(BUDGET.owner.actions);
  expect(
    report.owner.screens,
    `owner screens ${JSON.stringify(owner.screens)}`,
  ).toBeLessThanOrEqual(BUDGET.owner.screens);
  expect(
    report.visitor.actions,
    `visitor actions ${JSON.stringify(visitor.screens)}`,
  ).toBeLessThanOrEqual(BUDGET.visitor.actions);
  expect(
    report.visitor.screens,
    `visitor screens ${JSON.stringify(visitor.screens)}`,
  ).toBeLessThanOrEqual(BUDGET.visitor.screens);
  await stopwatchHolds(watch, info, 'stopwatch-billing-off');
});

// A returning visitor on their own phone (decisions 0035 and 0081): "Welcome
// back", their details, company and host from last time, and one Sign in. At
// a site that lets a signature cover a year, nothing is left to sign. The
// site's questions are asked fresh every visit (decision 0021), so they are
// the only other actions: with nothing new, a return is the questions and
// Sign in, on 2 screens. The food plant's visitor has 3 questions, so 4
// actions; a type with one question takes 2. Measured against their own first
// visit too; it must be less. It was 5 actions and 3 screens before "Welcome
// back" (the type, the questions, Continue), with a tap past "You're signed
// in here" not counted.
const RETURNING_BUDGET = { actions: 4, screens: 2, beyondQuestions: 1 };

test('a returning visitor on their own phone does less than on the first visit', async ({
  page,
}, info) => {
  test.skip(info.project.name === 'tablet-kiosk', 'a visitor’s own phone');
  const food = PACKS.find((p) => p.id === 'food_plant');
  const visitorType = food?.visitorTypes.find((t) => t.key === 'visitor');
  if (!food || !visitorType) throw new Error('food plant pack changed');
  await page.addInitScript(() => {
    localStorage.setItem('language', 'en');
  });
  const site = await signUpSite(page, `ten-return-${info.project.name}`, 'food_plant');
  // The site lets a signature cover a year of visits, for every agreement.
  const origin = new URL(page.url()).origin;
  const content = (await (await page.request.get('/api/staff/content')).json()) as {
    agreements: { id: string; requireSignature: boolean; retired: boolean }[];
  };
  for (const a of content.agreements.filter((x) => x.requireSignature && !x.retired)) {
    const res = await page.request.put(`/api/staff/agreements/${a.id}`, {
      headers: { origin },
      data: { requireSignature: true, retired: false, reuse: 'months', reuseMonths: 12 },
    });
    expect(res.status()).toBe(200);
  }
  const hostLabel = page.getByLabel(m['details.host']);

  // The first visit: everything, with a company and a host.
  const first = new Person(page);
  await page.goto(site.qrPath);
  await first.look();
  await first.act(() => page.getByRole('button', { name: visitorType.name.en }).click());
  await first.act(() => page.getByLabel(m['details.firstName']).fill('Ana'));
  await first.act(() => page.getByLabel(m['details.lastName']).fill('Ruiz'));
  await first.act(() =>
    fillContact(page, 'en', { email: `ana-${info.project.name}-${Date.now()}@example.com` }),
  );
  const given: Record<string, string> = {};
  for (const q of visitorType.questions) {
    if (shownQuestions(visitorType.questions, given).includes(q))
      await first.act(async () => {
        given[q.key] = await answer(page, q, 'en');
      });
  }
  // The site's first host, from its list.
  const host = (await hostLabel.locator('option').nth(1).textContent())?.trim() ?? '';
  expect(host).not.toBe('');
  await first.act(() => hostLabel.selectOption({ label: host }));
  await first.act(() => page.getByLabel(m['details.company']).fill('Ruiz Haulage'));
  await first.act(() => page.getByRole('button', { name: m['common.continue'] }).click());
  for (const key of visitorType.agreements) {
    const title = food.agreements.find((a) => a.key === key)?.title.en ?? key;
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await first.act(() => page.getByLabel(m['agreement.typedOnly']).check());
    await first.act(() => page.getByRole('button', { name: m['agreement.sign'] }).click());
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await first.look();

  // They leave without signing out; the visit is closed for them (by staff,
  // or at the end of the day). Their phone still holds the pass.
  const passToken = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  const entryToken = site.qrPath.split('/').at(-1) ?? '';
  const closed = await page.request.post(`/api/entry/${entryToken}/passes/${passToken}/sign-out`, {
    headers: { origin },
  });
  expect(closed.status()).toBe(200);

  // Nothing of the answers stays on the phone (decision 0021). The site's
  // form the phone keeps for a visit with no signal (decision 0091) names its
  // questions, never an answer: it may hold a key only as a question's own
  // "key", never as an answer's ("key": value). Everything else names none.
  const stored = await page.evaluate(() =>
    [localStorage, sessionStorage].flatMap((store) =>
      Object.keys(store).map((k) => ({ k, v: store.getItem(k) ?? '' })),
    ),
  );
  const form = stored.filter((s) => s.k.startsWith('entrisa:kiosk:config:'));
  expect(form).toHaveLength(1);
  const kept = stored
    .filter((s) => !form.includes(s))
    .map((s) => `${s.k}=${s.v}`)
    .join('\n')
    .toLowerCase();
  for (const q of visitorType.questions) {
    expect(kept).not.toContain(q.key.toLowerCase());
    expect(form[0]?.v).not.toContain(`"${q.key}":`);
  }

  // The return: "Welcome back", the questions asked fresh, Sign in.
  const back = new Person(page);
  await page.goto(site.qrPath);
  await expect(
    page.getByRole('heading', { name: m['welcome.title'].replace('{name}', 'Ana') }),
  ).toBeVisible();
  await back.look();
  await expect(page.getByText(m['welcome.same'])).toBeVisible();
  await expect(page.getByText('Ruiz Haulage')).toBeVisible();
  await expect(page.getByText(host)).toBeVisible();
  // Nothing new: both agreements are covered for a year.
  await expect(page.getByRole('heading', { name: m['welcome.newTitle'] })).toHaveCount(0);
  const again: Record<string, string> = {};
  let questions = 0;
  for (const q of visitorType.questions) {
    if (!shownQuestions(visitorType.questions, again).includes(q)) continue;
    // Asked fresh: no answer chosen for them.
    await expect(
      page.getByRole('group', { name: q.label.en }).getByRole('radio', { checked: true }),
    ).toHaveCount(0);
    questions += 1;
    await back.act(async () => {
      again[q.key] = await answer(page, q, 'en');
    });
  }
  await back.act(() => page.getByRole('button', { name: m['welcome.signIn'] }).click());
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await back.look();
  const card = page.getByTestId('pass-card');
  await expect(card.getByText('Ana Ruiz')).toBeVisible();
  await expect(card.getByText('Ruiz Haulage')).toBeVisible();
  await expect(card.getByText(host)).toBeVisible();

  const firstVisit = { actions: first.actions, screens: first.screens.length, seen: first.screens };
  const returning = { actions: back.actions, screens: back.screens.length, seen: back.screens };
  await info.attach('returning-visitor', {
    body: JSON.stringify({ firstVisit, returning, questions }, null, 2),
    contentType: 'application/json',
  });
  expect(returning.actions, JSON.stringify(returning.seen)).toBeLessThan(firstVisit.actions);
  expect(returning.screens, JSON.stringify(returning.seen)).toBeLessThan(firstVisit.screens);
  expect(returning.actions - questions).toBeLessThanOrEqual(RETURNING_BUDGET.beyondQuestions);
  expect(returning.actions).toBeLessThanOrEqual(RETURNING_BUDGET.actions);
  expect(returning.screens, JSON.stringify(returning.seen)).toBeLessThanOrEqual(
    RETURNING_BUDGET.screens,
  );
});

// An invited visitor at the gate (decision 0088): they gave their details and
// signed on the invite page before arriving, so at the poster their phone is
// recognised and only the screening questions (asked fresh every visit, each
// answered on its own) and Sign in are left. At most 3 actions on at most 2
// screens (the greeting and the pass), and never more than 1 action beyond the
// questions. The starter guest has one screening question: 2 actions. A type
// with more questions takes one more action per question (decision 0081).
// What they do on the invite page, at home, is not counted here: it replaces
// the details and signing a first visit does at the gate.
const INVITED_BUDGET = { actions: 3, screens: 2, beyondQuestions: 1 };

test('an invited visitor is at the gate within 3 actions', async ({ page, browser }, info) => {
  test.skip(info.project.name === 'tablet-kiosk', 'a visitor’s own phone');
  const starter = PACKS.find((p) => p.id === 'starter');
  const guest = starter?.visitorTypes.find((t) => t.key === 'guest');
  if (!starter || !guest) throw new Error('starter pack changed');
  await page.addInitScript(() => {
    localStorage.setItem('language', 'en');
  });
  const site = await signUpSiteByRequest(page, `ten-invite-${info.project.name}`, 'starter');
  const origin = new URL(info.project.use.baseURL ?? '').origin;
  const list = (await (await page.request.get('/api/staff/invites')).json()) as {
    today: string;
    visitorTypes: { id: string; name: { en: string } }[];
  };
  const email = `invited-${info.project.name}-${Date.now()}@example.com`;
  const made = await page.request.post('/api/staff/invites', {
    headers: { origin },
    data: {
      name: 'Ana Ruiz',
      email,
      visitorTypeId: list.visitorTypes.find((t) => t.name.en === guest.name.en)?.id,
      visitOn: list.today,
    },
  });
  expect(made.status(), await made.text()).toBe(200);

  // At home, on their phone: the invite page (not counted).
  const visitor = await phone(browser, info.project.use.baseURL ?? '', 'en');
  await visitor.goto(await latestInviteTo(email));
  await visitor.getByRole('button', { name: m['common.continue'] }).click();
  for (const key of guest.agreements) {
    const title = starter.agreements.find((a) => a.key === key)?.title.en ?? key;
    await expect(visitor.getByRole('heading', { name: title })).toBeVisible();
    await visitor.getByLabel(m['agreement.typedOnly']).check();
    await visitor.getByRole('button', { name: m['agreement.sign'] }).click();
  }
  await expect(visitor.getByRole('heading', { name: inviteEn['invite.done.title'] })).toBeVisible();

  // At the gate.
  const gate = new Person(visitor);
  await visitor.goto(site.qrPath);
  await expect(
    visitor.getByRole('heading', {
      name: inviteEn['invite.welcome.title'].replace('{name}', 'Ana'),
    }),
  ).toBeVisible();
  await gate.look();
  const given: Record<string, string> = {};
  let questions = 0;
  for (const q of guest.questions) {
    if (!shownQuestions(guest.questions, given).includes(q)) continue;
    questions += 1;
    await gate.act(async () => {
      given[q.key] = await answer(visitor, q, 'en');
    });
  }
  await gate.act(() => visitor.getByRole('button', { name: m['welcome.signIn'] }).click());
  await expect(visitor.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await gate.look();
  const report = {
    actions: gate.actions,
    screens: gate.screens.length,
    seen: gate.screens,
    questions,
  };
  await info.attach('invited-visitor', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
  expect(report.actions, JSON.stringify(report.seen)).toBeLessThanOrEqual(INVITED_BUDGET.actions);
  expect(report.screens, JSON.stringify(report.seen)).toBeLessThanOrEqual(INVITED_BUDGET.screens);
  expect(report.actions - questions).toBeLessThanOrEqual(INVITED_BUDGET.beyondQuestions);
});

// The same owner as every real customer meets it: billing on (decision 0011:
// the QR code goes live only once the trial starts), so the trial and Stripe's
// Checkout are on the path (decision 0056). Measured from "sign up" to the
// poster; the visitor's part is the one above. Counted the same way, plus:
// - switching to the mail app is an action of its own (the eval above counts
//   only the link), since the owner leaves the browser to do it;
// - Stripe's Checkout (a stand-in, billing-double.ts) is one screen, and its
//   fields and Subscribe are CHECKOUT_ACTIONS actions, a fixed number;
// - the logo is optional and left out.
// Before decision 0056 this was 17 actions and 8 screens: "Start free trial"
// opened Billing, where the plan was chosen, and Checkout came back to Billing,
// one more tap from the poster. docs/first-visitor-path.md walks both. Decision
// 0056 made it 9 + CHECKOUT_ACTIONS and 6: Checkout came back to "Your site is
// ready", one tap from the poster. Decision 0073: Checkout lands on the poster.
const BILLING_BUDGET = { owner: { actions: 8 + CHECKOUT_ACTIONS, screens: 5 } };

test('with billing on, the owner reaches the poster within the budget', async ({ page }, info) => {
  const food = PACKS.find((p) => p.id === 'food_plant');
  if (!food) throw new Error('food plant pack changed');
  await page.addInitScript(() => {
    localStorage.setItem('language', 'en');
  });
  const billing = await billingOn(page);
  const email = `ten-billing-${info.project.name}-${Date.now()}@example.com`;
  const watch = new Stopwatch();

  const owner = new Person(page, { watch, who: 'owner' });
  await owner.wait(
    'open sign-up',
    'load',
    () => page.goto('/signup'),
    () => expect(page.getByLabel(m['signup.company'])).toBeVisible(),
  );
  await owner.act(
    () => page.getByLabel(m['signup.company']).fill(`Billing Foods ${info.project.name}`),
    typing('company'),
  );
  await owner.act(
    () => page.getByRole('radio', { name: food.name.en }).check(),
    typing('industry'),
  );
  await owner.act(() => page.getByLabel(m['signup.name']).fill('Sam Lee'), typing('name'));
  await owner.act(() => page.getByLabel(m['signup.email']).fill(email), typing('email'));
  await owner.act(() => page.getByRole('button', { name: m['signup.submit'] }).click(), {
    step: 'submit sign-up',
    kind: 'load',
    until: () => expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible(),
  });
  // Switching to the mail app, then the link in the email.
  owner.actions += 1;
  let link = '';
  await owner.wait('sign-in link arrives', 'mail', async () => {
    link = await latestLinkTo(email);
  });
  await owner.act(() => page.goto(link), {
    step: 'open the link',
    kind: 'load',
    until: () => expect(page.getByRole('heading', { name: m['start.title'] })).toBeVisible(),
  });
  await owner.act(
    () => page.getByRole('button', { name: m['start.trialAction'], exact: true }).click(),
    {
      // To the Checkout stand-in: Stripe's own page load is not in this number.
      step: 'Start free trial',
      kind: 'load',
      until: () => expect(page.getByRole('heading', { name: CHECKOUT_TITLE })).toBeVisible(),
    },
  );
  const fields = checkoutSteps(page);
  const subscribe = fields.pop();
  if (!subscribe) throw new Error('Checkout stand-in has no Subscribe');
  for (const [i, field] of fields.entries())
    await owner.act(field, typing(`Checkout: ${CHECKOUT_FIELDS[i] ?? 'field'}`));
  // Checkout comes back to Billing's address and goes on to the poster (decision 0073).
  const trialStarted = page.getByRole('status').filter({ hasText: m['poster.trialStarted'] });
  await owner.act(subscribe, {
    step: 'Subscribe, back to the poster',
    kind: 'load',
    until: () => expect(page.getByRole('article', { name: m['poster.open'] })).toBeVisible(),
  });
  await expect(trialStarted).toBeVisible();
  expect(billing.seen.map((s) => s.plan)).toEqual(['monthly']);

  const report = { actions: owner.actions, screens: owner.screens.length, seen: owner.screens };
  await info.attach('ten-minute-setup-billing-on', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
  console.log(`owner with billing on: ${JSON.stringify(report)}`);
  expect(report.actions, JSON.stringify(report.seen)).toBeLessThanOrEqual(
    BILLING_BUDGET.owner.actions,
  );
  expect(report.screens, JSON.stringify(report.seen)).toBeLessThanOrEqual(
    BILLING_BUDGET.owner.screens,
  );
  await stopwatchHolds(watch, info, 'stopwatch-billing-on');
});
