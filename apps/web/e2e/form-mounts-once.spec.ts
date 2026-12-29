// A form that loads late must keep what was typed into it. On iPhone (WebKit)
// the Setup forms (Hosts, Team) and sign-up have lost typed values, and their
// main button stayed off for the whole test. Here the page's late answers are
// held until the typing is done, then released, so the late load always lands
// on a filled form, the same way on every run and every engine.
//
// Checked once everything has landed:
// - each typed field is still the element that was typed into (a re-mounted
//   form would have new ones) and still holds what was typed, and its main
//   button is enabled. Setup's forms are found on the page (below), so a new
//   one is covered without anyone listing it. Sign-up's form is counted by a
//   MutationObserver installed before the app loads, so the production bundle
//   carries no test code.
// - every request the page makes is made once. A load that repeats on every
//   render never settles, and each answer draws the form again under the typing.
import { readFileSync } from 'node:fs';
import type { Page, Request, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite, signUpSiteByRequest } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

/** One element per form or page, rendered only by it. */
const MARKERS = { signup: 'form#signup' } as const;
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

// Every Setup form, found on the page, not listed here: each section in
// Setup's own section list, and each Setup page a section links to (an
// agreement, a visitor type, the procedure). A form added later is covered
// without anyone extending this file.
//
// Each page's loads (its GETs to /api) are held, then released one at a time,
// oldest first. After each one, every field that has appeared is typed into,
// so each field is filled with every load that comes after it still on its
// way: the order of the iPhone failures (hosts.spec, team.spec,
// staff-look.spec), where the typing landed while the page's late loads did.
// Once everything has landed, each field must still be the same element
// (not mounted again), hold what was typed, and leave its main button enabled.

/** Fields a person types into. */
const TYPED =
  'input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=url],input[type=search],input[type=number],textarea';

/**
 * How a field is filled. `typed`: as Playwright types. `unnoticed`: the way
 * autofill can, and the way the iPhone failures look (the field focused, not
 * mounted again, its text gone and its button off): the value goes in through
 * the setter React watches, with an input event, so React does not count it
 * as a change (as in sign-up's #100).
 */
const HOW = ['typed', 'unnoticed'] as const;
type How = (typeof HOW)[number];

/**
 * Setup's sections, read from the list SetupPage.tsx draws its menu from, so
 * a section added there gets its own test here. Each test also checks that
 * the page's menu is this same list.
 */
const SECTIONS = [
  ...readFileSync(new URL('../src/staff/setup/SetupPage.tsx', import.meta.url), 'utf8').matchAll(
    /\{ id: '([a-z-]+)', label: /g,
  ),
].map(([, id]) => id ?? '');

/** Sections that must have fields to type into: a sign that the search still finds them. */
const MUST_TYPE = ['hosts', 'team', 'look'];

/** Buttons that open a form in place (they carry no aria-expanded to find them by). */
const OPENERS: string[] = [m['locations.add'], m['list.open']];

/** A value that field takes. Most take any text; these few have a format. */
function valueFor(field: { type: string; label: string; n: number }, stamp: string) {
  if (field.type === 'email') return `typed-${String(field.n)}-${stamp}@example.com`;
  if (field.type === 'tel') return `435 851 02${String(10 + field.n).slice(-2)}`;
  if (field.type === 'url') return `https://example.com/typed-${String(field.n)}`;
  if (field.type === 'number') return '3';
  if (field.label === m['branding.color.hex']) return '#1a5c3e';
  if (field.label === m['list.paste'])
    return `Pat Lee, list-${String(field.n)}-${stamp}@example.com`;
  return `Typed ${String(field.n)}`;
}

interface Typed {
  n: number;
  /** The section's id on Setup, or the page's path. */
  where: string;
  label: string;
  type: string;
  value: string;
}

/** Holds every GET to /api until released, one at a time, oldest first. */
async function holdLoads(page: Page) {
  const held: Route[] = [];
  let holding = true;
  const open = inFlight(page);
  await page.route('**/api/**', (route) => {
    if (holding && route.request().method() === 'GET') held.push(route);
    else void route.fallback();
  });
  return {
    held: () => held.length,
    /** Requests to /api not answered yet, held ones included. */
    open,
    /** Answers the oldest held load and waits for its answer to arrive. */
    releaseOne: async () => {
      const route = held.shift();
      if (!route) return false;
      await route.continue();
      await route.request().response();
      return true;
    },
    stop: () => {
      holding = false;
    },
  };
}

/** Requests to /api still waiting for an answer. */
function inFlight(page: Page) {
  const open = new Set<Request>();
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/')) open.add(r);
  });
  const done = (r: Request) => open.delete(r);
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  return () => open.size;
}

