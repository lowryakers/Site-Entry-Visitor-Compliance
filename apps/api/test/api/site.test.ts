import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { LEGAL_DOCUMENTS, LEGAL_VERSIONS } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { INDUSTRY_TEXT } from '../../src/site/industries.ts';
import { legalSource, SITE_TEXT } from '../../src/site/pages.ts';
import {
  COST_GUIDE_PATHS,
  MATRIX_PATHS,
  SAMPLE_PACKET_PATHS,
  SITEMAP_PATHS,
} from '../../src/site/registry.ts';
import { MATRIX_FEATURES, MATRIX_VENDORS } from '../../src/site/feature-matrix.ts';
import { PRICING_TEXT } from '../../src/site/pricing.ts';
import { SOLUTIONS } from '../../src/site/solutions.ts';
import { STATUS_URL, supportPage } from '../../src/site/support.ts';
import { CFR_117_10, SQFI, TOOL_PATHS } from '../../src/site/tools/pages.ts';
import { COMPETITORS } from '../../src/site/competitors.ts';
import { SQF_SOURCE } from '../../src/site/compare.ts';
import { quoteVendors } from '../../src/site/cost-guide.ts';
import { runtimeDatabase } from '../support/db.ts';
import { reviewedParts } from './fixtures/extract-reviewed.ts';

const APP = 'https://app.entrisa.test';
/** The mailing address, typed out here so a change to COMPANY is a change to this test too. */
const ADDRESS = '30 E Broadway, Suite 203, Salt Lake City, UT 84111';
const POSTAL = `Clinker Software LLC, ${ADDRESS}`;
/** A script that runs: any <script> but a JSON-LD data block (decision 0043). */
const EXECUTABLE_SCRIPT = /<script\b(?![^>]*type="application\/ld\+json")[^>]*>[\s\S]*?<\/script>/g;
const jsonLdBlocks = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (m) => m[1] ?? '',
  );
/** Every public page, as the sitemap lists them: a page added there is checked here too. */
const PUBLIC_PAGES = SITEMAP_PATHS;
/** The scripts a public page runs: the phone menu's everywhere, and the front
 * page's motion (in <head>, before the first paint), industry cards and video
 * player there only (decisions 0030, 0046, 0050, 0114). All external. */
const SCRIPTS_OF = (url: string) => [
  ...(url === '/' ? ['<script src="/site/motion-v3.js"></script>'] : []),
  '<script src="/site/menu-v3.js" defer></script>',
  ...(url === '/'
    ? [
        '<script src="/site/industries-v1.js" defer></script>',
        '<script src="/site/video-v11.js" defer></script>',
      ]
    : []),
];
/** Where a page's Start free trial goes: a solution page names itself (decision 0051). */
// Solution and comparison pages tag their sign-up links with their slug (decisions 0051, 0052).
// The cost guide tags both languages' links cost-guide (decision 0063).
const COST_GUIDE = Object.values(COST_GUIDE_PATHS) as string[];
// The feature comparison tags both languages' links compare (decision 0066).
const MATRIX_PAGES = Object.values(MATRIX_PATHS) as string[];
const SIGNUP_OF = (url: string) =>
  SOLUTIONS.some((s) => s.path === url) || COMPETITORS.some((c) => `/${c.slug}` === url)
    ? `${APP}/signup?from=${url.slice(1)}`
    : COST_GUIDE.includes(url)
      ? `${APP}/signup?from=cost-guide`
      : MATRIX_PAGES.includes(url)
        ? `${APP}/signup?from=compare`
        : `${APP}/signup`;
/** A page's language, from <html lang>: English, or Spanish where a page is
 * served in Spanish (decision 0063). */
const langOf = (html: string) => (/<html lang="(en|es)">/.exec(html)?.[1] ?? 'none') as 'en' | 'es';
/** The header's words in a page's language. */
const W = (
  key: 'pricing' | 'signIn' | 'startTrial' | 'main' | 'menu' | 'howItWorks',
  html: string,
) => SITE_TEXT[key][langOf(html)];
let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', publicUrl: APP });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

const get = (url: string, host = 'entrisa.test') =>
  app.inject({ method: 'GET', url, headers: { host } });

describe('the front page', () => {
  it('shows what a payment processor checks: business name, prices, contact, refund terms', async () => {
    const res = await get('/');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    const html = res.body;
    // Business name and its mailing address.
    expect(html).toContain(
      'Entrisa is a product of Clinker Software LLC, 30 E Broadway, Suite 203, Salt Lake City, UT 84111.',
    );
    // Prices and the trial.
    expect(html).toContain(`$${String(PRICES.monthly)}`);
    expect(html).toContain('per location per month');
    expect(html).toContain(`$${String(PRICES.yearly)}`);
    expect(html).toContain('per location per year');
    expect(html).toContain('14-day free trial');
    // Customer-service contact.
    expect(html).toContain('mailto:hello@entrisa.com');
    // Refund and cancellation terms, on the page itself and linked.
    expect(html).toContain('id="refunds"');
    expect(html).toContain('Refund &amp; Cancellation');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    // Starting a trial happens on the app's own address.
    expect(html).toContain(`href="${APP}/signup"`);
    // It reads the same with or without JavaScript: the scripts are external,
    // the phone menu's everywhere and the industry cards' on the front page
    // only (decisions 0030, 0046).
    for (const url of PUBLIC_PAGES) {
      const page = (await get(url)).body;
      const scripts = [...page.matchAll(EXECUTABLE_SCRIPT)].map((m) => m[0]);
      expect(scripts, url).toEqual(SCRIPTS_OF(url));
    }
  });

  it('heads every public page with the Entrisa logo, linked home, named for screen readers', async () => {
    for (const url of PUBLIC_PAGES) {
      const html = (await get(url)).body;
      expect(html).toMatch(
        /<a class="brand" href="\/"><img src="\/brand\/entrisa-logo-horizontal-teal-v2\.svg" alt="Entrisa"[^>]*><\/a>/,
      );
      expect(html).toContain('<link rel="icon" href="/favicon-v2.ico"');
      expect(html).toContain('<link rel="manifest" href="/site.webmanifest">');
    }
  });

  it('keeps what the payment processor reviewed word for word: pricing paragraph, refunds, footer', async () => {
    const reviewed = readFileSync(
      new URL('./fixtures/stripe-reviewed.html', import.meta.url),
      'utf8',
    );
    expect(reviewedParts((await get('/')).body) + '\n').toBe(reviewed);
  });

  it('lists pre-registration invites as included, says why the rest are left out, and drops the separate-price line (decisions 0111, 0115)', async () => {
    const included = { en: 'Pre-registration invites', es: 'Invitaciones de registro previo' };
    for (const lang of ['en', 'es'] as const) {
      expect(PRICING_TEXT.included[lang], lang).toContain(included[lang]);
      const left = PRICING_TEXT.notIncluded[lang];
      for (const [item] of left) expect(item, lang).not.toMatch(/regist/i);
      // Every left-out item says why, in a parenthetical, but single sign-on
      // and text-message alerts (decision 0115): the host alerts that are
      // included are named in the Included list instead, by email and by chat.
      expect(
        left.filter(([, why]) => why === null).map(([item]) => item),
        lang,
      ).toEqual(
        lang === 'en'
          ? ['Text-message alerts', 'Single sign-on (SSO)']
          : ['Alertas por mensaje de texto', 'Inicio de sesión único (SSO)'],
      );
      const alerts = PRICING_TEXT.included[lang].filter((item) => /\bSlack\b/.test(item));
      expect(alerts, lang).toHaveLength(1);
      for (const channel of [
        lang === 'en' ? 'email' : 'correo',
        'Slack',
        'Microsoft Teams',
        'Google Chat',
      ])
        expect(alerts[0], lang).toContain(channel);
    }
    const html = (await get('/')).body;
    const list = (cls: string) =>
      new RegExp(`<ul class="${cls}">([\\s\\S]*?)</ul>`).exec(html)?.[1] ?? '';
    expect(list('incl')).toContain('Pre-registration invites');
    expect(list('not-incl')).not.toMatch(/regist/i);
    expect(list('not-incl')).toContain('<li><span>Text-message alerts</span></li>');
    expect(list('incl')).toContain('Host alerts by email, Slack, Microsoft Teams, and Google Chat');
    expect(html).not.toContain('priced separately');
    expect(html).not.toContain('nothing else is');
  });

  it('works out the yearly saving and monthly equivalent from the prices', async () => {
    const html = (await get('/')).body;
    const saving = PRICES.monthly * 12 - PRICES.yearly;
    expect(html).toContain(`Save $${String(saving)}, two months free`);
    expect(html).toContain(
      `$${String(PRICES.yearly)} a year, which is $${(PRICES.yearly / 12).toFixed(2)} a month, billed yearly.`,
    );
    // The yearly plan comes first (decision 0079).
    expect(html.indexOf('<div class="plan rec">')).toBeLessThan(html.indexOf('<div class="plan">'));
    // The pricing links the sample audit packet (decision 0070), and it is served.
    expect(html).toContain(`<a href="${SAMPLE_PACKET_PATHS.en}">See a sample audit packet</a>`);
    expect((await get(SAMPLE_PACKET_PATHS.en)).statusCode).toBe(200);
    // "Two months free" has to be true of the prices.
    expect(saving).toBe(PRICES.monthly * 2);
  });

  it('answers questions without script, and points to the privacy policy and DPA', async () => {
    const html = (await get('/')).body;
    const section = (id: string) =>
      new RegExp(`<section aria-labelledby="${id}">[\\s\\S]*?</section>`).exec(html)?.[0] ?? '';
    expect(section('data')).toContain('href="/privacy"');
    expect(section('data')).toContain('href="/dpa"');
    expect(section('faq').match(/<details class="faq"><summary>/g)?.length).toBeGreaterThanOrEqual(
      4,
    );
  });
});

