// Signing up a site through the browser, the way a customer does.
//
// If sign-up does not reach "Check your email", the helper prints what the
// page looked like to the job log before failing, so a failure that happens
// once in hundreds of runs explains itself (the reports themselves cannot
// always be downloaded). Nothing here is retried, and no app code is involved:
// the form's mounts are counted by a MutationObserver installed before the app
// loads, and React's own value for each field is read from the props React
// keeps on the element.
import {
  expect,
  type ConsoleMessage,
  type Locator,
  type Page,
  type Request,
  type Response,
} from '@playwright/test';
import { latestLinkTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;

export interface Site {
  email: string;
  /** Path of the site's QR link, e.g. /e/abc… */
  qrPath: string;
}

/** How many network events the failure report shows: the last ones. */
const NETWORK_SHOWN = 20;

interface FieldState {
  label: string;
  /** What the input shows. */
  dom: string;
  /** What React last rendered into it: the form's state, as React has it. */
  react: string | null;
  invalid: boolean;
  disabled: boolean;
  checked?: boolean;
}

interface FormState {
  url: string;
  /** Times the sign-up form was put on the page; more than 1 is a re-mount. */
  formMounts: number;
  fields: FieldState[];
  submit: { present: boolean; disabled: boolean } | null;
  /** Industries offered on the page; none means they had not loaded. */
  industriesShown: number;
  /** Validation and notices on the page. */
  messages: string[];
  headings: string[];
}

/** Counts insertions of the sign-up form, from before the app's first script. */
async function countFormMounts(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __signupMounts?: number };
    if (w.__signupMounts !== undefined) return;
    w.__signupMounts = 0;
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const hits =
            (node.matches('form#signup') ? 1 : 0) + node.querySelectorAll('form#signup').length;
          w.__signupMounts = (w.__signupMounts ?? 0) + hits;
        }
    }).observe(document, { childList: true, subtree: true });
  });
}

async function formState(page: Page): Promise<FormState> {
  return page.evaluate(() => {
    const reactValue = (el: Element): string | null => {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
      if (!key) return null;
      const props = (el as unknown as Record<string, { value?: string | number } | undefined>)[key];
      if (props?.value === undefined) return null;
      return String(props.value);
    };
    const labelOf = (el: HTMLInputElement | HTMLSelectElement) =>
      (el.labels?.[0]?.textContent ?? el.getAttribute('aria-label') ?? el.name).trim();
    const fields = [...document.querySelectorAll('form#signup input, form#signup select')].map(
      (node) => {
        const el = node as HTMLInputElement;
        const state: FieldState = {
          label: labelOf(el),
          dom: el.type === 'radio' || el.type === 'checkbox' ? el.value : el.value,
          react: reactValue(el),
          invalid: el.getAttribute('aria-invalid') === 'true',
          disabled: el.disabled,
        };
        if (el.type === 'radio' || el.type === 'checkbox') state.checked = el.checked;
        return state;
      },
    );
    const submit = document.querySelector<HTMLButtonElement>('button[form="signup"]');
    return {
      url: location.href,
      formMounts: (window as unknown as { __signupMounts?: number }).__signupMounts ?? -1,
      fields,
      submit: submit ? { present: true, disabled: submit.disabled } : null,
      industriesShown: document.querySelectorAll('form#signup input[type="radio"]').length,
      messages: [...document.querySelectorAll('[role="alert"], [role="status"], [id$="-error"]')]
        .map((e) => e.textContent.trim())
        .filter(Boolean),
      headings: [...document.querySelectorAll('h1, h2')].map((e) => e.textContent.trim()),
    };
  });
}

/** The form, one line per field: what the input shows, and React's value if it differs. */
function describe(state: FormState | null): string[] {
  if (!state) return ['  (not reached)'];
  const button = state.submit
    ? `"Create my site" ${state.submit.disabled ? 'DISABLED' : 'enabled'}`
    : '"Create my site" not on the page';
  return [
    `  ${state.url} · form mounted ${String(state.formMounts)}× · ${button} · industries shown: ${String(state.industriesShown)}${state.industriesShown === 0 ? ' (not loaded)' : ''}`,
    ...state.fields.map((f) => {
      const value =
        f.checked === undefined
          ? JSON.stringify(f.dom)
          : `${f.dom}${f.checked ? ' (checked)' : ''}`;
      const react =
        f.react !== null && f.react !== f.dom ? ` · React has ${JSON.stringify(f.react)}` : '';
      const flags = `${f.invalid ? ' · INVALID' : ''}${f.disabled ? ' · disabled' : ''}`;
      return `  ${f.label}: ${value}${react}${flags}`;
    }),
    `  messages: ${state.messages.length ? state.messages.map((t) => JSON.stringify(t)).join(', ') : 'none'}`,
    `  headings: ${state.headings.map((t) => JSON.stringify(t)).join(', ')}`,
  ];
}

/** Says which kind of failure the evidence shows. */
function verdict(
  afterFill: Record<string, string>,
  beforeClick: FormState | null,
  atFailure: FormState | null,
  posts: number,
): string {
  const lostAtFill = Object.entries(afterFill).filter(([, v]) => v === '');
  if (lostAtFill.length)
    return `the test's typing did not take (${lostAtFill.map(([k]) => k).join(', ')} empty right after fill)`;
  if (!beforeClick) return 'it failed before the form was filled in';
  const emptied = beforeClick.fields.filter((f) => f.checked === undefined && f.dom === '');
  if (emptied.length)
    return `the app emptied a typed field before submit (${emptied.map((f) => f.label).join(', ')})`;
  if ((atFailure?.formMounts ?? 1) > 1) return 'the form was mounted again (a re-mount reset it)';
  if (posts === 0) return 'the form was filled but no sign-up was sent';
  return 'sign-up was sent, but "Check your email" did not appear (see the network events)';
}