/** Two frames: whatever an answer set off has been drawn. */
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

/**
 * Types into every field on the page not typed into yet. Each is marked in the
 * page (a property, not an attribute, so React sees nothing) and kept by
 * handle, so a field mounted again shows up as a handle no longer connected.
 */
async function typeNewFields(
  page: Page,
  typed: Typed[],
  stamp: string,
  how: How,
  /** Only the fields of this Setup section (`#team`); every field when not given. */
  only?: string,
) {
  // One look at the page per pass, once what the last answer set off is drawn:
  // the fields not typed into yet, and what opens more of them (every closed
  // <details>, opened here, and every opening button, clicked below).
  const scan = () =>
    page.evaluate(
      async ({ selector, start, scope, names }) => {
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
        });
        type Marked = HTMLInputElement & { __typed?: number };
        type Opener = HTMLButtonElement & { __opened?: boolean };
        const w = window as unknown as { __fields?: Marked[]; __toOpen?: Opener[] };
        const root = document.querySelector(scope);
        for (const details of root?.querySelectorAll('details:not([open])') ?? [])
          (details as HTMLDetailsElement).open = true;
        w.__toOpen = [...(root?.querySelectorAll<Opener>('button') ?? [])].filter((b) => {
          if (b.__opened || !names.includes(b.innerText.trim()) || !b.checkVisibility())
            return false;
          b.__opened = true;
          return true;
        });
        // Setup's sections, by its own list (the menu beside the page).
        const sections = [...document.querySelectorAll('nav a[href^="#"]')]
          .map((a) => document.getElementById(a.getAttribute('href')?.slice(1) ?? ''))
          .filter((el) => el !== null);
        const fresh = [...(root?.querySelectorAll<Marked>(`:is(${selector})`) ?? [])].filter(
          (el) => el.__typed === undefined && !el.disabled && !el.readOnly && el.checkVisibility(),
        );
        const fields = fresh.map((el, i) => {
          const n = start + i;
          el.__typed = n;
          (w.__fields ??= [])[n] = el;
          const label =
            el.labels?.[0]?.innerText.trim() ?? el.getAttribute('aria-label') ?? `field ${n}`;
          const section = sections.find((sec) => sec.contains(el));
          return { n, label, type: el.type, where: section ? `#${section.id}` : location.pathname };
        });
        return { fields, openers: w.__toOpen.length };
      },
      { selector: TYPED, start: typed.length, scope: only ?? 'main', names: OPENERS },
    );
  for (;;) {
    const { fields, openers } = await scan();
    await typeFields(page, fields, typed, stamp, how);
    if (openers === 0) return;
    const toOpen = await page.evaluateHandle(
      () => (window as unknown as { __toOpen: HTMLButtonElement[] }).__toOpen,
    );
    for (const property of (await toOpen.getProperties()).values())
      await property.asElement()?.click();
  }
}

