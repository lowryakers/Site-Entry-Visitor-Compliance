// The ten-minute setup, measured. A person's minutes cannot be timed in CI, but
// what they are made of can: every action a person takes and every new screen
// they face, from "sign up" to the first visitor signed in. The budgets below
// are the promise. A change that adds a step fails here, so it can only land
// as a deliberate decision to raise a budget, never by drift.
import { PNG } from 'pngjs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';

// Set to exactly what the flow takes today (December 2026, lean food plant
// pack). It was 12 / 6 and 10 / 5 before sign-up was pre-filled, the
// getting-started panel was added, and details and questions became one screen.
const BUDGET = {
  owner: { actions: 8, screens: 4 },
  visitor: { actions: 8, screens: 4 },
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
