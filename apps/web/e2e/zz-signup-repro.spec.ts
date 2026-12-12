// DIAGNOSTIC ONLY (branch claude/iphone-signup-repro, never merged): the
// sign-up steps of accounts.ts signUpSite, instrumented. On a failure it prints
// one REPRO line with every request and response around the submit, console
// errors, the page URL and its visible text.
import { expect, test } from './test.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;

test('sign-up reaches Check your email', async ({ page }, info) => {
  const events: string[] = [];
  const t0 = Date.now();
  const at = () => `${String(Date.now() - t0)}ms`;
  page.on('request', (r) => {
    if (r.url().includes('/api/'))
      events.push(`${at()} > ${r.method()} ${new URL(r.url()).pathname}`);
  });
  page.on('response', (r) => {
    if (r.url().includes('/api/'))
      events.push(`${at()} < ${String(r.status())} ${new URL(r.url()).pathname}`);
  });
  page.on('requestfailed', (r) => {
    events.push(
      `${at()} x ${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText ?? ''}`,
    );
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') events.push(`${at()} console.error ${msg.text()}`);
  });
  page.on('pageerror', (e) => {
    events.push(`${at()} pageerror ${e.message}`);
  });

  const pack = PACKS.find((p) => p.id === 'starter');
  if (!pack) throw new Error('no starter pack');
  const email = `repro-${String(info.repeatEachIndex)}-${String(Date.now())}@example.com`;
  try {
    await page.goto('/signup');
    events.push(`${at()} loaded ${page.url()}`);
    await page.getByLabel(m['signup.company']).fill(`Site repro ${String(info.repeatEachIndex)}`);
    await page.getByLabel(m['signup.location']).fill('Plant 1');
    await page.getByRole('radio', { name: pack.name.en }).check();
    const lean = page.getByRole('radio', { name: m['signup.setup.full'] });
    const leanVisible = await lean.isVisible();
    events.push(`${at()} lean visible=${String(leanVisible)}`);
    if (leanVisible) await lean.check();
    await page.getByLabel(m['signup.name']).fill('Sam Lee');
    await page.getByLabel(m['signup.email']).fill(email);
    const submit = page.getByRole('button', { name: m['signup.submit'] });
    events.push(
      `${at()} submit enabled=${String(await submit.isEnabled())} inViewport=${String(await submit.isVisible())}`,
    );
    await submit.click();
    events.push(`${at()} clicked`);
    await expect(page.getByRole('heading', { name: m['checkEmail.title'] })).toBeVisible();
  } catch (error) {
    const text = (
      await page
        .locator('body')
        .innerText()
        .catch(() => '?')
    ).replace(/\s+/g, ' ');
    const active = await page.evaluate(() => {
      const el = document.activeElement;
      return el ? `${el.tagName}#${el.id} ${el.getAttribute('aria-label') ?? ''}` : 'none';
    });
    console.log(
      `REPRO ${JSON.stringify({
        run: info.repeatEachIndex,
        project: info.project.name,
        url: page.url(),
        active,
        events,
        text: text.slice(0, 1500),
      })}`,
    );
    throw error;
  }
});