describe('the front page story', () => {
  it('has one h1, the headline, and every section a link or a test points to', async () => {
    const html = (await get('/')).body;
    const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) =>
      (m[1] ?? '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    expect(h1s).toEqual(['Every visitor. Screened, signed, accounted for.']);
    for (const id of ['problem-h', 'guide-h', 'what', 'who', 'audit', 'pricing', 'faq'])
      expect(html, id).toContain(`id="${id}"`);
    for (const id of ['refunds', 'data', 'contact']) expect(html, id).toContain(`id="${id}"`);
    // Every in-page link lands somewhere.
    for (const [, id] of html.matchAll(/href="(?:\/)?#([\w-]+)"/g))
      expect(html, `#${id ?? ''}`).toContain(`id="${id ?? ''}"`);
  });

  it('says the current monthly price and the trial under the hero’s buttons, from the prices', async () => {
    const html = (await get('/')).body;
    const fine = /<p class="fine">([\s\S]*?)<\/p>/.exec(html)?.[1]?.replace(/<[^>]+>/g, '');
    expect(fine).toBe(
      `$${String(PRICES.monthly)}/month per location · ${String(TRIAL_DAYS)}-day free trial`,
    );
    expect(/<p class="fine">([\s\S]*?)<\/p>/.exec(html)?.[1]).toContain(
      `<a class="fine-price" href="#pricing">$${String(PRICES.monthly)}/month per location</a>`,
    );
  });

  it('keeps "Cancel anytime" under the trial button on every comparison and cost page, in each language', async () => {
    // People there are weighing annual contracts (decision 0117): only the front
    // page's line drops it. Every comparison, cost guide and feature matrix page,
    // in whichever language it is served, so a page added to those groups is covered.
    const pages = [...COMPETITORS.map((c) => `/${c.slug}`), ...COST_GUIDE, ...MATRIX_PAGES];
    expect(pages.length).toBeGreaterThanOrEqual(8);
    for (const url of pages) {
      const html = (await get(url)).body;
      const fine = /<p class="fine">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '';
      expect(fine, url).toContain(
        { en: 'Cancel anytime', es: 'Cancele cuando quiera' }[langOf(html)],
      );
    }
  });

  it('links How it works and Pricing from the header, before Sign in, on every public page', async () => {
    for (const url of PUBLIC_PAGES) {
      const html = (await get(url)).body;
      expect(html, url).toMatch(
        new RegExp(
          `<nav class="top" aria-label="${W('main', html)}">\\s*<a class="how" href="/#how-it-works">${W('howItWorks', html)}</a>\\s*<a class="pricing" href="/#pricing">${W('pricing', html)}</a>\\s*<a href="[^"]*/login">${W('signIn', html)}</a>`,
        ),
      );
    }
  });

  it('says "Ditch the clipboard" once, in the closing heading, and the roll-call heading says what it shows', async () => {
    const html = (await get('/')).body;
    const text = (s: string) =>
      s
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const headings = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) =>
      text(m[2] ?? ''),
    );
    expect(headings.filter((h) => /ditch the clipboard/i.test(h))).toEqual([
      'Ditch the clipboard.',
    ]);
    // Anywhere on the page, not only in headings.
    expect(
      text(html.replace(/<script\b[\s\S]*?<\/script>/g, '')).match(/ditch the clipboard/gi),
    ).toHaveLength(1);
    expect(/<h2 id="closer-h"[^>]*>([\s\S]*?)<\/h2>/.exec(html)?.[1]).toBe(
      'Ditch the <em>clipboard.</em>',
    );
    expect(/<h2 id="counts-h"[^>]*>([\s\S]*?)<\/h2>/.exec(html)?.[1]).toBe(
      'Ready for an evacuation. <em>Ready for an audit.</em>',
    );
  });

  it('labels every illustration as sample data', async () => {
    const html = (await get('/')).body;
    const pictures = [...html.matchAll(/role="img"(?: [\w-]+="[^"]*")*/g)].map((m) => m[0]);
    expect(pictures.length).toBeGreaterThanOrEqual(3);
    for (const p of pictures) expect(p).toMatch(/aria-label="Illustration, with sample data: /);
    expect(html).toContain('Illustration with sample data');
  });
});

describe('the phone menu (no script)', () => {
  it('is in the header of every public page: a <details> menu with Start free trial first, then How it works, Pricing and Sign in', async () => {
    for (const url of PUBLIC_PAGES) {
      const html = (await get(url)).body;
      const header = /<header class="top[^"]*">[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';
      expect(header, url).toContain('<details class="menu">');
      expect(header, url).toContain(`<summary class="menu-btn" aria-label="${W('menu', html)}">`);
      // The menu's links, in order (decision 0117): the trial first, then the demo
      // while it is on, then How it works, Pricing and Sign in.
      const menu = /<div class="menu-panel">([\s\S]*?)<\/div>/.exec(header)?.[1] ?? '';
      expect(
        [...menu.matchAll(/<a class="([^"]+)" href="([^"]*)">([^<]*)<\/a>/g)].map((m) =>
          m.slice(1),
        ),
        url,
      ).toEqual([
        ['cta menu-cta', SIGNUP_OF(url), W('startTrial', html)],
        ...(header.includes('has-demo') ? [['menu-row', '/try', 'Demo']] : []),
        ['menu-row', '/#how-it-works', W('howItWorks', html)],
        ['menu-row', '/#pricing', W('pricing', html)],
        ['menu-row', `${APP}/login`, W('signIn', html)],
      ]);
      // Nothing else beside the logo on a phone: the old phone-only buttons are gone.
      expect(header, url).not.toContain('cta-m');
      expect(header, url).not.toContain('demo-m');
      expect(header, url).toContain(
        `<a class="cta cta-d" href="${SIGNUP_OF(url)}">${W('startTrial', html)}</a>`,
      );
      const scripts = [...html.matchAll(EXECUTABLE_SCRIPT)].map((m) => m[0]);
      expect(scripts, url).toEqual(SCRIPTS_OF(url));
    }
  });

  it('shows the menu at 820px and under, in place of the wide nav, and lands anchors below the open panel', async () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec((await get('/')).body)?.[1] ?? '';
    const phone = /@media \(max-width:820px\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(phone).toContain('header.top nav.top{display:none}');
    expect(phone).toContain('details.menu{display:block');
    expect(phone).toMatch(/html:has\(details\.menu\[open\]\)\{scroll-padding-top:\d+px\}/);
  });
});