/** Types into each field just found, noting the buttons its typing turns on. */
async function typeFields(
  page: Page,
  found: { n: number; label: string; type: string; where: string }[],
  typed: Typed[],
  stamp: string,
  how: How,
) {
  for (const field of found) {
    const value = valueFor(field, stamp);
    const handle = (
      await page.evaluateHandle(
        (n) => (window as unknown as { __fields: Element[] }).__fields[n],
        field.n,
      )
    ).asElement();
    if (!handle) throw new Error(`field ${field.label} lost before typing`);
    // The buttons this typing turns on are the field's main buttons.
    await page.evaluate(() => {
      const w = window as unknown as { __off: HTMLButtonElement[] };
      w.__off = [...document.querySelectorAll<HTMLButtonElement>('main button')].filter(
        (b) => b.disabled,
      );
    });
    if (how === 'typed') await handle.fill(value);
    else
      await handle.evaluate((el, v) => {
        (el as HTMLInputElement).value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
    await page.evaluate((n) => {
      const w = window as unknown as {
        __off: HTMLButtonElement[];
        __fields: (Element & { __unlocks?: HTMLButtonElement[] })[];
      };
      const el = w.__fields[n];
      if (el) el.__unlocks = w.__off.filter((b) => b.isConnected && !b.disabled);
    }, field.n);
    typed.push({ ...field, value });
  }
}

/**
 * Releases the page's loads one at a time, typing into each field as it
 * appears (only the given section's, when one is given).
 */
async function typeThroughLoads(
  page: Page,
  loads: Awaited<ReturnType<typeof holdLoads>>,
  stamp: string,
  how: How,
  only?: string,
) {
  const typed: Typed[] = [];
  const open = loads.open;
  // The page's first load (who is signed in) is asked for before anything is drawn.
  await expect.poll(loads.held).toBeGreaterThan(0);
  for (;;) {
    await typeNewFields(page, typed, stamp, how, only);
    // Wait for the next load the page asks for, or for the page to be done asking.
    await expect.poll(() => loads.held() > 0 || open() === 0).toBe(true);
    if (loads.held() === 0) break;
    await loads.releaseOne();
  }
  loads.stop();
  await expect.poll(open).toBe(0);
  await drawn(page);
  return typed;
}

/**
 * What each field shows now: still mounted, still holding what was typed, and
 * its main buttons enabled: those its typing turned on, or where it turned
 * none on (already on, or on only with another field), its form's submit
 * button, or else the nearest button around it in its section.
 */
async function check(page: Page, typed: Typed[], label: string) {
  interface Seen {
    mounted: boolean;
    kept: boolean;
    now: string;
    buttons: string[];
  }
  const seen = await page.evaluate(
    (fields): Seen[] =>
      fields.map(({ n, value }) => {
        type Field = HTMLInputElement & { __unlocks?: HTMLButtonElement[] };
        const w = window as unknown as { __fields: Field[]; __main?: HTMLButtonElement[][] };
        const sections = [...document.querySelectorAll('nav a[href^="#"]')].map((a) =>
          document.getElementById(a.getAttribute('href')?.slice(1) ?? ''),
        );
        const el = w.__fields[n];
        if (!el?.isConnected) return { mounted: false, kept: false, now: '', buttons: [] };
        let main = (el.__unlocks ?? []).filter((b) => b.isConnected);
        if (main.length === 0 && el.form) {
          const submit = el.form.querySelector<HTMLButtonElement>(
            'button[type=submit],button:not([type])',
          );
          if (submit) main = [submit];
        }
        for (
          let at = el.parentElement;
          main.length === 0 && !el.form && at && at.tagName !== 'MAIN';
          at = at.parentElement
        ) {
          const button = at.querySelector('button');
          if (button) main = [button];
          // Not past the field's own Setup section.
          if (sections.includes(at)) break;
        }
        (w.__main ??= [])[n] = main;
        return {
          mounted: true,
          kept: el.value === value,
          now: el.value,
          buttons: main.map((b) => b.innerText.trim()),
        };
      }),
    typed.map(({ n, value }) => ({ n, value })),
  );
  const report = typed.map((f, i) => ({ where: f.where, label: f.label, ...seen[i] }));
  console.log(`FIELDS ${label} ${JSON.stringify(report)}`);
  for (const [i, field] of typed.entries()) {
    const r = seen[i];
    if (!r) continue;
    const name = `${field.where} › ${field.label}`;
    expect.soft(r.mounted, `${name}: still the same field (not mounted again)`).toBe(true);
    expect.soft(r.kept, `${name}: keeps what was typed (now "${r.now}")`).toBe(true);
    for (const [j, button] of r.buttons.entries())
      // A list is checked once its text settles: its button can take a moment.
      await expect.soft
        .poll(
          () =>
            page.evaluate(
              ([n, k]) =>
                !(window as unknown as { __main: HTMLButtonElement[][] }).__main[n]?.[k]?.disabled,
              [field.n, j] as const,
            ),
          { message: `${name}: "${button}" is enabled`, timeout: 3000 },
        )
        .toBe(true);
  }
}

for (const how of HOW) {
  // One test per section: each releases every load one at a time, as a whole
  // Setup would, and types into its own section's fields as they appear.
  for (const id of SECTIONS)
    test(`Setup's #${id} keeps what was ${how} while its loads arrive`, async ({ page }, info) => {
      await useLanguage(page, 'en');
      await signUpSiteByRequest(page, `mounts-${id}-${how}-${info.project.name}`);
      const stamp = `${info.project.name}-${String(Date.now())}`;
      await page.goto('about:blank');
      const requests = countRequests(page);
      const loads = await holdLoads(page);
      await page.goto('/app/setup');
      const typed = await typeThroughLoads(page, loads, stamp, how, `#${id}`);

      // The page's own section list is the one these tests were made from.
      const menu = await page
        .locator('nav a[href^="#"]')
        .evaluateAll((links) => links.map((a) => a.getAttribute('href')?.slice(1)));
      expect(menu, 'Setup’s sections, as SetupPage.tsx lists them').toEqual(SECTIONS);
      console.log(`Setup #${id} ${how} on ${info.project.name}: ${String(typed.length)} fields`);
      if (MUST_TYPE.includes(id)) expect(typed.length, `#${id} has fields`).toBeGreaterThan(0);
      await check(page, typed, `setup #${id} ${how} ${info.project.name}`);
      const repeated = Object.entries(requests).filter(([, count]) => count > 1);
      expect.soft(repeated, 'a request repeated: a load that never settles').toEqual([]);
    });

  test(`every Setup page a section links to keeps what was ${how} while its loads arrive`, async ({
    page,
  }, info) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `mounts-pages-${how}-${info.project.name}`);
    const stamp = `${info.project.name}-${String(Date.now())}`;
    await page.goto('/app/setup');
    await expect(page.locator('nav a[href^="#"]').first()).toBeAttached();
    // One of each kind: /setup/types/<id> and /setup/types/<other id> are one form.
    const pages = await page.evaluate(() => {
      const ids = [...document.querySelectorAll('nav a[href^="#"]')].map((a) =>
        a.getAttribute('href')?.slice(1),
      );
      const kinds = new Map<string, string>();
      for (const id of ids)
        for (const a of document.getElementById(id ?? '')?.querySelectorAll('a[href]') ?? []) {
          const path = new URL((a as HTMLAnchorElement).href).pathname;
          if (!path.startsWith('/app/setup/')) continue;
          const kind = path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id');
          if (!kinds.has(kind)) kinds.set(kind, path);
        }
      return [...kinds.values()];
    });
    console.log(`Setup pages on ${info.project.name}`, pages);
    expect(pages.length).toBeGreaterThan(2);
    for (const path of pages) {
      await page.goto('about:blank');
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      page.removeAllListeners('request');
      const loads = await holdLoads(page);
      await page.goto(path);
      const typed = await typeThroughLoads(page, loads, stamp, how);
      await check(
        page,
        typed,
        `${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')} ${how} ${info.project.name}`,
      );
    }
  });
}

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
