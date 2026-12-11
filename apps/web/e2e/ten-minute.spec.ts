// The ten-minute setup, measured. A person's minutes cannot be timed in CI, but
// what they are made of can: every action a person takes and every new screen
// they face, from "sign up" to the first visitor signed in. The budgets below
// are the promise. A change that adds a step fails here, so it can only land
// as a deliberate decision to raise a budget, never by drift.
import { PNG } from 'pngjs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { latestLinkTo } from './mailbox.ts';
import { shownQuestions } from '@app/shared/rules';
import { signUpSite } from './accounts.ts';
import { answer, fillContact } from './flows.ts';
import { CATALOG, PACKS } from './packs.ts';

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

/** Counts a person's actions and the distinct screens (h1 headings) they pass through. */
class Person {
  actions = 0;
  readonly screens: string[] = [];
  private readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }

  async act(work: () => Promise<unknown>): Promise<void> {
    this.actions += 1;
    await work();
    await this.look();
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

  // ── The owner ────────────────────────────────────────────────────────────
  // Site name, time zone and the lean setup are filled in for them.
  const owner = new Person(page);
  await page.goto('/signup');
  await owner.look();
  await owner.act(() => page.getByLabel(m['signup.company']).fill(company));
  await owner.act(() => page.getByRole('radio', { name: food.name.en }).check());
  await expect(page.getByRole('radio', { name: m['signup.setup.lean'] })).toBeChecked();
  await owner.act(() => page.getByLabel(m['signup.name']).fill('Sam Lee'));
  await owner.act(() => page.getByLabel(m['signup.email']).fill(email));
  await owner.act(() => page.getByRole('button', { name: m['signup.submit'] }).click());
  await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  await owner.look();

  const link = await latestLinkTo(email);
  await owner.act(() => page.goto(link));
  // Everything left to go live is on the first screen.
  await expect(page.getByRole('heading', { name: m['start.title'] })).toBeVisible();
  await owner.act(() =>
    page
      .getByLabel(m['branding.choose'])
      .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng() }),
  );
  await expect(
    page.getByRole('img', { name: m['branding.alt'].replace('{name}', company) }),
  ).toBeVisible();
  await owner.act(() => page.getByRole('link', { name: m['start.posterAction'] }).click());
  await expect(page.getByRole('article', { name: m['poster.open'] })).toBeVisible();
  await owner.look();
  const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
    url: string;
  }[];
  const qrUrl = points[0]?.url;
  if (!qrUrl) throw new Error('no QR link');

  // ── The first visitor, on their own phone ────────────────────────────────
  const visitor = new Person(page);
  await page.goto(new URL(qrUrl).pathname);
  await visitor.look();
  await visitor.act(() => page.getByRole('button', { name: visitorType.name.en }).click());
  await visitor.act(() => page.getByLabel(m['details.firstName']).fill('Ana'));
  await visitor.act(() => page.getByLabel(m['details.lastName']).fill('Ruiz'));
  await visitor.act(() => fillContact(page, 'en'));
  for (const q of visitorType.questions.filter((x) => x.essential)) {
    await visitor.act(() =>
      page
        .getByRole('group', { name: q.label.en })
        .getByRole('radio', { name: m['questions.no'] })
        .check(),
    );
  }
  await visitor.act(() => page.getByRole('button', { name: m['common.continue'] }).click());
  const leanAgreements = food.agreements.filter(
    (a) => a.essential && visitorType.agreements.includes(a.key),
  );
  for (const agreement of leanAgreements) {
    await expect(page.getByRole('heading', { name: agreement.title.en })).toBeVisible();
    await expect(page.getByLabel(m['agreement.typeName'])).toHaveValue('Ana Ruiz');
    await visitor.act(() => page.getByLabel(m['agreement.typedOnly']).check());
    await visitor.act(() => page.getByRole('button', { name: m['agreement.sign'] }).click());
  }
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await visitor.look();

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
});

// A returning visitor on their own phone (decision 0035): their details are
// remembered and, at a site that allows it, agreements they already signed are
// not asked again. Measured against their own first visit; it must be less.
const RETURNING_BUDGET = { actions: 5, screens: 3 };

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

  async function visit(first: boolean) {
    if (!visitorType) throw new Error('no visitor type');
    const visitor = new Person(page);
    await page.goto(site.qrPath);
    const again = page.getByRole('button', { name: m['entry.someoneElse'] });
    const chooseType = page.getByRole('button', { name: visitorType.name.en });
    await expect(again.or(chooseType).first()).toBeVisible();
    if (await again.isVisible()) await again.click();
    await visitor.look();
    await visitor.act(() => page.getByRole('button', { name: visitorType.name.en }).click());
    if (first) {
      await visitor.act(() => page.getByLabel(m['details.firstName']).fill('Ana'));
      await visitor.act(() => page.getByLabel(m['details.lastName']).fill('Ruiz'));
      await visitor.act(() =>
        fillContact(page, 'en', { email: `ana-${info.project.name}-${Date.now()}@example.com` }),
      );
    }
    const given: Record<string, string> = {};
    for (const q of visitorType.questions) {
      if (shownQuestions(visitorType.questions, given).includes(q))
        await visitor.act(async () => {
          given[q.key] = await answer(page, q, 'en');
        });
    }
    await visitor.act(() => page.getByRole('button', { name: m['common.continue'] }).click());
    // The first time, each agreement of the full setup; the next time, none.
    for (const key of first ? visitorType.agreements : []) {
      const title = food?.agreements.find((a) => a.key === key)?.title.en ?? key;
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await visitor.act(() => page.getByLabel(m['agreement.typedOnly']).check());
      await visitor.act(() => page.getByRole('button', { name: m['agreement.sign'] }).click());
    }
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    await visitor.look();
    return { actions: visitor.actions, screens: visitor.screens.length, seen: visitor.screens };
  }

  const firstVisit = await visit(true);
  const returning = await visit(false);
  await info.attach('returning-visitor', {
    body: JSON.stringify({ firstVisit, returning }, null, 2),
    contentType: 'application/json',
  });
  expect(returning.actions, JSON.stringify(returning.seen)).toBeLessThan(firstVisit.actions);
  expect(returning.screens, JSON.stringify(returning.seen)).toBeLessThan(firstVisit.screens);
  expect(returning.actions).toBeLessThanOrEqual(RETURNING_BUDGET.actions);
  expect(returning.screens).toBeLessThanOrEqual(RETURNING_BUDGET.screens);
});
