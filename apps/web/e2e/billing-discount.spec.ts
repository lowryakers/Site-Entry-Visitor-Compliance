// A promotion code or coupon on the plan (decision 0104): Billing says so next
// to the site's own price, with what Stripe reports (the name, the percent or
// amount, and when it ends), and a trial's first-charge line takes it into
// account. English and Spanish, each screen sound (axe, no sideways scroll).
// The browser suite's server has billing off, so billing is stubbed as
// billing-price.spec.ts does.
import type { Browser, Page, Route } from '@playwright/test';
import type { BillingState, Discount, Language } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';

const DAY = 86_400_000;
const END = new Date(Date.now() + 180 * DAY).toISOString();
const base: BillingState = {
  enabled: true,
  status: 'active',
  plan: 'monthly',
  priceCents: 4900,
  trialEnd: null,
  currentPeriodEnd: new Date(Date.now() + 20 * DAY).toISOString(),
  cancelAtPeriodEnd: false,
  cancelAt: null,
  discount: null,
  qrActive: true,
  trialAvailable: false,
  deletesOn: null,
};
const PILOT: Discount = {
  name: 'Pilot code',
  percentOff: 100,
  amountOffCents: null,
  duration: 'repeating',
  endsAt: END,
};
const TWENTY: Discount = {
  name: null,
  percentOff: 20,
  amountOffCents: null,
  duration: 'repeating',
  endsAt: END,
};
const trialing = (discount: Discount | null): BillingState => ({
  ...base,
  status: 'trialing',
  trialEnd: new Date(Date.now() + 10 * DAY).toISOString(),
  discount,
});

const CASES: {
  name: string;
  state: BillingState;
  en: (RegExp | string)[];
  es: (RegExp | string)[];
}[] = [
  {
    name: 'a 100% pilot code',
    state: { ...base, discount: PILOT },
    en: [/\$49 per location per month/, /^Pilot code: 100% off until \w+ \d+, \d{4}$/],
    es: [/\$49 por ubicación al mes/, /^Pilot code: 100% de descuento hasta el /],
  },
  {
    name: 'a partial code',
    state: { ...base, discount: TWENTY },
    en: [/\$49 per location per month/, /^20% off until \w+ \d+, \d{4}$/],
    es: [/\$49 por ubicación al mes/, /^20% de descuento hasta el /],
  },
  {
    name: 'an amount off for as long as the plan runs',
    state: {
      ...base,
      discount: {
        name: 'Multi-site deal',
        percentOff: null,
        amountOffCents: 1000,
        duration: 'forever',
        endsAt: null,
      },
    },
    en: ['Multi-site deal: $10 off for as long as the plan runs'],
    es: ['Multi-site deal: $10 de descuento mientras dure el plan'],
  },
  {
    name: 'a trial with a 100% code',
    state: trialing(PILOT),
    en: [
      /^Pilot code: 100% off until /,
      /^Nothing is charged when your free trial ends on .+: your discount covers it\.$/,
    ],
    es: [
      /^Pilot code: 100% de descuento hasta el /,
      /^No se cobra nada cuando termine su prueba gratuita el .+: su descuento lo cubre\.$/,
    ],
  },
  {
    name: 'a trial with a partial code',
    state: trialing(TWENTY),
    en: [/^Your payment method is charged \$49 per location, less your discount, on /],
    es: [/^Se cobrarán \$49 por ubicación, menos su descuento, a su método de pago el /],
  },
];

async function billingWith(page: Page, state: BillingState) {
  await page.route('**/api/billing', (route: Route) => route.fulfill({ json: state }));
  await page.goto('/app/billing');
}