describe('every public page', () => {
  const PAGES = PUBLIC_PAGES;

  it('loads nothing from another address: no third-party fonts, scripts or images', async () => {
    for (const url of PAGES) {
      const html = (await get(url)).body;
      const refs = [
        ...[...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((m) => m[1] ?? ''),
        ...[...html.matchAll(/url\(['"]?([^'")]+)/g)].map((m) => m[1] ?? ''),
      ];
      expect(refs.length).toBeGreaterThan(0);
      // The deliberate exceptions, links that load nothing: the status page,
      // on /support only, and each page's canonical address (decision 0043),
      // which must be exactly the website's own address for that page.
      const canonical = /<link rel="canonical" href="([^"]+)">/.exec(html)?.[1];
      expect(canonical, url).toBe(`https://entrisa.com${url}`);
      // A page about a standard or a law links its source (decisions 0051, 0053).
      const sources = refs.filter((r) => /^https:\/\/(?:www\.ecfr\.gov|www\.sqfi\.com)\//.test(r));
      const toolSources: Record<string, string> = {
        [TOOL_PATHS.policy]: SQFI,
        [TOOL_PATHS.health]: CFR_117_10,
      };
      // The comparison pages link each price's source and the SQF standard's
      // owner (decision 0052).
      const compared = COMPETITORS.find((c) => `/${c.slug}` === url);
      const compareSources = compared
        ? [compared.sourceUrl, ...(compared.byQuote ?? []).map((v) => v.sourceUrl), SQF_SOURCE]
        : [];
      // The feature comparison links every cell's and price's source, and its
      // two languages name each other's address (decision 0066).
      const matrixSources = MATRIX_PAGES.includes(url)
        ? [
            ...MATRIX_VENDORS.map((c) => c.match.source_url),
            ...MATRIX_FEATURES.flatMap((f) => Object.values(f.cells).map((c) => c.source_url)),
            ...MATRIX_PAGES.map((path) => `https://entrisa.com${path}`),
          ]
        : [];
      // The cost guide links every competitor's source, and its two languages
      // name each other's address (hreflang, decision 0063).
      const costSources = COST_GUIDE.includes(url)
        ? [
            ...COMPETITORS.map((c) => c.sourceUrl),
            ...quoteVendors().map((v) => v.sourceUrl),
            SQF_SOURCE,
            ...COST_GUIDE.map((path) => `https://entrisa.com${path}`),
          ]
        : [];
      const outbound = [
        ...(url === '/support' ? [STATUS_URL] : []),
        ...(toolSources[url] ? [toolSources[url]] : []),
        ...compareSources,
        ...costSources,
        ...matrixSources,
        canonical,
        ...sources,
      ];
      for (const ref of refs.filter((r) => !outbound.includes(r)))
        expect(ref, `${url}: ${ref}`).toMatch(
          new RegExp(`^(?:/|#|mailto:|${APP.replace(/\./g, '\\.')}/)`),
        );
    }
  });

  it('gives the mailing address in the footer, and no page names the old town', async () => {
    for (const url of PAGES) {
      const html = (await get(url)).body;
      const footer = /<footer class="bottom">[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
      expect(footer.replace(/\s+/g, ' '), url).toContain(
        `Entrisa is a product of ${POSTAL}. Support: <a href="mailto:hello@entrisa.com">hello@entrisa.com</a>`,
      );
      expect(html, url).not.toContain('Vineyard');
    }
  });

  it('shares the header, the font and the footer: every other page looks like the front page', async () => {
    // A Spanish page's footer is the same English footer, marked lang="en" (decision 0063),
    // down to the panorama under it.
    const footer = (html: string) =>
      /<div class="foot"(?: lang="en")?>[\s\S]*?<\/footer>\n<div class="foot-art"[^>]*><img [^>]*><\/div><\/div>/
        .exec(html)?.[0]
        .replace(
          langOf(html) === 'es' ? '<div class="foot" lang="en">' : /^$/,
          '<div class="foot">',
        );
    // A solution page's Start free trial names the page (decision 0051); the rest is the same.
    const header = (html: string) =>
      /<header class="top">[\s\S]*?<\/header>/
        .exec(html)?.[0]
        .replace(/\/signup\?from=[a-z-]+"/g, '/signup"');
    const home = (await get('/')).body;
    expect(footer(home)).toBeDefined();
    // And a Spanish page's header is the same header, in its words.
    const inLang = (html: string, lang: 'en' | 'es') =>
      (['main', 'pricing', 'signIn', 'startTrial', 'menu', 'howItWorks'] as const).reduce(
        (h, key) =>
          h
            .replaceAll(`>${SITE_TEXT[key].en}<`, `>${SITE_TEXT[key][lang]}<`)
            .replaceAll(
              `aria-label="${SITE_TEXT[key].en}"`,
              `aria-label="${SITE_TEXT[key][lang]}"`,
            ),
        html,
      );
    for (const url of PAGES.slice(1)) {
      const html = (await get(url)).body;
      expect(header(html), url).toBe(inLang(header(home) ?? '', langOf(html)));
      expect(footer(html), url).toBe(footer(home));
      expect(html).toContain(
        '<link rel="preload" href="/brand/fonts/bricolage-grotesque-display-v1.woff2" as="font" type="font/woff2" crossorigin>',
      );
      // The front page's own rules stay off the other pages.
      expect(html).not.toContain('.hero{');
    }
  });
});

/** How a legal document marks itself unfinished: see the test below. */
const DRAFT_MARKING = /Version[^.\n]*\bdraft\b|attorney|lawyer|pending (?:\w+ )?review|not final/i;

describe('the legal documents', () => {
  it.each(LEGAL_DOCUMENTS)(
    '%s has a file for its current version, with no draft marking',
    (doc) => {
      const source = legalSource(doc, LEGAL_VERSIONS[doc]);
      expect(source).toContain(`**Version ${LEGAL_VERSIONS[doc]}.** Effective date:`);
      expect(source).not.toMatch(DRAFT_MARKING);
    },
  );

  // A draft marking is the version line calling itself a draft, or any word of
  // review by an attorney ("Version 2026-12 draft, pending attorney review.").
  // The word "draft" elsewhere is ordinary text: Privacy 2026-12-8 says the
  // AI feature drafts a site's questions (decision 0079).
  it('the draft-marking check finds the marking the first versions carried', () => {
    for (const doc of ['terms', 'privacy'] as const)
      expect(legalSource(doc, '2026-12')).toMatch(DRAFT_MARKING);
    expect('**Version 2027-01 DRAFT.** Effective date: soon.').toMatch(DRAFT_MARKING);
    expect("Drafts a site's questions from a copy of the site's blank form").not.toMatch(
      DRAFT_MARKING,
    );
  });

  it.each(LEGAL_DOCUMENTS)('/%s is published', async (doc) => {
    const res = await get(`/${doc}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/class="draft"/i);
    expect(res.body.replace(/\s+/g, ' ')).not.toMatch(DRAFT_MARKING);
    expect(res.body).toContain('Effective date');
  });

  it('links the refund section of the terms by name', async () => {
    const res = await get('/terms');
    expect(res.body).toContain('<h2 id="refunds">4. Refunds and cancellation</h2>');
  });

  it('says what a visitor gives: an email or phone is required since decision 0044', async () => {
    const html = (await get('/privacy')).body;
    expect(html).toContain(
      'name, company (optional), and an email address or phone number (at least one);',
    );
    expect(html).not.toContain('optionally email and phone number');
  });

  it('says what appointment scheduling holds, and the demo (since Privacy Policy 2026-12-6)', async () => {
    const html = (await get('/privacy')).body;
    expect(html).toContain(`Version ${LEGAL_VERSIONS.privacy}.`);
    expect(html).toContain(
      'appointment scheduling: the name, company and email address of the person who books',
    );
    expect(html).toContain(
      'scheduling deliveries, pickups and visits, and matching an appointment to the visitor when they arrive,',
    );
    expect(html).toContain('is deleted 90 days after its scheduled time');
    expect(html).toContain('reminders, appointment confirmations)');
    expect(html).toContain('Our live demo.');
    expect(html).toContain('Demo check-ins');
  });

  it('serves the records promise, setup help and cancelling (Terms 2026-12-4, decision 0079)', async () => {
    const text = (await get('/terms')).body.replace(/\s+/g, ' ');
    expect(text).toContain(
      'We fix it within 5 business days or refund what you paid in the last 12 months.',
    );
    expect(text).toContain('<strong>Records promise:</strong>');
    expect(text).toContain('On request we set up one location from the forms you send us.');
    expect(text).toContain('delete our copies within 30 days.');
    expect(text).toContain('It takes three taps and you can skip the question.');
    // Section 1 is unchanged from 2026-12-3.
    const section1 = (v: string) => /## 1\.[\s\S]*?## 2\./.exec(legalSource('terms', v))?.[0];
    expect(section1(LEGAL_VERSIONS.terms)).toBe(section1('2026-12-3'));
  });

  it('serves setup help, auditor links, webhooks, device storage and published totals (Privacy 2026-12-8, decision 0079)', async () => {
    const text = (await get('/privacy')).body.replace(/\s+/g, ' ');
    for (const words of [
      '<strong>Auditor links.</strong>',
      '<strong>Webhooks.</strong>',
      'Screening answers are never sent.',
      'Published totals contain no personal data.',
      '<strong>Setup files:</strong>',
      'delete our copies within 30 days.',
      'Screening answers are never kept on any of these devices.',
      'a roll call taken offline, for that staff member alone',
      'when someone else signs in on that phone.',
      'our support staff can see that customer',
      // The private file store, folded in from the retired 2026-12-7 draft.
      'separate private file store at Railway',
      'Runs the application, its database and its file storage',
      'open only through short-lived links',
    ])
      expect(text, words).toContain(words);
  });

  it('/security says what the Privacy Policy and DPA say about uploaded files (decision 0079)', async () => {
    const security = (await get('/security')).body;
    // Each file-storage line says what the Privacy Policy says, and no more (owner, December 14).
    const privacy = (await get('/privacy')).body.replace(/\s+/g, ' ');
    for (const words of [
      'separate private file store at Railway',
      'Database backups do not include those files, and the file store keeps no backup copies of its own, so a file deleted from it is gone.',
      'encrypted at rest by Railway by default',
      'Backups of the database are kept for up to 27 days, so deleted data can remain in a backup for up to that long before it expires.',
      'made after Entrisa has checked that the person asking may see',
    ]) {
      expect(security, words).toContain(words);
      expect(privacy, words).toContain(words);
    }
    // Nothing beyond the Privacy Policy: no bucket details, link lifetimes or snapshot claims.
    const storage = /<h2 id="backups">[\s\S]*?<h2 id="retention">/.exec(security)?.[0] ?? '';
    expect(storage).not.toBe('');
    for (const further of [
      'bucket',
      'about a minute',
      'versioning',
      'snapshot',
      'AES-256',
      'about a month',
      'about a week',
    ])
      expect(storage, further).not.toContain(further);
    // The Railway row reads the same on /security and in the Privacy Policy.
    const railway = 'Runs the application, its database and its file storage';
    expect(security).toContain(railway);
    expect((await get('/privacy')).body).toContain(railway);
  });

  it('serves the DPA with the private file store (DPA 2026-12-4, decision 0079)', async () => {
    const text = (await get('/dpa')).body.replace(/\s+/g, ' ');
    expect(text).toContain(`Version ${LEGAL_VERSIONS.dpa}.`);
    expect(text).toContain(
      'keeping uploaded files in a private file store reached only through short-lived links made after an access check',
    );
    // The rest is word for word the DPA it replaces.
    const rest = (v: string) =>
      legalSource('dpa', v)
        .replace(/\*\*Version[^\n]*\n/, '')
        .replace(/\s+/g, ' ')
        .replace(
          ' keeping uploaded files in a private file store reached only through short-lived links made after an access check,',
          '',
        );
    expect(rest('2026-12-4')).toBe(rest('2026-12-2'));
  });

  it('keeps every earlier version on file, and no unpublished draft', () => {
    const files = (doc: string) =>
      readdirSync(new URL(`../../../../legal/${doc}/`, import.meta.url)).sort();
    expect(files('terms')).toEqual([
      '2026-12-2.md',
      '2026-12-3.md',
      '2026-12-4.md',
      '2026-12-5.md',
      '2026-12-6.md',
      '2026-12-7.md',
      '2026-12-8.md',
      '2026-12.md',
    ]);
    expect(files('privacy')).toEqual([
      '2026-12-10.md',
      '2026-12-11.md',
      '2026-12-12.md',
      '2026-12-13.md',
      '2026-12-14.md',
      '2026-12-15.md',
      '2026-12-2.md',
      '2026-12-20.md',
      '2026-12-3.md',
      '2026-12-4.md',
      '2026-12-5.md',
      '2026-12-6.md',
      '2026-12-8.md',
      '2026-12-9.md',
      '2026-12.md',
    ]);
    expect(files('dpa')).toEqual([
      '2026-12-2.md',
      '2026-12-4.md',
      '2026-12-5.md',
      '2026-12-6.md',
      '2026-12.md',
    ]);
    for (const doc of LEGAL_DOCUMENTS)
      for (const file of files(doc))
        expect(legalSource(doc, file.replace('.md', '')), file).not.toContain('when published');
  });

  it('lists Anthropic for drafts from a paper form: a photo, PDF or text of a blank form (Privacy 2026-12-9)', async () => {
    const html = (await get('/privacy')).body;
    // /privacy serves a later version since 2026-12-15 (decision 0108), whose Anthropic
    // row covers more features; 2026-12-14 itself still has this row.
    expect(legalSource('privacy', '2026-12-14').replace(/ {2,}/g, ' ')).toContain(
      "| Anthropic | Drafts a site's questions from a copy of the site's blank form, when the owner asks | A photo, PDF or text of the customer's blank form |",
    );
    const text = html.replace(/\s+/g, ' ');
    expect(text).toContain(
      'if an owner asks Entrisa to draft their questions from a copy (photo, PDF or text) of their blank form, the copy is used to draft the form&#39;s questions (by Anthropic, section 5).',
    );
    expect(text).toContain(
      '(by Anthropic, section 5). If a form shows a visitor&#39;s details, it is deleted without making a draft. The owner reviews',
    );
    expect(text).toContain('The owner reviews and approves the draft before anything is published');
    expect(text).toContain(
      'and Entrisa does not keep the copy after the draft is made. Anthropic deletes it within 30 days and does not use it to train its models, unless it must keep it longer to enforce its usage policy or as the law requires.',
    );
    expect(legalSource('privacy', '2026-12-14')).not.toMatch(/\bimage\b/);
    // In force now: the paper-form bullet still says "copy", never "image" (the
    // scanned-sheet bullet after it compares rows with the image, on purpose).
    const bullet = /- \*\*Drafts from a paper form:\*\*(?:(?!\n- )[\s\S])*/.exec(
      legalSource('privacy'),
    )?.[0];
    expect(bullet).toContain('copy (photo, PDF or text)');
    expect(bullet).not.toMatch(/\bimage\b/);
    // Nothing else changed from 2026-12-8: put the old words back and the two read the same.
    // The changes are the version line, the paper-form bullet and the Anthropic row (Lowry, Dec 14).
    // A table's dash row is only its column widths, which follow the longest cell.
    const flat = (v: string) =>
      legalSource('privacy', v).replace(/\s+/g, ' ').replace(/-{3,}/g, '---');
    expect(
      flat('2026-12-9')
        .replace(
          'Version 2026-12-9.** Effective date: December 15, 2026.',
          'Version 2026-12-8.** Effective date: December 14, 2026.',
        )
        .replace(
          'from a copy (photo, PDF or text) of their blank form, the copy is used',
          'from an image of their blank form, the image is used',
        )
        .replace(" If a form shows a visitor's details, it is deleted without making a draft.", '')
        .replace('does not keep the copy after', 'does not keep the image after')
        .replace(
          "| Drafts a site's questions from a copy of the site's blank form, when the owner asks |",
          "| Drafts a site's questions from an image of the site's blank form, when the owner asks |",
        )
        .replace(
          "| A photo, PDF or text of the customer's blank form |",
          "| An image of the customer's blank form |",
        ),
    ).toBe(flat('2026-12-8'));
  });

  it('gives the mailing address in each document, and changes nothing else (Privacy 2026-12-12, Terms 2026-12-7, DPA 2026-12-5)', async () => {
    const OLD = 'of Vineyard, Utah';
    const NEW = `of ${ADDRESS}`;
    const versionLine = (doc: string, v: string) =>
      /\*\*Version [^\n]*\n/.exec(legalSource(doc as 'terms', v))?.[0] ?? '';
    // Each new version, with the old words put back, reads the same as the one it was copied from.
    for (const [doc, from, to, lines] of [
      [
        'privacy',
        '2026-12-11',
        '2026-12-12',
        [
          [
            `- **Anyone** may contact hello@entrisa.com or write to ${POSTAL}.`,
            '- **Anyone** may contact hello@entrisa.com.',
          ],
        ],
      ],
      [
        'terms',
        '2026-12-6',
        '2026-12-7',
        [
          [
            `- **Contact:** hello@entrisa.com · ${POSTAL}.`,
            '- **Contact:** hello@entrisa.com · Clinker Software LLC, Vineyard, Utah.',
          ],
        ],
      ],
      ['dpa', '2026-12-4', '2026-12-5', []],
    ] as const) {
      // /terms and /privacy serve later versions since decision 0098 (Terms
      // 2026-12-8, Privacy 2026-12-13), built on these; they keep the address.
      const source = legalSource(doc, to);
      expect(source, doc).toContain(NEW);
      expect(source, doc).not.toContain('Vineyard');
      let back = source.replace(versionLine(doc, to), versionLine(doc, from)).replace(NEW, OLD);
      for (const [now, before] of lines) {
        expect(source, doc).toContain(now);
        back = back.replace(now, before);
      }
      expect(back, `${doc} ${to} against ${from}`).toBe(legalSource(doc, from));
      // And the page serves it.
      const text = (await get(`/${doc}`)).body.replace(/\s+/g, ' ');
      expect(text, doc).toContain(`Version ${LEGAL_VERSIONS[doc]}.`);
      expect(text, doc).toContain(ADDRESS);
      expect(legalSource(doc), doc).not.toContain('Vineyard');
    }
  });

  it("says what a kiosk tablet and a visitor's own phone keep with no signal, and for how long (Privacy 2026-12-10)", async () => {
    const tablet =
      "A site's tablet keeps such a sign-in (including the visitor's name, contact details and whether they passed or were stopped, but never their screening answers) until it is sent, or for up to 7 days.";
    const deleted =
      "If it isn't sent within 7 days, the tablet deletes it the next time its sign-in page is open.";
    const file =
      "A file uploaded on a site's tablet is held in Entrisa's file storage for up to 7 days until the sign-in it belongs to is sent, then attached to the visit or deleted.";
    const phone =
      'If a visitor signs in or out on their own phone without signal, the phone keeps that sign-in or sign-out (never their screening answers) until it is sent, or for up to 7 days.';
    const phoneDeleted =
      "If it isn't sent within 7 days, the phone deletes it the next time the sign-in page is open.";
    const pass =
      "The phone also keeps the visitor's pass until the visit ends, or for up to 7 days, then deletes it the next time the sign-in page is open.";
    const added = [tablet, deleted, file, phone, phoneDeleted, pass];
    // /privacy serves a later version since 2026-12-11; 2026-12-10 itself still reads so.
    const source = legalSource('privacy', '2026-12-10').replace(/\s+/g, ' ');
    expect(source).toContain('Version 2026-12-10.** Effective date: December 17, 2026.');
    expect(source).toContain(
      `is kept on that device until it is sent to Entrisa. ${added.join(' ')} A visitor's own phone can remember`,
    );
    const text = (await get('/privacy')).body.replace(/\s+/g, ' ');
    const served = (s: string) => s.replaceAll("'", '&#39;');
    expect(text).toContain(
      `is kept on that device until it is sent to Entrisa. ${added.map(served).join(' ')}`,
    );
    // Nothing else changed from 2026-12-9: take the six sentences out and the two read the same.
    // The changes are the version line (effective December 17, when S merged) and the kiosk and phone sentences (Lowry, Dec 15).
    const flat = (v: string) => legalSource('privacy', v).replace(/\s+/g, ' ');
    expect(
      flat('2026-12-10')
        .replace(
          'Version 2026-12-10.** Effective date: December 17, 2026.',
          'Version 2026-12-9.** Effective date: December 15, 2026.',
        )
        .replace(` ${added.join(' ')}`, ''),
    ).toBe(flat('2026-12-9'));
  });

  it("says a visitor's own phone keeps their certificate of insurance to send to another site (Privacy 2026-12-11)", async () => {
    const pass =
      "The phone also keeps the visitor's pass until the visit ends, or for up to 7 days, then deletes it the next time the sign-in page is open.";
    const certificate =
      'If a visitor gives a certificate of insurance on their own phone, the phone keeps that file and its expiry date (never on a site\'s tablet) so the visitor can choose to send it to another site that uses Entrisa. That site receives its own copy, and Entrisa does not link a visitor\'s visits to different sites. The phone deletes the file the next time the sign-in page is open after it has expired, and the visitor can delete it at any time with "Forget my files".';
    const reference =
      "A visitor's own phone also keeps a reference to the copy a site already holds, so that site can offer it again at the next visit.";
    const remembered =
      "A visitor's own phone can remember their certificate of insurance, so it can be offered again at their next visit.";
    // /privacy serves a later version since 2026-12-12; 2026-12-11 itself still reads so.
    expect(legalSource('privacy', '2026-12-11')).toContain(
      '**Version 2026-12-11.** Effective date: December 17, 2026.',
    );
    const html = (await get('/privacy')).body;
    const text = html.replace(/\s+/g, ' ');
    const served = (s: string) => s.replaceAll("'", '&#39;').replaceAll('"', '&quot;');
    expect(text).toContain(
      `${served(pass)} ${served(certificate)} ${served(reference)} A staff member&#39;s phone keeps`,
    );
    expect(text).not.toContain(served(remembered));
    // Nothing else changed from 2026-12-10: take the new sentence out, put the old
    // "can remember" sentence back, and the two read the same. The changes are the
    // version line (effective the day it merges with U, December 17 for now), the
    // certificate sentence (Lowry, Dec 15) and the reworded reference sentence (Lowry, Dec 17).
    const flat = (v: string) => legalSource('privacy', v).replace(/\s+/g, ' ');
    expect(flat('2026-12-10')).toContain(remembered);
    expect(
      flat('2026-12-11')
        .replace(
          'Version 2026-12-11.** Effective date: December 17, 2026.',
          'Version 2026-12-10.** Effective date: December 17, 2026.',
        )
        .replace(` ${certificate}`, '')
        .replace(reference, remembered),
    ).toBe(flat('2026-12-10'));
  });

  it('names every subprocessor in the privacy policy', async () => {
    const res = await get('/privacy');
    for (const name of ['Railway', 'Resend', 'Stripe', 'Cloudflare'])
      expect(res.body).toContain(name);
    expect(res.body).not.toContain('Postmark');
  });
});

describe('addresses', () => {
  it('sends app pages opened at another address to the app’s own', async () => {
    for (const path of ['/signup', '/login', '/app/visits', '/auth/abc', '/e/token123']) {
      const res = await get(path, 'entrisa.test');
      expect(res.statusCode).toBe(308);
      expect(res.headers.location).toBe(`${APP}${path}`);
    }
  });

  it('leaves the app’s own address and the public pages alone', async () => {
    expect((await get('/signup', 'app.entrisa.test')).statusCode).not.toBe(308);
    expect((await get('/', 'app.entrisa.test')).statusCode).toBe(200);
    expect((await get('/terms', 'www.entrisa.test')).statusCode).toBe(200);
  });

  it('answers a monitor at /health with the database checked', async () => {
    const res = await get('/health');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', database: 'ok' });
  });
});

describe('for search engines', () => {
  it('answers /robots.txt as plain text that allows everything and names the sitemap', async () => {
    const res = await get('/robots.txt');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.body).toBe('User-agent: *\nAllow: /\nSitemap: https://entrisa.com/sitemap.xml\n');
  });

  it('lists the front page, every legal document, then help and the guides in /sitemap.xml, and every one is a page', async () => {
    const res = await get('/sitemap.xml');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/xml');
    const locs = [...res.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1] ?? '');
    expect(locs).toEqual([
      'https://entrisa.com/',
      ...LEGAL_DOCUMENTS.map((doc) => `https://entrisa.com/${doc}`),
      'https://entrisa.com/support',
      'https://entrisa.com/plain-terms',
      'https://entrisa.com/quickstart',
      'https://entrisa.com/security',
      'https://entrisa.com/agents',
      'https://entrisa.com/record',
      'https://entrisa.com/about',
      ...SOLUTIONS.filter((s) => !s.flag).map((s) => `https://entrisa.com${s.path}`),
      ...Object.values(TOOL_PATHS).map((path) => `https://entrisa.com${path}`),
      ...COMPETITORS.map((c) => `https://entrisa.com/${c.slug}`),
      ...COST_GUIDE.map((path) => `https://entrisa.com${path}`),
      ...MATRIX_PAGES.map((path) => `https://entrisa.com${path}`),
    ]);
    for (const loc of locs) expect((await get(new URL(loc).pathname)).statusCode, loc).toBe(200);
  });
});

describe('help and the guides (decision 0039)', () => {
  const FOOT_LINKS = [
    '<a href="/quickstart">Quickstart</a>',
    '<a href="/security">Security &amp; privacy</a>',
    '<a href="/support">Support</a>',
  ];
  const h1s = (html: string) => [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1]);

  it('serves /support in English then Spanish, with the email and no reply-time promise', async () => {
    const res = await get('/support');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(h1s(res.body)).toEqual(['Support · Soporte']);
    expect(res.body).toContain('mailto:hello@entrisa.com');
    expect(res.body).toMatch(/<section lang="es"/);
    expect(res.body.indexOf('How to get help')).toBeLessThan(
      res.body.indexOf('Cómo obtener ayuda'),
    );
    expect(res.body).toContain('href="/terms#refunds"');
    // No promise of how fast we reply, in either language (Lowry, 2026-12-10).
    expect(res.body).not.toMatch(/business day|día hábil|we reply|respondemos/i);
  });

  it('gives the mailing address on /support in English and Spanish, and in the front page footer, not under Questions?', async () => {
    const support = (await get('/support')).body;
    const section = (lang: 'en' | 'es') =>
      new RegExp(
        `<section${lang === 'es' ? ' lang="es"' : ''} aria-labelledby="help-${lang}">[\\s\\S]*?</section>`,
      ).exec(support)?.[0] ?? '';
    expect(section('en')).toContain(
      '<p>Email <a href="mailto:hello@entrisa.com">hello@entrisa.com</a>.</p>\n' +
        `<p>Mailing address: ${POSTAL}.</p>`,
    );
    expect(section('es')).toContain(
      '<p>Escríbanos a <a href="mailto:hello@entrisa.com">hello@entrisa.com</a>.</p>\n' +
        `<p>Dirección postal: ${POSTAL}.</p>`,
    );
    const home = (await get('/')).body;
    const contact = /<section aria-labelledby="contact">[\s\S]*?<\/section>/.exec(home)?.[0] ?? '';
    expect(contact).toContain(
      '<p>Email <a href="mailto:hello@entrisa.com">hello@entrisa.com</a>, or visit <a href="/support">Support</a>.</p>',
    );
    // The address is said once on the front page, in the reviewed footer.
    expect(contact).not.toContain(ADDRESS);
    const footer = /<footer class="bottom">[\s\S]*?<\/footer>/.exec(home)?.[0] ?? '';
    expect(footer).toContain('Clinker Software LLC');
    expect(footer).toContain(ADDRESS);
  });

  it('links the two guides from /support, and serves each as a page with its PDF', async () => {
    const support = (await get('/support')).body;
    for (const [path, title, pdf] of [
      ['/quickstart', 'Quickstart: from sign-up to your first visitor', 'entrisa-quickstart.pdf'],
      ['/security', 'Security &amp; privacy at a glance', 'entrisa-security.pdf'],
    ] as const) {
      expect(support, path).toContain(`href="${path}"`);
      const res = await get(path);
      expect(res.statusCode, path).toBe(200);
      expect(h1s(res.body), path).toEqual([title]);
      expect(res.body, path).toContain(`href="/guides/${pdf}" download`);
    }
  });

  it('points every /guides/ file a page names at a file the site serves', async () => {
    const publicDir = new URL('../../../web/public/', import.meta.url);
    for (const url of PUBLIC_PAGES) {
      const html = (await get(url)).body;
      for (const [, file] of html.matchAll(/(?:src|href)="\/guides\/([^"]+)"/g))
        expect(
          existsSync(new URL(`guides/${file ?? ''}`, publicDir)),
          `${url}: ${file ?? ''}`,
        ).toBe(true);
    }
    // The Quickstart's five screenshots each have alt text.
    const quickstart = (await get('/quickstart')).body;
    const images = [...quickstart.matchAll(/<img src="\/guides\/[^"]+"[^>]*>/g)].map((m) => m[0]);
    expect(images).toHaveLength(5);
    for (const img of images) expect(img).toMatch(/ alt="[^"]{20,}"/);
  });

  it('names the email sub-processor that sends Entrisa’s email on the security page', async () => {
    const html = (await get('/security')).body;
    for (const name of ['Railway', 'Resend', 'Stripe', 'Cloudflare']) expect(html).toContain(name);
  });

  it('lists on /security exactly the sub-processors the current Privacy Policy lists, in a scrolling region (decision 0111)', async () => {
    const section = (html: string, id: string) =>
      new RegExp(`<h2 id="${id}">[\\s\\S]*?<\\/table>\\s*<\\/div>`).exec(html)?.[0] ?? '';
    const names = (table: string) =>
      [...table.matchAll(/<tr>\s*<t[hd][^>]*>([^<]+)<\/t[hd]>/g)]
        .map((m) => (m[1] ?? '').trim())
        .filter((name) => !['Service', 'Sub-processor'].includes(name));
    const policy = names(
      section((await get('/privacy')).body, '5-who-else-handles-information-subprocessors'),
    );
    const security = section((await get('/security')).body, 'subprocessors');
    expect(policy.length).toBeGreaterThanOrEqual(5);
    expect(names(security)).toEqual(policy);
    // It scrolls inside itself on a phone, as the legal tables do.
    expect(security).toContain(
      '<div class="table-scroll" role="region" aria-labelledby="subprocessors" tabindex="0">',
    );
  });

  it('puts Support and the guides in the footer band of every public page, outside the reviewed footer', async () => {
    for (const url of PUBLIC_PAGES) {
      const html = (await get(url)).body;
      const product = /<nav aria-label="Product">[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
      for (const link of FOOT_LINKS) expect(product, url).toContain(link);
      const footer = /<footer class="bottom">[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
      expect(footer, url).not.toContain('/support');
    }
  });

  it('keeps the reviewed footer on /support byte for byte the same as on the front page', async () => {
    const footer = (html: string) => /<footer class="bottom">[\s\S]*?<\/footer>/.exec(html)?.[0];
    expect(footer((await get('/support')).body)).toBe(footer((await get('/')).body));
  });

  it('links Support from the front page’s Questions section', async () => {
    const html = (await get('/')).body;
    const contact = /<h2 id="contact">Questions\?<\/h2>[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    expect(contact).toContain('<a href="/support">Support</a>');
  });

  it('says the status page is coming soon until there is one, then links it', async () => {
    expect(STATUS_URL).toBe('https://stats.uptimerobot.com/sEsW3ybXRK');
    const live = (await get('/support')).body;
    for (const label of ['System status', 'Estado del sistema'])
      expect(live).toContain(
        `<a href="https://stats.uptimerobot.com/sEsW3ybXRK" rel="noopener">${label}</a>`,
      );
    expect(live).not.toContain('coming soon');
    expect(live).not.toContain('Pronto habrá una página pública de estado.');
    const without = supportPage(APP, null);
    expect(without).not.toContain('System status</a>');
    expect(without).toContain('A public status page is coming soon.');
    expect(without).toContain('Pronto habrá una página pública de estado.');
    const withLink = supportPage(APP, 'https://status.example');
    expect(withLink).toContain('<a href="https://status.example" rel="noopener">System status</a>');
    expect(withLink).not.toContain('coming soon');
  });

  it('serves the same help page on the website and on the app’s address', async () => {
    const site = await get('/support', 'entrisa.test');
    const appHost = await get('/support', 'app.entrisa.test');
    expect(site.statusCode).toBe(200);
    expect(appHost.statusCode).toBe(200);
    expect(appHost.body).toBe(site.body);
  });
});

describe('search results and share cards (decision 0043)', () => {
  const head = (html: string) => /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? '';
  const meta = (html: string, key: string) =>
    new RegExp(`<meta (?:property|name)="${key.replace(/[.:]/g, '\\$&')}" content="([^"]*)">`).exec(
      head(html),
    )?.[1];
  const decode = (s: string) =>
    s
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"');

  it('gives every public page one canonical address on the website, a title and a description of its own', async () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const url of PUBLIC_PAGES) {
      const html = (await get(url, 'app.entrisa.test')).body;
      const canonicals = [...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)];
      expect(
        canonicals.map((m) => m[1]),
        url,
      ).toEqual([`https://entrisa.com${url}`]);
      const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
      const description = decode(meta(html, 'description') ?? '');
      expect(title.length, `${url} title: ${title}`).toBeLessThanOrEqual(60);
      expect(description.length, `${url} description`).toBeGreaterThanOrEqual(70);
      expect(description.length, `${url} description`).toBeLessThanOrEqual(160);
      titles.add(title);
      descriptions.add(description);
    }
    expect(titles.size).toBe(PUBLIC_PAGES.length);
    expect(descriptions.size).toBe(PUBLIC_PAGES.length);
  });

  it('gives every public page Open Graph and Twitter card tags', async () => {
    for (const url of PUBLIC_PAGES) {
      const html = (await get(url)).body;
      const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
      expect(decode(meta(html, 'og:title') ?? ''), url).toBe(title);
      expect(meta(html, 'og:description'), url).toBe(meta(html, 'description'));
      expect(meta(html, 'og:url'), url).toBe(`https://entrisa.com${url}`);
      expect(meta(html, 'og:type'), url).toBe('website');
      expect(meta(html, 'og:site_name'), url).toBe('Entrisa');
      expect(meta(html, 'og:image'), url).toBe('https://entrisa.com/brand/og-entrisa-v4.png');
      expect(meta(html, 'og:locale'), url).toBe(langOf(html) === 'es' ? 'es_US' : 'en_US');
      expect(meta(html, 'twitter:card'), url).toBe('summary_large_image');
      expect(meta(html, 'twitter:image'), url).toBe(meta(html, 'og:image'));
      expect(meta(html, 'og:image:width'), url).toBe('1200');
      expect(meta(html, 'og:image:height'), url).toBe('630');
    }
  });

  it('has the share image, 1200×630, where the cards say', () => {
    const png = readFileSync(
      new URL('../../../web/public/brand/og-entrisa-v4.png', import.meta.url),
    );
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it('describes the company, the product, its prices and the FAQ to search engines, from the page itself', async () => {
    const html = (await get('/')).body;
    const blocks = jsonLdBlocks(html);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).not.toContain('<');
    const data = JSON.parse(blocks[0] ?? '') as {
      '@context': string;
      '@graph': Record<string, unknown>[];
    };
    expect(data['@context']).toBe('https://schema.org');
    const byType: Record<string, unknown> = Object.fromEntries(
      data['@graph'].map((node): [string, unknown] => [String(node['@type']), node]),
    );
    expect(byType.Organization).toMatchObject({
      name: 'Clinker Software LLC',
      brand: { name: 'Entrisa' },
      url: 'https://entrisa.com',
      email: 'hello@entrisa.com',
    });
    expect(byType.SoftwareApplication).toMatchObject({
      name: 'Entrisa',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      inLanguage: ['en', 'es'],
    });
    const offers = (
      byType.SoftwareApplication as { offers: { price: string; priceCurrency: string }[] }
    ).offers;
    expect(offers.map((o) => [o.price, o.priceCurrency])).toEqual([
      [String(PRICES.monthly), 'USD'],
      [String(PRICES.yearly), 'USD'],
    ]);
    // The FAQ data asks exactly the questions the page shows, in order.
    const shown = [
      ...html.matchAll(
        /<details class="faq"><summary>([^<]*)<\/summary><p>([\s\S]*?)<\/p><\/details>/g,
      ),
    ];
    const faq = (
      byType.FAQPage as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] }
    ).mainEntity;
    expect(faq.map((q) => q.name)).toEqual(shown.map((m) => m[1]));
    expect(faq.map((q) => q.acceptedAnswer.text)).toEqual(
      shown.map((m) => (m[2] ?? '').replace(/<[^>]+>/g, '')),
    );
    // Nothing the site cannot back up.
    expect(blocks[0]).not.toMatch(/aggregateRating|"review/i);
    expect(blocks[0]).not.toMatch(/sqf|nsf|compliant/i);
  });

  it('gives every public page one block of structured data, and every block is valid JSON', async () => {
    for (const url of PUBLIC_PAGES) {
      const blocks = jsonLdBlocks((await get(url)).body);
      expect(blocks.length, url).toBe(1);
      for (const block of blocks) expect(() => JSON.parse(block) as unknown, url).not.toThrow();
    }
  });

  it('moves www to the website permanently, path and query kept', async () => {
    for (const url of ['/', '/terms', '/support?x=1', '/app/billing']) {
      const res = await get(url, 'www.entrisa.com');
      expect(res.statusCode, url).toBe(301);
      expect(res.headers.location, url).toBe(`https://entrisa.com${url}`);
    }
    expect((await get('/', 'entrisa.com')).statusCode).toBe(200);
  });

  it('lists every page with its last-modified date in the sitemap', async () => {
    const body = (await get('/sitemap.xml')).body;
    const urls = [...body.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod><\/url>/g)];
    expect(urls.map((m) => m[1])).toEqual(PUBLIC_PAGES.map((p) => `https://entrisa.com${p}`));
    for (const m of urls) expect(m[2]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('sends /pricing and /pricing/ to the front page’s pricing, permanently, with no body and the query kept (decision 0107)', async () => {
    for (const host of ['entrisa.com', 'app.entrisa.test']) {
      for (const [url, location] of [
        ['/pricing', '/#pricing'],
        ['/pricing/', '/#pricing'],
        ['/pricing?utm_source=g2', '/?utm_source=g2#pricing'],
        ['/pricing/?a=1&b=2', '/?a=1&b=2#pricing'],
      ] as const) {
        const res = await get(url, host);
        expect(res.statusCode, `${host}${url}`).toBe(301);
        expect(res.headers.location, `${host}${url}`).toBe(location);
        expect(res.body, `${host}${url}`).toBe('');
      }
    }
    // Not a page: in no list.
    expect(SITEMAP_PATHS).not.toContain('/pricing');
    expect((await get('/sitemap.xml')).body).not.toContain('/pricing<');
    expect((await get('/llms.txt')).body).not.toMatch(/entrisa\.com\/pricing\b/);
    // The section it points at is there.
    expect((await get('/')).body).toMatch(/id="pricing"/);
  });

  it('names SwipedOn in /llms.txt as part of Sign In App, and lists the About and buyer-question pages (decision 0107)', async () => {
    const body = (await get('/llms.txt')).body;
    expect(body).toContain(
      '- [SwipedOn alternative](https://entrisa.com/swipedon-alternative): SwipedOn (now part of Sign In App): dated, sourced prices for one site\n',
    );
    expect(body).not.toContain('Entrisa beside Sign In App');
    for (const path of ['/about', '/contractor-coi-tracking', '/emergency-roll-call'])
      expect(body, path).toMatch(new RegExp(`\\(https://entrisa\\.com${path}\\): \\S`));
  });

  it('serves /llms.txt as plain text: what it is, the real prices, and the public pages', async () => {
    const res = await get('/llms.txt');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(res.body).toMatch(/^# Entrisa\n/);
    expect(res.body).toContain(`$${String(PRICES.monthly)} per location per month`);
    expect(res.body).toContain(`$${String(PRICES.yearly)} per location per year`);
    expect(res.body).toContain(`${String(TRIAL_DAYS)}-day free trial`);
    for (const path of PUBLIC_PAGES) expect(res.body).toContain(`(https://entrisa.com${path})`);
    expect(res.body).not.toMatch(/sqf|nsf|compliant|attorney/i);
  });
});

describe('the industry cards (decision 0046)', () => {
  const cards = async () => {
    const html = (await get('/')).body;
    const section =
      /<div class="bento inds" data-industries>[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
    return [
      ...section.matchAll(
        /<article class="tile ind([^"]*)" data-ind="(\w+)">([\s\S]*?)<\/article>/g,
      ),
    ].map((m) => ({ open: (m[1] ?? '').includes('is-active'), key: m[2] ?? '', body: m[3] ?? '' }));
  };

  it('are three, in order, with food open and the others closed, as the page reads without JavaScript', async () => {
    const all = await cards();
    expect(all.map((c) => [c.key, c.open])).toEqual([
      ['food', true],
      ['logistics', false],
      ['manufacturing', false],
    ]);
    for (const c of all) {
      expect(c.body, c.key).toContain(`<h3 class="ind-h" id="ind-${c.key}-h">`);
      expect(c.body, c.key).toContain(`<p class="ind-desc">`);
      expect(c.body, c.key).toMatch(
        new RegExp(`<div class="ind-panel" id="ind-${c.key}-panel"${c.open ? '>' : ' hidden>'}`),
      );
      // The sample is one labelled picture of the product, never a form: no controls.
      expect(c.body, c.key).toMatch(
        /<div class="stop" role="img" aria-label="Illustration, with sample data: [^"]+">/,
      );
      expect(c.body, c.key).not.toMatch(/<(button|input|select|textarea|a)\b|on\w+=/);
    }
  });

  it('show each new line in English, and every line has its Spanish waiting', async () => {
    const html = (await get('/')).body;
    for (const [key, text] of Object.entries(INDUSTRY_TEXT)) {
      expect(text.en.trim(), key).not.toBe('');
      expect(text.es.trim(), key).not.toBe('');
      expect(text.es, key).not.toBe(text.en);
      expect(html, key).toContain(text.en);
    }
  });

  it('use the words the product uses: the driver questions, the On site list, the expired-certificate message', async () => {
    const { readFileSync } = await import('node:fs');
    const root = new URL('../../../../', import.meta.url);
    const pack = JSON.parse(
      readFileSync(new URL('packs/warehouse_manufacturing.json', root), 'utf8'),
    ) as {
      visitorTypes: {
        key: string;
        name: { en: string; es: string };
        questions: {
          label: { en: string; es: string };
          options?: { label: { en: string; es: string } }[];
        }[];
      }[];
    };
    const driver = pack.visitorTypes.find((t) => t.key === 'driver');
    const [purpose, load] = driver?.questions ?? [];
    expect(INDUSTRY_TEXT.driver).toEqual(driver?.name);
    expect(INDUSTRY_TEXT.driverPurpose).toEqual(purpose?.label);
    expect([INDUSTRY_TEXT.pickingUp, INDUSTRY_TEXT.delivering, INDUSTRY_TEXT.both]).toEqual(
      purpose?.options?.map((o) => o.label),
    );
    expect(INDUSTRY_TEXT.loadNumber).toEqual(load?.label);
    const web = (name: string) => readFileSync(new URL(`apps/web/src/i18n/${name}`, root), 'utf8');
    const said = (file: string, text: string) => {
      expect(web(file).replace(/\s+/g, ' ')).toContain(text);
    };
    said('en.ts', INDUSTRY_TEXT.expiredBlock.en);
    said('es.ts', INDUSTRY_TEXT.expiredBlock.es);
    said('en.ts', `'${INDUSTRY_TEXT.expirationDate.en}'`);
    said('es.ts', `'${INDUSTRY_TEXT.expirationDate.es}'`);
    said('en.ts', `'${INDUSTRY_TEXT.certificate.en}'`);
    said('es.ts', `'${INDUSTRY_TEXT.certificate.es}'`);
    said('staff-en.ts', `'${INDUSTRY_TEXT.onSiteNow.en}'`);
    said('staff-es.ts', `'${INDUSTRY_TEXT.onSiteNow.es}'`);
  });
});
