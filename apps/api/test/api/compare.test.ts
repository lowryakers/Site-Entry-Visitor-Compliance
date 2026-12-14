// The comparison pages (decision 0052). Each check runs over every row of
// COMPETITORS, so a competitor added there is checked without anyone
// extending this file.
import { readFileSync } from 'node:fs';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { COMPARE_TEXT, comparePage, dollars, publishedOn } from '../../src/site/compare.ts';
import { type Competitor, COMPETITORS, type Pair } from '../../src/site/competitors.ts';
import { PUBLIC_PAGES } from '../../src/site/registry.ts';
import { runtimeDatabase } from '../support/db.ts';

const APP = 'https://app.entrisa.test';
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

const pages = COMPETITORS.map((c) => ({ c, path: `/${c.slug}` }));
const get = async (path: string) => {
  const res = await app.inject({ method: 'GET', url: path, headers: { host: 'entrisa.test' } });
  expect(res.statusCode, path).toBe(200);
  return res.body;
};
const main = (html: string) => /<main[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');
/** A number as a reader sees one: "$4,344", "100", "2026". Not "3PL". */
const NUMBER = /\d[\d,]*(?:\.\d+)?(?![A-Za-z\d])/g;
const numbersIn = (s: string) =>
  [...s.matchAll(NUMBER)].map((m) => m[0].replace(/,/g, '').replace(/\.0+$/, ''));
const rows = (html: string) =>
  [...html.matchAll(/<tr data-plan>([\s\S]*?)<\/tr>/g)].map((m) => m[1] ?? '');

describe('the competitor data', () => {
  it.each(COMPETITORS.map((c) => [c.name, c] as const))(
    '%s: an https source and the day it was checked, for it and every vendor beside it',
    (_name, c) => {
      for (const row of [c, ...(c.byQuote ?? [])]) {
        expect(new URL(row.sourceUrl).protocol, row.sourceUrl).toBe('https:');
        expect(row.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const day = new Date(`${row.checkedOn}T00:00:00Z`);
        expect(day.toISOString().slice(0, 10)).toBe(row.checkedOn);
        expect(day.getTime()).toBeLessThanOrEqual(Date.now());
      }
      expect(c.plans.length).toBeGreaterThan(0);
      // A yearly figure agrees with the published price it comes from: 12 times
      // a monthly price, or a yearly price as it is (Sign In App's, decision 0066).
      for (const plan of c.plans) {
        if (plan.perYearForOneSite === null || plan.perYearForOneSite === 0) continue;
        const monthly = /\$([\d,]+)(?: per location)?\/month/.exec(plan.price.en)?.[1];
        const yearly = /^\$([\d,]+) per site \/ year$/.exec(plan.price.en)?.[1];
        expect(monthly ?? yearly, `${c.name} ${plan.name}`).toBeDefined();
        const figure = Number((monthly ?? yearly ?? '').replace(/,/g, ''));
        expect(plan.perYearForOneSite, `${c.name} ${plan.name}`).toBe(
          monthly ? figure * 12 : figure,
        );
      }
      expect(c.betterFit.length).toBeGreaterThanOrEqual(2);
      expect(c.betterFit.length).toBeLessThanOrEqual(4);
    },
  );

  it('keeps every public string whole in English and Spanish, with the same placeholders', () => {
    const pairs: [string, Pair][] = [];
    const walk = (value: unknown, at: string) => {
      if (Array.isArray(value)) {
        value.forEach((v, i) => {
          walk(v, `${at}[${String(i)}]`);
        });
      } else if (value && typeof value === 'object') {
        if ('en' in value || 'es' in value) pairs.push([at, value as Pair]);
        else for (const [k, v] of Object.entries(value)) walk(v, `${at}.${k}`);
      }
    };
    walk(COMPARE_TEXT, 'COMPARE_TEXT');
    walk(COMPETITORS, 'COMPETITORS');
    expect(pairs.length).toBeGreaterThan(50);
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [at, pair] of pairs) {
      expect(Object.keys(pair).sort(), at).toEqual(['en', 'es']);
      expect(pair.en.trim(), at).not.toBe('');
      expect(pair.es.trim(), at).not.toBe('');
      expect(placeholders(pair.es), at).toEqual(placeholders(pair.en));
    }
  });

  it('marks every Spanish string as waiting for a native read', () => {
    for (const file of ['compare.ts', 'competitors.ts']) {
      const lines = readFileSync(new URL(`../../src/site/${file}`, import.meta.url), 'utf8').split(
        '\n',
      );
      lines.forEach((line, i) => {
        if (!/\bes: [`'"]/.test(line)) return;
        const near = lines.slice(Math.max(0, i - 2), i + 1).join('\n');
        expect(near, `${file}:${String(i + 1)}`).toContain('// es: needs a native read');
      });
    }
  });

  it('types no price or trial length into the pages’ own words: they come from PRICES and TRIAL_DAYS', () => {
    for (const [key, pair] of Object.entries(COMPARE_TEXT))
      expect(numbersIn(pair.en), key).toEqual([]);
    const source = readFileSync(new URL('../../src/site/compare.ts', import.meta.url), 'utf8');
    for (const typed of [
      `$${String(PRICES.monthly)}`,
      `$${String(PRICES.yearly)}`,
      `${String(TRIAL_DAYS)}-day`,
    ])
      expect(source).not.toContain(typed);
  });
});

describe('every comparison page', () => {
  it('is in the registry: group compare, linked from the footer', () => {
    for (const { path } of pages)
      expect(
        PUBLIC_PAGES.find((p) => p.path === path),
        path,
      ).toMatchObject({
        group: 'compare',
        footer: true,
      });
  });

  it('is rate-limited, like /try', () => {
    const table = (
      app as unknown as { routeTable: { method: string; url: string; rateLimited: boolean }[] }
    ).routeTable;
    for (const { path } of pages) {
      const route = table.find((r) => r.method === 'GET' && r.url === path);
      expect(route?.rateLimited, path).toBe(true);
    }
  });

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: its title, description, one H1 and canonical address',
    async (path, { c }) => {
      const html = await get(path);
      const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
      expect(title).toBe(c.title.replace(/&/g, '&amp;'));
      expect(c.title.length).toBeLessThanOrEqual(60);
      expect(c.title.endsWith(' | Entrisa')).toBe(true);
      expect(c.description.en.length).toBeGreaterThanOrEqual(70);
      expect(c.description.en.length).toBeLessThanOrEqual(160);
      const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1]);
      expect(h1s).toEqual([`${c.name} alternative for plants and warehouses`]);
      expect(html).toContain(`<link rel="canonical" href="https://entrisa.com${path}">`);
      // Headings in order: none skips a level.
      const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
      levels.slice(1).forEach((level, i) => {
        expect(level - (levels[i] ?? 1), path).toBeLessThanOrEqual(1);
      });
    },
  );

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: shows only numbers from the data file and PRICES',
    async (path, { c }) => {
      const body = text(main(await get(path)));
      const allowed = new Set([
        // The vendor's published prices: the prose (notes, better fit) may
        // repeat them, but brings no figure of its own.
        ...numbersIn(JSON.stringify(c.plans)),
        ...c.plans.flatMap((p) =>
          p.perYearForOneSite === null ? [] : [String(p.perYearForOneSite)],
        ),
        String(PRICES.monthly),
        String(PRICES.yearly),
        String(PRICES.monthly * 12),
        String(TRIAL_DAYS),
        ...numbersIn(publishedOn(c.checkedOn)),
        ...(c.byQuote ?? []).flatMap((v) => numbersIn(publishedOn(v.checkedOn))),
      ]);
      const shown = numbersIn(body);
      expect(shown.length).toBeGreaterThan(0);
      for (const n of shown) expect(allowed, `${path} shows ${n}`).toContain(n);
      // Each figure in the year column is the data's, formatted.
      for (const plan of c.plans)
        if (plan.perYearForOneSite !== null)
          expect(body).toContain(dollars(plan.perYearForOneSite));
      // And Entrisa's own, from PRICES.
      expect(body).toContain(dollars(PRICES.yearly));
      expect(body).toContain(dollars(PRICES.monthly * 12));
    },
  );

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: a price that is not public or not verified shows "see their pricing page" and no figure',
    async (path, { c }) => {
      const html = main(await get(path));
      const planRows = rows(html);
      expect(planRows).toHaveLength(c.plans.length + (c.byQuote?.length ?? 0));
      c.plans.forEach((plan, i) => {
        const yearCell = /<td class="n">([\s\S]*?)<\/td>/.exec(planRows[i] ?? '')?.[1] ?? '';
        if (plan.perYearForOneSite === null) {
          expect(yearCell, `${path} ${plan.name}`).toBe('See their pricing page');
        } else {
          expect(numbersIn(yearCell), `${path} ${plan.name}`).toEqual([
            String(plan.perYearForOneSite),
          ]);
          if (plan.from) expect(yearCell).toMatch(/^from /);
        }
      });
      // A competitor with no verified figure at all shows none anywhere in its rows,
      // and no other currency.
      if (c.plans.every((p) => p.perYearForOneSite === null)) {
        for (const row of planRows) expect(numbersIn(text(row)), path).toEqual([]);
        expect(text(html)).toMatch(/see their pricing page/i);
        expect(html).not.toMatch(/£|€/);
      }
    },
  );

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: dates every price "as published on" the day it was checked, beside its source',
    async (path, { c }) => {
      const html = main(await get(path));
      const date = publishedOn(c.checkedOn);
      expect(date).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
      expect(html).toContain(`<caption>One site for one year, as published on ${date}</caption>`);
      expect(html).toContain(`as published on ${date}.`);
      for (const v of [c, ...(c.byQuote ?? [])])
        expect(html).toContain(`<a href="${v.sourceUrl}" rel="nofollow">`);
    },
  );

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: says nothing it cannot back up, and nothing about the other vendor in judgement',
    async (path) => {
      const html = await get(path);
      const words = text(html);
      for (const banned of [
        // Lowry's rule for every public page.
        /SQF compliant/i,
        /SQF certified/i,
        /\bcertified\b/i,
        /compliant with/i,
        /guarantees compliance/i,
        /audit-proof/i,
        /approved by/i,
        /attorney/i,
        /lawyer/i,
        /legal review/i,
        /\bCPA\b/,
        /reviewed by counsel/i,
        // About competitors (decision 0052).
        /hidden fees/i,
        /overpriced/i,
        /rip-off/i,
        /cheap/i,
        /scam/i,
      ])
        expect(words, `${path}: ${String(banned)}`).not.toMatch(banned);
      // No logos or screenshots of anyone's product.
      expect(main(html)).not.toMatch(/<img|<svg|<picture/);
    },
  );

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: every Start free trial link goes to sign-up, tagged with the page',
    async (path, { c }) => {
      const html = await get(path);
      const links = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>Start free trial</g)].map(
        (m) => m[1],
      );
      expect(links.length).toBeGreaterThanOrEqual(3);
      for (const href of links) expect(href).toBe(`${APP}/signup?from=${c.slug}`);
    },
  );

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: FAQPage data asks exactly the three questions the page shows, and nothing else',
    async (path) => {
      const html = await get(path);
      const blocks = [
        ...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g),
      ].map((m) => m[1] ?? '');
      expect(blocks).toHaveLength(1);
      const graph = (
        JSON.parse(blocks[0] ?? '') as {
          '@graph': {
            '@type': string;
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
      const data = { mainEntity: graph.find((n) => n['@type'] === 'FAQPage')?.mainEntity ?? [] };
      const faq = /<h2 id="faq">[\s\S]*?(?=<div class="ctas">)/.exec(html)?.[0] ?? '';
      const shown = [
        ...faq.matchAll(
          /<details class="faq"><summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g,
        ),
      ];
      expect(shown).toHaveLength(3);
      const plain = (s: string) => text(s).trim();
      expect(data.mainEntity.map((q) => q.name)).toEqual(shown.map((m) => plain(m[1] ?? '')));
      expect(data.mainEntity.map((q) => q.acceptedAnswer.text)).toEqual(
        shown.map((m) => plain(m[2] ?? '')),
      );
      expect(blocks[0]).not.toMatch(/aggregateRating|"review/i);
    },
  );

  it.each(pages.map((p) => [p.path, p] as const))(
    '%s: ends with the trademark note: the names are theirs, no affiliation, prices change',
    async (path, { c }) => {
      const html = main(await get(path));
      const note = /<p class="tm">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '';
      expect(note).toMatch(
        new RegExp(
          `^${c.name}( and [^.]+ are trademarks of their owners| is a trademark of its owner)\\.`,
        ),
      );
      expect(note).toContain(`Entrisa is not affiliated with ${c.name}`);
      expect(note).toMatch(/Prices change; check their page\.$/);
      expect(c.trademarkNote.en).toBe(note);
    },
  );
});

// No real vendor lacks a verified figure today (Sign In App's were verified on
// 2026-12-13, decision 0066), so a made-up one keeps that branch tested: its
// page shows "See their pricing page" and no figure, in no currency.
const UNVERIFIED: Competitor = {
  ...(COMPETITORS[1] as Competitor),
  plans: ['Core', 'Pro'].map((name) => ({
    name,
    price: {
      en: 'Per site, billed yearly. See their pricing page for your currency.',
      es: 'Por sitio, con facturación anual. Consulte su página de precios para ver su moneda.',
    },
    perYearForOneSite: null,
  })),
};

describe('a competitor with no verified figure (made up for the test)', () => {
  it('shows "See their pricing page" in every row, and no figure in any currency', () => {
    const html = main(comparePage(UNVERIFIED, APP));
    const planRows = rows(html);
    expect(planRows).toHaveLength(UNVERIFIED.plans.length);
    for (const row of planRows) {
      expect(/<td class="n">([\s\S]*?)<\/td>/.exec(row)?.[1]).toBe('See their pricing page');
      expect(numbersIn(text(row))).toEqual([]);
      expect(row).not.toMatch(/£|€|\$/);
    }
  });
});