for (const language of ['en', 'es'] as const)
  test.describe(`Billing with a discount, in ${language}`, () => {
    for (const c of CASES)
      test(`${c.name}: said plainly, next to the site’s own price`, async ({ page }) => {
        await useLanguage(page, 'en');
        await signUpSiteByRequest(
          page,
          `discount-${language}-${c.name.replace(/[^a-z0-9]+/gi, '-').slice(0, 20)}`,
        );
        await useLanguage(page, language);
        await billingWith(page, c.state);
        for (const line of c[language])
          await expect(
            typeof line === 'string' ? page.getByText(line, { exact: true }) : page.getByText(line),
          ).toBeVisible();
        await screenIsSound(page);
      });

    test('no discount: no discount line, and the plain first charge', async ({ page }) => {
      await useLanguage(page, 'en');
      await signUpSiteByRequest(page, `discount-${language}-none`);
      await useLanguage(page, language);
      await billingWith(page, trialing(null));
      await expect(
        page.getByText(language === 'en' ? /% off|\$\d+ off/ : /de descuento/),
      ).toHaveCount(0);
      await expect(
        page.getByText(
          language === 'en'
            ? /^Your payment method is charged \$49 on /
            : /^Se cobrarán \$49 a su método de pago el /,
        ),
      ).toBeVisible();
      await screenIsSound(page);
    });

    test('an admin reads the same discount line, and cannot change it', async ({ page }) => {
      await useLanguage(page, 'en');
      await signUpSiteByRequest(page, `discount-${language}-admin`);
      await useLanguage(page, language);
      await page.route('**/api/me', async (route: Route) => {
        const res = await route.fetch();
        const me = (await res.json()) as { user: object };
        await route.fulfill({
          response: res,
          json: { ...me, user: { ...me.user, role: 'admin' } },
        });
      });
      await billingWith(page, { ...base, discount: PILOT });
      await expect(page.getByText(/^Pilot code: 100%/)).toBeVisible();
      // Admins read billing (decision 0026): the owner-only notice, no manage button.
      await expect(page.getByRole('button', { name: /Manage billing|Administrar/ })).toHaveCount(0);
      // Nothing on the page applies, changes or removes a code.
      await expect(page.getByRole('textbox')).toHaveCount(0);
      await screenIsSound(page);
    });
  });

// The pictures for review (docs/screenshots/pilot-promo-codes/): an
// iPhone-sized phone and a desktop, both languages. SCREENSHOTS=1 to refresh.
test('screenshots', async ({ browser }, info) => {
  test.skip(!process.env.SCREENSHOTS || info.project.name !== 'phone-android', 'on request');
  test.setTimeout(300_000);
  const sizes = {
    '390': { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    desktop: { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
  } as const;
  const widths: string[] = [];
  for (const [device, size] of Object.entries(sizes))
    for (const language of ['en', 'es'] as const)
      for (const [shot, state] of [
        ['billing-100', { ...base, discount: PILOT }],
        ['billing-trial-100', trialing(PILOT)],
        // A partial code, on the phone only.
        ...(device === '390' ? ([['billing-20', { ...base, discount: TWENTY }]] as const) : []),
      ] as const)
        widths.push(await shoot(browser, `${shot}-${device}-${language}`, size, language, state));
  console.log(widths.join('\n'));
});

async function shoot(
  browser: Browser,
  file: string,
  size: { viewport: { width: number; height: number }; isMobile: boolean; hasTouch: boolean },
  language: Language,
  state: BillingState,
): Promise<string> {
  const context = await browser.newContext({ ...size, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.setExtraHTTPHeaders({
    'x-forwarded-for': `10.251.${file.length}.${language === 'en' ? 1 : 2}`,
  });
  await useLanguage(page, 'en');
  await signUpSiteByRequest(page, `promo-shot-${file}`, 'starter', 'Mesa Foods');
  await useLanguage(page, language);
  await billingWith(page, state);
  await expect(page.getByText(/^Pilot code|^20%/).first()).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.screenshot({
    path: `../../docs/screenshots/pilot-promo-codes/${file}.png`,
    fullPage: true,
  });
  await context.close();
  return `${file}: scrollWidth ${String(width)} at ${String(size.viewport.width)}`;
}
