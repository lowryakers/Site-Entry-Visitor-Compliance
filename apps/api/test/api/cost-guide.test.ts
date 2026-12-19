// The cost guide (decision 0063), in English and Spanish. Every check runs
// over both languages and over every row of COMPETITORS, so a competitor or a
// price added to the data file is checked here without anyone extending this.
import { readFileSync } from 'node:fs';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { dollars, publishedOn } from '../../src/site/compare.ts';
import { type Competitor, COMPETITORS, type Pair } from '../../src/site/competitors.ts';
import {
  cheapestPaid,
  COST_GUIDE_FROM,
  COST_GUIDE_PATHS,
  COST_TEXT,
  costGuidePage,
  costGuideYear,
  quoteVendors,
} from '../../src/site/cost-guide.ts';
import { PUBLIC_PAGES } from '../../src/site/registry.ts';
import { runtimeDatabase } from '../support/db.ts';

const APP = 'https://app.entrisa.test';
const SITE = 'https://entrisa.com';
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

const LANGS = ['en', 'es'] as const;
type Lang = (typeof LANGS)[number];
const get = async (path: string) => {
  const res = await app.inject({ method: 'GET', url: path, headers: { host: 'entrisa.test' } });
  expect(res.statusCode, path).toBe(200);
  return res.body;
};
const main = (html: string) => /<main[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';
const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
const text = (html: string) =>
  decode(html.replace(/<wbr>/g, '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
/** A number as a reader sees one: "$4,344", "100", "2026". */
const NUMBER = /\d[\d,]*(?:\.\d+)?(?![A-Za-z\d])/g;
const numbersIn = (s: string) =>
  [...s.matchAll(NUMBER)].map((m) => m[0].replace(/,/g, '').replace(/\.0+$/, ''));
/** The table's competitor rows: name, published price, year, source. */
const priceRows = (html: string) =>
  [...html.matchAll(/<tr data-price>([\s\S]*?)<\/tr>/g)].map((m) => {
    const row = m[1] ?? '';
    const cells = [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => c[1] ?? '');
    return {
      row,
      name: text(cells[0] ?? ''),
      published: cells[1] ?? '',
      year: text(cells[2] ?? ''),
      source: cells[3] ?? '',
    };
  });
const t = (key: keyof typeof COST_TEXT, lang: Lang) => COST_TEXT[key][lang];
const pages = LANGS.map((lang) => [lang, COST_GUIDE_PATHS[lang]] as const);

describe('the cost guide’s words', () => {
  it('keeps every string whole in English and Spanish, with the same placeholders', () => {
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const entries = Object.entries(COST_TEXT) as [string, Pair][];
    expect(entries.length).toBeGreaterThan(30);
    for (const [key, pair] of entries) {
      expect(Object.keys(pair).sort(), key).toEqual(['en', 'es']);
      expect(pair.en.trim(), key).not.toBe('');
      expect(pair.es.trim(), key).not.toBe('');
      expect(placeholders(pair.es), key).toEqual(placeholders(pair.en));
    }
  });

  it('marks every Spanish string as waiting for a native read', () => {
    const lines = readFileSync(
      new URL('../../src/site/cost-guide.ts', import.meta.url),
      'utf8',
    ).split('\n');
    let found = 0;
    lines.forEach((line, i) => {
      if (!/\bes: [`'"]/.test(line)) return;
      found++;
      expect(lines[i - 1], `cost-guide.ts:${String(i + 1)}`).toContain(
        '// es: needs a native read',
      );
    });
    expect(found).toBe(Object.keys(COST_TEXT).length);
  });

  it('types no price or trial length: they come from the data file, PRICES and TRIAL_DAYS', () => {
    for (const [key, pair] of Object.entries(COST_TEXT) as [string, Pair][]) {
      expect(numbersIn(pair.en), key).toEqual([]);
      expect(numbersIn(pair.es), key).toEqual([]);
    }
    const source = readFileSync(new URL('../../src/site/cost-guide.ts', import.meta.url), 'utf8');
    for (const typed of [
      `$${String(PRICES.monthly)}`,
      `$${String(PRICES.yearly)}`,
      `${String(TRIAL_DAYS)}-day`,
      ...COMPETITORS.flatMap((c) =>
        c.plans.flatMap((p) => (p.perYearForOneSite ? [dollars(p.perYearForOneSite)] : [])),
      ),
    ])
      expect(source, typed).not.toContain(typed);
    // No vendor URL is typed here either: they come from competitors.ts.
    expect(source).not.toMatch(/https:\/\/(?!schema\.org)/);
  });
});

describe('the cost guide, in both languages', () => {
  it('is in the registry: the English page in the footer, both in the sitemap and /llms.txt', async () => {
    expect(PUBLIC_PAGES.find((p) => p.path === COST_GUIDE_PATHS.en)).toMatchObject({
      group: 'compare',
      footer: true,
    });
    expect(PUBLIC_PAGES.find((p) => p.path === COST_GUIDE_PATHS.es)).toMatchObject({
      footer: false,
    });
    const sitemap = await get('/sitemap.xml');
    const llms = await get('/llms.txt');
    for (const [, path] of pages) {
      expect(sitemap).toContain(`<loc>${SITE}${path}</loc>`);
      expect(llms).toContain(`(${SITE}${path})`);
    }
    expect(await get('/')).toContain(`<li><a href="${COST_GUIDE_PATHS.en}">`);
  });

  it('is rate-limited, like the comparison pages', () => {
    const table = (
      app as unknown as { routeTable: { method: string; url: string; rateLimited: boolean }[] }
    ).routeTable;
    for (const [, path] of pages)
      expect(table.find((r) => r.method === 'GET' && r.url === path)?.rateLimited, path).toBe(true);
  });

  it.each(pages)(
    '%s: its language, title, description, one H1, canonical and reciprocal hreflang',
    async (lang, path) => {
      const html = await get(path);
      expect(html).toContain(`<html lang="${lang}">`);
      const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
      expect(title).toBe(t('title', lang).replace('{year}', costGuideYear()));
      expect(title.length).toBeLessThanOrEqual(60);
      expect(title.endsWith(' | Entrisa')).toBe(true);
      const description = decode(
        /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '',
      );
      expect(description).toBe(t('description', lang));
      expect(description.length).toBeGreaterThanOrEqual(70);
      expect(description.length).toBeLessThanOrEqual(160);
      const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => decode(m[1] ?? ''));
      expect(h1s).toEqual([t('h1', lang)]);
      expect([...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map((m) => m[1])).toEqual(
        [`${SITE}${path}`],
      );
      const alternates = [
        ...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g),
      ].map((m) => [m[1], m[2]]);
      expect(alternates).toEqual([
        ['en', `${SITE}${COST_GUIDE_PATHS.en}`],
        ['es', `${SITE}${COST_GUIDE_PATHS.es}`],
        ['x-default', `${SITE}${COST_GUIDE_PATHS.en}`],
      ]);
      expect(html).toContain(
        `<meta property="og:locale" content="${lang === 'en' ? 'en_US' : 'es_US'}">`,
      );
      // Headings in order: none skips a level.
      const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
      levels.slice(1).forEach((level, i) => {
        expect(level - (levels[i] ?? 1), path).toBeLessThanOrEqual(1);
      });
      // And links to the other language.
      const other = lang === 'en' ? 'es' : 'en';
      expect(main(html)).toContain(
        `<a href="${COST_GUIDE_PATHS[other]}" hreflang="${other}" lang="${other}">`,
      );
    },
  );

  it.each(pages)(
    '%s: every price comes from the data file, with its date and a link to its source',
    async (lang, path) => {
      const html = main(await get(path));
      const rows = priceRows(html);
      const vendors = quoteVendors();
      // One row per competitor and per vendor priced by quote: none left out, none added.
      expect(rows).toHaveLength(COMPETITORS.length + vendors.length);
      const sources = [
        ...COMPETITORS.map((c) => ({ url: c.sourceUrl, checkedOn: c.checkedOn })),
        ...vendors.map((v) => ({ url: v.sourceUrl, checkedOn: v.checkedOn })),
      ];
      rows.forEach((r, i) => {
        const s = sources[i];
        expect(s, r.name).toBeDefined();
        if (!s) return;
        // Its source: an https link to the page in the data file, rel="nofollow",
        // and the day it was read, "as published on".
        expect(new URL(s.url).protocol).toBe('https:');
        expect(r.source).toContain(`<a href="${s.url}" rel="nofollow">`);
        expect(text(r.source)).toContain(
          t('asPublished', lang).replace('{date}', publishedOn(s.checkedOn, lang)),
        );
        expect(s.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(new Date(`${s.checkedOn}T00:00:00Z`).getTime()).toBeLessThanOrEqual(Date.now());
      });
      COMPETITORS.forEach((c, i) => {
        const r = rows[i];
        if (!r) return;
        const plan = cheapestPaid(c);
        if (plan) {
          // The vendor's own price text, word for word, and its yearly figure.
          expect(text(r.published)).toBe(plan.price.en);
          expect(numbersIn(r.year)).toEqual([String(plan.perYearForOneSite)]);
          expect(r.year.startsWith(t('from', lang).replace('{price}', ''))).toBe(
            plan.from === true,
          );
          expect(r.name).toContain(plan.name);
        } else {
          // No figure verified in US dollars: none shown, in any currency.
          expect(r.year).toBe(t('notVerified', lang));
          expect(numbersIn(text(r.published))).toEqual([]);
          expect(r.row).not.toMatch(/£|€|\$/);
        }
        expect(r.name).toContain(c.product);
        // The vendor's words stay theirs, marked English on the Spanish page.
        if (lang === 'es') expect(r.published).toMatch(/^<span lang="en">/);
      });
      vendors.forEach((v, i) => {
        const r = rows[COMPETITORS.length + i];
        expect(r?.name).toBe(v.name);
        expect(r?.year).toBe(t('byQuote', lang));
        expect(numbersIn(text(r?.published ?? ''))).toEqual([]);
      });
    },
  );

  it.each(pages)(
    '%s: shows no number that is not in the data file or PRICES',
    async (lang, path) => {
      const body = text(main(await get(path)));
      const allowed = new Set([
        ...numbersIn(JSON.stringify(COMPETITORS)),
        ...COMPETITORS.flatMap((c) => c.plans.map((p) => String(p.perYearForOneSite ?? ''))),
        ...COMPETITORS.flatMap((c) => numbersIn(publishedOn(c.checkedOn, lang))),
        ...quoteVendors().flatMap((v) => numbersIn(publishedOn(v.checkedOn, lang))),
        String(PRICES.monthly),
        String(PRICES.yearly),
        String(PRICES.monthly * 12),
        String(TRIAL_DAYS),
      ]);
      const shown = numbersIn(body);
      expect(shown.length).toBeGreaterThan(10);
      for (const n of shown) expect(allowed, `${path} shows ${n}`).toContain(n);
      // Entrisa's own figures, from PRICES.
      expect(body).toContain(dollars(PRICES.yearly));
      expect(body).toContain(dollars(PRICES.monthly * 12));
    },
  );

  it.each(pages)(
    '%s: the table is plain HTML: there with no script, and the page runs only the menu’s',
    async (_lang, path) => {
      const html = await get(path);
      expect(html).toMatch(/<table>\s*<caption>/);
      const scripts = [...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]);
      expect(scripts).toEqual([' type="application/ld+json"', ' src="/site/menu-v1.js" defer']);
      expect(html).not.toMatch(/\son[a-z]+=/i);
    },
  );

  it.each(pages)(
    '%s: says nothing it cannot back up, and nothing about another vendor in judgement',
    async (_lang, path) => {
      const words = text(await get(path));
      for (const banned of [
        /SQF compliant/i,
        /SQF certified/i,
        /\bcertified\b/i,
        /compliant with/i,
        /guarantees compliance/i,
        /audit-proof/i,
        /approved by/i,
        /hidden fees/i,
        /overpriced/i,
        /rip-off/i,
        /cheap/i,
        /scam/i,
        // And their Spanish.
        /cargos ocultos/i,
        /tarifas ocultas/i,
        /barato/i,
        /estafa/i,
        // "Certificados de seguro" (insurance) is a fact; a certification claim is not.
        /\bcertificad[oa] (?:por|en|SQF)/i,
        /cumple con/i,
        /garantiza/i,
      ])
        expect(words, `${path}: ${String(banned)}`).not.toMatch(banned);
      expect(main(await get(path))).not.toMatch(/<img|<svg|<picture/);
    },
  );

  it.each(pages)(
    '%s: every Start free trial link goes to sign-up, tagged cost-guide',
    async (lang, path) => {
      const html = await get(path);
      const label = t('cta', lang);
      const links = [
        ...html.matchAll(new RegExp(`<a [^>]*href="([^"]*)"[^>]*>${label}<`, 'g')),
      ].map((m) => m[1]);
      // The header's two (wide and phone) and the page's own.
      expect(links).toHaveLength(3);
      for (const href of links) expect(href).toBe(`${APP}/signup?from=${COST_GUIDE_FROM}`);
    },
  );

  it.each(pages)(
    '%s: FAQPage data asks exactly the questions the page shows, in its language, with no ratings',
    async (lang, path) => {
      const html = await get(path);
      const blocks = [
        ...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g),
      ].map((m) => m[1] ?? '');
      expect(blocks).toHaveLength(1);
      const graph = (
        JSON.parse(blocks[0] ?? '') as {
          '@graph': {
            '@type': string;
            inLanguage?: string;
            mainEntity?: { name: string; acceptedAnswer: { text: string } }[];
          }[];
        }
      )['@graph'];
      expect(graph.map((n) => n['@type'])).toEqual([
        'Organization',
        'WebPage',
        'BreadcrumbList',
        'FAQPage',
      ]);
      const faq = graph.find((n) => n['@type'] === 'FAQPage');
      expect(faq?.inLanguage).toBe(lang);
      const shown = [
        ...html.matchAll(
          /<details class="faq"><summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g,
        ),
      ];
      expect(shown.length).toBeGreaterThanOrEqual(3);
      expect(shown.length).toBeLessThanOrEqual(4);
      expect(faq?.mainEntity?.map((q) => q.name)).toEqual(shown.map((m) => text(m[1] ?? '')));
      expect(faq?.mainEntity?.map((q) => q.acceptedAnswer.text)).toEqual(
        shown.map((m) => text(m[2] ?? '')),
      );
      expect(blocks[0]).not.toMatch(/aggregateRating|"review/i);
    },
  );

  it.each(pages)('%s: names every vendor’s trademark, and no affiliation', async (lang, path) => {
    const note = text(/<p class="tm">([\s\S]*?)<\/p>/.exec(main(await get(path)))?.[1] ?? '');
    for (const name of [
      ...COMPETITORS.flatMap((c) => [c.name, c.product]),
      ...quoteVendors().map((v) => v.name),
    ])
      expect(note).toContain(name);
    expect(note).toContain(
      lang === 'en' ? 'Entrisa is not affiliated' : 'Entrisa no está afiliada',
    );
  });
});

// No real vendor lacks a verified US-dollar figure today (Sign In App's were
// verified on 2026-12-13, decision 0066), so a made-up one keeps that branch
// tested: its row shows the vendor's words and "not verified", and no figure.
describe('the cost guide with a vendor that has no verified figure (made up for the test)', () => {
  const unverified: Competitor = {
    ...(COMPETITORS[1] as Competitor),
    product: 'Made-up Product',
    plans: [
      {
        name: 'Core',
        price: {
          en: 'Per site, billed yearly. See their pricing page for your currency.',
          es: 'Por sitio, con facturación anual. Consulte su página de precios para ver su moneda.',
        },
        perYearForOneSite: null,
      },
    ],
  };

  it.each(LANGS)('%s: the row says the currency is not verified, and shows no figure', (lang) => {
    const html = main(costGuidePage(lang, APP, false, [...COMPETITORS, unverified]));
    const rows = priceRows(html);
    const r = rows[COMPETITORS.length];
    expect(r?.name).toBe('Made-up Product (SwipedOn)');
    expect(r?.year).toBe(t('notVerified', lang));
    expect(numbersIn(text(r?.published ?? ''))).toEqual([]);
    expect(r?.row).not.toMatch(/£|€|\$/);
    if (lang === 'es') expect(r?.published).toMatch(/^<span lang="en">/);
  });
});