/** Network events, the test's steps and console errors, timed from the start of sign-up. */
function recordPage(page: Page) {
  const t0 = Date.now();
  const at = () => `+${String(Date.now() - t0).padStart(5)}ms`;
  const net: string[] = [];
  const steps: string[] = [];
  const path = (r: Request) => {
    const u = new URL(r.url());
    return `${r.method()} ${u.pathname}`;
  };
  const started = new Map<Request, number>();
  let signupPosts = 0;
  const onRequest = (r: Request) => {
    started.set(r, Date.now());
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/signup') signupPosts += 1;
    net.push(`${at()} → ${path(r)}`);
  };
  const took = (r: Request) => {
    const s = started.get(r);
    return s === undefined ? '' : ` after ${String(Date.now() - s)}ms`;
  };
  const onResponse = (res: Response) => {
    net.push(`${at()} ← ${String(res.status())} ${path(res.request())}${took(res.request())}`);
  };
  const onFailed = (r: Request) => {
    net.push(`${at()} ✗ ${path(r)} ${r.failure()?.errorText ?? ''}${took(r)}`);
  };
  const onConsole = (msg: ConsoleMessage) => {
    if (msg.type() === 'error' || msg.type() === 'warning')
      steps.push(`${at()} console.${msg.type()}: ${msg.text().slice(0, 200)}`);
  };
  const onPageError = (err: Error) =>
    steps.push(`${at()} page error: ${err.message.slice(0, 200)}`);
  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfailed', onFailed);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  return {
    note: (what: string) => steps.push(`${at()} ${what}`),
    steps: () => steps,
    network: () => net.slice(-NETWORK_SHOWN),
    signupPosts: () => signupPosts,
    stop: () => {
      page.off('request', onRequest);
      page.off('response', onResponse);
      page.off('requestfailed', onFailed);
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    },
  };
}

/** Fills a field, then checks it took: an empty field here is the typing, not the app. */
async function fillAndCheck(
  field: Locator,
  value: string,
  name: string,
  afterFill: Record<string, string>,
) {
  await field.fill(value);
  afterFill[name] = await field.inputValue();
  await expect(field, `${name}: the value typed is in the field right after typing`).toHaveValue(
    value,
  );
}

export async function signUpSite(
  page: Page,
  label: string,
  packId = 'starter',
  company = `Site ${label}`,
): Promise<Site> {
  const pack = PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error(`no pack ${packId}`);
  const email = `owner-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await countFormMounts(page);
  const record = recordPage(page);
  const afterFill: Record<string, string> = {};
  let beforeClick: FormState | null = null;
  try {
    await page.goto('/signup');
    const fields = {
      company: page.getByLabel(m['signup.company']),
      location: page.getByLabel(m['signup.location']),
      name: page.getByLabel(m['signup.name']),
      email: page.getByLabel(m['signup.email']),
    };
    await fillAndCheck(fields.company, company, 'company', afterFill);
    record.note('company typed');
    await fillAndCheck(fields.location, 'Plant 1', 'location', afterFill);
    record.note('site name typed');
    await page.getByRole('radio', { name: pack.name.en }).check();
    const lean = page.getByRole('radio', { name: m['signup.setup.full'] });
    if (await lean.isVisible()) await lean.check();
    record.note('industry chosen');
    await fillAndCheck(fields.name, 'Sam Lee', 'name', afterFill);
    await fillAndCheck(fields.email, email, 'email', afterFill);
    record.note('name and email typed');
    beforeClick = await formState(page);
    record.note(
      `just before the click: ${beforeClick.fields
        .filter((f) => f.checked === undefined)
        .map((f) => `${f.label}=${JSON.stringify(f.dom)}`)
        .join(' ')}`,
    );
    await page.getByRole('button', { name: m['signup.submit'] }).click();
    record.note('Create my site clicked');
    await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  } catch (error) {
    const atFailure = await formState(page).catch(() => null);
    console.log(
      [
        '',
        `######## SIGN-UP DID NOT REACH "CHECK YOUR EMAIL" (${label})`,
        `Which case: ${verdict(afterFill, beforeClick, atFailure, record.signupPosts())}`,
        `Values right after each fill: ${JSON.stringify(afterFill)}`,
        `Sign-up POSTs sent: ${String(record.signupPosts())}`,
        'Just before the click:',
        ...describe(beforeClick),
        'At the failure:',
        ...describe(atFailure),
        "The test's steps, and console errors:",
        ...record.steps(),
        `The last ${String(NETWORK_SHOWN)} network events, timed from the start of sign-up:`,
        ...record.network(),
        '########',
      ].join('\n'),
    );
    throw error;
  } finally {
    record.stop();
  }
  await page.goto(await latestLinkTo(email));
  await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
  await page.getByRole('link', { name: m['nav.qr'], exact: true }).click();
  const url = await page.locator('code').first().textContent();
  if (!url) throw new Error('no QR link');
  return { email, qrPath: new URL(url).pathname };
}
