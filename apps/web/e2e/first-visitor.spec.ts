// The real path from sign-up to the first visitor, with billing on (decision
// 0056): "Check your email" says what to look for and opens the owner's
// webmail, "Start free trial" goes straight to Stripe's Checkout, and Checkout
// comes back to the next step, the poster (decision 0073). Billing and Checkout are stood in
// for (billing-double.ts); Stripe is never called.
import { fileURLToPath } from 'node:url';
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { billingOn, CHECKOUT_TITLE, checkoutSteps, PRICE_IDS } from './billing-double.ts';
import { screenIsSound, staffNav, useLanguage } from './flows.ts';
import { emailCount, subjectsTo } from './mailbox.ts';
import { CATALOG, PACKS } from './packs.ts';

const m = CATALOG.en;
// Kept for review (CI uploads them per device).
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

/** The checklist on "Your site is ready", one item per step. */
const steps = (page: Page, language: 'en' | 'es' = 'en') =>
  page
    .getByRole('region', { name: CATALOG[language]['start.title'] })
    .getByRole('list')
    .getByRole('listitem');

for (const plan of ['monthly', 'yearly'] as const) {
  test(`"Your site is ready" goes straight to Checkout for the ${plan} plan, with the trial`, async ({
    page,
  }, info) => {
    await useLanguage(page, 'en');
    await signUpSite(page, `straight-${plan}-${info.project.name}`);
    const billing = await billingOn(page);
    await page.goto('/app');
    const panel = page.getByRole('region', { name: m['start.title'] });
    const monthly = panel.getByRole('button', { name: m['start.trialAction'], exact: true });
    const yearly = panel.getByRole('button', {
      name: m['start.trialYearly'].replace('{price}', String(PRICES.yearly)),
    });
    // Filled: the screen's one orange "start" action (decision 0129).
    await expect(monthly).toHaveClass(/\bbtn-cta\b/);
    await expect(yearly).toBeVisible();
    await expect(
      panel.getByText(m['start.trialThen'].replace('{price}', String(PRICES.monthly))),
    ).toBeVisible();
    await screenIsSound(page);

    await (plan === 'monthly' ? monthly : yearly).click();
    // No Billing screen in between.
    await expect(page.getByRole('heading', { name: CHECKOUT_TITLE })).toBeVisible();
    expect(billing.seen).toEqual([
      { plan, language: 'en', price: PRICE_IDS[plan], trialDays: TRIAL_DAYS },
    ]);
  });
}

for (const language of ['en', 'es'] as const)
  test(`${language}: back from Checkout, the poster, with "Your trial has started", even before Stripe’s webhook`, async ({
    page,
  }, info) => {
    const l = CATALOG[language];
    await signUpSite(page, `back-${language}-${info.project.name}`);
    await useLanguage(page, language);
    const billing = await billingOn(page, { webhookLate: true });
    // An address alone never shows the trial as started.
    await page.goto('/app/?started=1');
    await expect(steps(page, language).nth(0)).not.toContainText(l['start.done']);
    await page.getByRole('button', { name: l['start.trialAction'], exact: true }).click();
    for (const step of checkoutSteps(page)) await step();

    // On the poster (decision 0073), not Billing or "Your site is ready".
    const poster = page.getByRole('article', { name: l['poster.open'] });
    await expect(poster).toBeVisible();
    await expect(page).toHaveURL(/\/app\/qr\/[^/]+\/poster$/);
    const started = page.getByRole('status').filter({ hasText: l['poster.trialStarted'] });
    await expect(started).toBeVisible();
    await expect(started).toContainText(l['poster.trialNext']);
    // At the top: above Print and the poster.
    const top = async (loc: ReturnType<Page['locator']>) => (await loc.boundingBox())?.y ?? 0;
    expect(await top(started)).toBeLessThan(
      await top(page.getByRole('button', { name: l['poster.print'] })),
    );
    expect(await top(started)).toBeLessThan(await top(poster));
    await screenIsSound(page);
    await page.screenshot({
      path: fileURLToPath(
        new URL(`poster-trial-started-${language}-${info.project.name}.png`, SHOTS),
      ),
      fullPage: true,
    });

    // Straight on to "Your site is ready" while the webhook is still on its
    // way: the trial is done there too, never "Start free trial" again.
    await (await staffNav(page)).getByRole('link', { name: l['nav.onSite'] }).click();
    await expect(page.getByRole('heading', { name: l['start.title'] })).toBeVisible();
    await expect(steps(page, language).nth(0)).toContainText(l['start.done']);
    await expect(page.getByRole('button', { name: l['start.trialAction'] })).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: l['billing.started'] })).toBeVisible();
    await screenIsSound(page);
    await page.screenshot({
      path: fileURLToPath(
        new URL(`start-trial-starting-${language}-${info.project.name}.png`, SHOTS),
      ),
    });

    // The webhook lands: billing says so too, and the note goes.
    billing.webhook();
    await expect(page.getByText(l['billing.started'])).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: l['start.title'] })).toBeVisible();
    await expect(steps(page, language).nth(0)).toContainText(l['start.done']);
    // The poster is now the filled (Deep Teal) button.
    await expect(page.getByRole('link', { name: l['start.posterAction'] })).toHaveClass(
      /\bbtn-primary\b/,
    );
    await expect(page.getByRole('button', { name: l['start.trialAction'] })).toHaveCount(0);

    // The note was for that arrival alone: the poster on its own says nothing of it.
    await page.goBack();
    await expect(poster).toBeVisible();
    await page.reload();
    await expect(poster).toBeVisible();
    await expect(page.getByText(l['poster.trialStarted'])).toHaveCount(0);

    // Any other return to Billing stays on Billing, as before.
    await page.goto('/app/billing?started=1');
    await expect(page.getByRole('heading', { name: l['billing.title'] })).toBeVisible();
  });

