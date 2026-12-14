// A form that loads late must keep what was typed into it. On iPhone (WebKit)
// the Team invite form once lost a typed value, and "Send invitation" stayed
// off for the whole test. Here the page's late answers are held until the
// typing is done, then released, so the late load always lands on a filled
// form, the same way on every run and every engine.
//
// Two things are checked once everything has landed:
// - each form was put on the page exactly once. The count comes from the
//   browser (a MutationObserver installed before the app loads), not from the
//   app, so the production bundle carries no test code. React re-mounting a
//   form always inserts new elements, so a re-mount shows up as a second count.
// - every request the page makes is made once. A load that repeats on every
//   render never settles, and each answer draws the form again under the typing.
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

/** One element per form or page, rendered only by it. */
const MARKERS = {
  setup: '#look',
  team: '#team form',
  signup: 'form#signup',
} as const;
type Marker = keyof typeof MARKERS;

/** Counts, per marker, how many times a matching element is inserted into the page. */
async function countMounts(page: Page) {
  await page.addInitScript((markers: Record<string, string>) => {
    const counts: Record<string, number> = {};
    for (const name of Object.keys(markers)) counts[name] = 0;
    (window as unknown as { __mounts: Record<string, number> }).__mounts = counts;
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const [name, selector] of Object.entries(markers)) {
            const hits = (node.matches(selector) ? 1 : 0) + node.querySelectorAll(selector).length;
            counts[name] = (counts[name] ?? 0) + hits;
          }
        }
    }).observe(document, { childList: true, subtree: true });
  }, MARKERS);
}

const mounts = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mounts: Record<Marker, number> }).__mounts);

/** Every API request the page makes, by method and path. */
function countRequests(page: Page) {
  const counts: Record<string, number> = {};
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith('/api/')) return;
    const key = `${request.method()} ${pathname}`;
    counts[key] = (counts[key] ?? 0) + 1;
  });
  return counts;
}

/** Holds the answers to these paths until `release` is called, then waits for them to land. */
async function hold(page: Page, paths: string[]) {
  const held: Route[] = [];
  for (const path of paths)
    await page.route(path, (route) => {
      held.push(route);
    });
  return {
    count: () => held.length,
    release: async () => {
      // Later requests go straight through; the held ones are answered now.
      const routes = held.splice(0);
      for (const path of paths)
        await page.route(path, (route) => route.continue(), { times: Number.MAX_SAFE_INTEGER });
      await Promise.all(
        routes.map(async (route) => {
          await route.continue();
          // Its answer, or null for a request the page itself dropped.
          await route.request().response();
        }),
      );
    },
  };
}

// What Setup loads on its own, after the page and its forms are on screen.
const SETUP_LATE = [
  '**/api/billing',
  '**/api/staff/team',
  '**/api/staff/branding',
  '**/api/staff/schedule/settings',
  '**/api/staff/previous-records',
];

test('Setup and its Team invite form mount once, and a late load keeps what was typed', async ({
  page,
}, info) => {
  await useLanguage(page, 'en');
  await signUpSite(page, `mounts-${info.project.name}`);
  await countMounts(page);
  const stamp = `${info.project.name}-${String(Date.now())}`;

  // Twice, as an owner inviting two coworkers does: the second visit is the
  // one that failed on iPhone.
  for (const [n, role] of (['admin', 'staff'] as const).entries()) {
    // A clean start: nothing the last page still had in flight is held here.
    await page.goto('about:blank');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const requests = countRequests(page);
    const late = await hold(page, SETUP_LATE);
    await page.goto('/app/setup');
    const name = page.getByLabel(m['team.name']);
    const email = page.getByLabel(m['team.email']);
    const address = `invite-${String(n)}-${stamp}@example.com`;
    await name.fill(`Coworker ${String(n)}`);
    await email.fill(address);
    await page.locator('#invite-role').selectOption(role);

    // The late answers land on the filled form.
    await expect.poll(late.count).toBeGreaterThanOrEqual(1);
    await late.release();

    const seen = await mounts(page);
    console.log(`Setup visit ${String(n + 1)} on ${info.project.name}: mounts`, seen);
    const repeated = Object.entries(requests).filter(([, count]) => count > 1);
    console.log(
      `Setup visit ${String(n + 1)} on ${info.project.name}: repeated requests`,
      repeated,
    );
    await expect.soft(name).toHaveValue(`Coworker ${String(n)}`);
    await expect.soft(email).toHaveValue(address);
    await expect.soft(page.getByRole('button', { name: m['team.invite'] })).toBeEnabled();
    expect.soft(seen.setup, 'Setup mounted once').toBe(1);
    expect.soft(seen.team, 'Team invite form mounted once').toBe(1);
    expect.soft(repeated, 'a request repeated: a load that never settles').toEqual([]);

    await page.getByRole('button', { name: m['team.invite'] }).click();
    await expect(page.getByText(m['team.sent'].replace('{email}', address))).toBeVisible();
    page.removeAllListeners('request');
  }
});

test('sign-up mounts once, and a late load keeps what was typed', async ({ page }, info) => {
  await useLanguage(page, 'en');
  await countMounts(page);
  const requests = countRequests(page);
  const late = await hold(page, ['**/api/packs', '**/api/leads/config']);
  await page.goto('/signup');
  const fields = {
    [m['signup.company']]: 'Mount Once Foods',
    [m['signup.location']]: 'Plant 9',
    [m['signup.name']]: 'Sam Lee',
    [m['signup.email']]: `mounts-${info.project.name}-${String(Date.now())}@example.com`,
  };
  for (const [label, value] of Object.entries(fields)) await page.getByLabel(label).fill(value);

  await expect.poll(late.count).toBe(2);
  await late.release();
  await page.getByRole('radio', { name: 'Other site (general rules)' }).check();

  const seen = await mounts(page);
  console.log(`Sign-up on ${info.project.name}: mounts`, seen);
  const repeated = Object.entries(requests).filter(([, count]) => count > 1);
  for (const [label, value] of Object.entries(fields))
    await expect.soft(page.getByLabel(label)).toHaveValue(value);
  await expect.soft(page.getByRole('button', { name: m['signup.submit'] })).toBeEnabled();
  expect.soft(seen.signup, 'sign-up form mounted once').toBe(1);
  expect.soft(repeated, 'a request repeated: a load that never settles').toEqual([]);
});