async function signUpWith(page: Page, email: string, language: 'en' | 'es') {
  const l = CATALOG[language];
  const starter = PACKS.find((p) => p.id === 'starter');
  await useLanguage(page, language);
  await page.goto('/signup');
  await page.getByLabel(l['signup.company']).fill('Webmail Foods');
  await page.getByRole('radio', { name: starter?.name[language] ?? '' }).check();
  await page.getByLabel(l['signup.name']).fill('Sam Lee');
  await page.getByLabel(l['signup.email']).fill(email);
  await page.getByRole('button', { name: l['signup.submit'] }).click();
  await expect(page.getByRole('heading', { name: l['checkEmail.title'] })).toBeVisible();
}

for (const language of ['en', 'es'] as const) {
  test(`${language}: "Check your email" names the sender and subject, and opens Gmail for a Gmail address`, async ({
    page,
  }, info) => {
    const l = CATALOG[language];
    const email = `owner.${language}.${info.project.name}.${Date.now()}@gmail.com`;
    await signUpWith(page, email, language);
    await expect.poll(() => emailCount(email)).toBe(1);
    // What the screen says to look for is what was sent.
    await expect(page.getByRole('definition').nth(0)).toHaveText(COMPANY.email);
    await expect(page.getByRole('definition').nth(1)).toHaveText(subjectsTo(email)[0] ?? '');
    const gmail = page.getByRole('link', { name: l['checkEmail.openGmail'] });
    await expect(gmail).toHaveAttribute(
      'href',
      `https://mail.google.com/mail/u/0/#search/from%3A${encodeURIComponent(COMPANY.email)}`,
    );
    await expect(gmail).toHaveAttribute('target', '_blank');
    expect((await gmail.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole('link', { name: l['checkEmail.openOutlook'] })).toHaveCount(0);
    await screenIsSound(page);

    // Sent again, it is a sign-in link, with that subject.
    await page.getByRole('button', { name: l['checkEmail.resend'] }).click();
    await expect.poll(() => emailCount(email)).toBe(2);
    await expect(page.getByRole('definition').nth(1)).toHaveText(subjectsTo(email)[1] ?? '');
  });

  test(`${language}: "Check your email" adds no mail link for a work address`, async ({
    page,
  }, info) => {
    const l = CATALOG[language];
    // A long one, as work addresses can be: it wraps, never pushing the page sideways.
    const email = `maintenance.supervisor.${language}.${info.project.name}.${Date.now()}@ridgelinefoods.example.com`;
    await signUpWith(page, email, language);
    await expect.poll(() => emailCount(email)).toBe(1);
    await expect(page.getByRole('definition').nth(1)).toHaveText(subjectsTo(email)[0] ?? '');
    for (const name of [l['checkEmail.openGmail'], l['checkEmail.openOutlook']])
      await expect(page.getByRole('link', { name })).toHaveCount(0);
    await expect(page.locator('a[target="_blank"]')).toHaveCount(0);
    await screenIsSound(page);
  });
}

test('"Check your email" opens Outlook for an Outlook address', async ({ page }, info) => {
  const email = `owner-${info.project.name}-${Date.now()}@Hotmail.com`;
  await signUpWith(page, email, 'en');
  const outlook = page.getByRole('link', { name: m['checkEmail.openOutlook'] });
  await expect(outlook).toHaveAttribute('href', 'https://outlook.live.com/mail/0/');
  await expect(outlook).toHaveAttribute('target', '_blank');
  expect((await outlook.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole('link', { name: m['checkEmail.openGmail'] })).toHaveCount(0);
});
