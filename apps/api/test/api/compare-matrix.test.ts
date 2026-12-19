// The feature comparison (decision 0066): /compare, /es/compare, /compare.json
// and /compare.md, and the two-column table on the alternative pages. Every
// check runs over every vendor, feature and cell in MATRIX and both languages,
// so a row or vendor added to the data file is checked without anyone
// extending this file.
import { readFileSync } from 'node:fs';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { COMPARE_TEXT } from '../../src/site/compare.ts';
import {
  DOWNLOAD_CAVEAT,
  MATRIX_DOWNLOADS,
  MATRIX_FROM,
  MATRIX_PATHS,
  MATRIX_TEXT,
} from '../../src/site/compare-matrix.ts';
import { COMPETITORS, type Pair } from '../../src/site/competitors.ts';
import { MATRIX, MATRIX_FEATURES, MATRIX_VENDORS } from '../../src/site/feature-matrix.ts';
import { dollars, euros, publishedOn } from '../../src/site/format.ts';
import { printableNote, vendorFigure } from '../../src/site/matrix-table.ts';
import { PUBLIC_PAGES } from '../../src/site/registry.ts';
import { BANNED } from '../support/banned-phrases.ts';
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
const pages = LANGS.map((lang) => [lang, MATRIX_PATHS[lang]] as const);
const fetch = (path: string) =>
  app.inject({ method: 'GET', url: path, headers: { host: 'entrisa.test' } });
const get = async (path: string) => {
  const res = await fetch(path);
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
  decode(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
/** A number as a reader sees one: "$4,344", "100", "2026", "1,199.40". Not "3PL". */
const NUMBER = /\d[\d,]*(?:\.\d+)?(?![A-Za-z\d])/g;
const numbersIn = (s: string) =>
  [...s.matchAll(NUMBER)].map((m) => m[0].replace(/,/g, '').replace(/\.0+$/, ''));
const tables = (html: string) => [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]);
const rowsOf = (table: string) =>
  [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[0]);
const cellsOf = (row: string) =>
  [...row.matchAll(/<(t[hd])([^>]*)>([\s\S]*?)<\/t[hd]>/g)].map((m) => ({
    tag: m[1] ?? '',
    attrs: m[2] ?? '',
    html: m[3] ?? '',
  }));
const label = (status: keyof typeof MATRIX.match_labels, lang: Lang) =>
  MATRIX.match_labels[status][lang];
/** The core rows, as features, in core_rows' order. */
const core = MATRIX.core_rows.map((id) => MATRIX_FEATURES.find((f) => f.id === id));

describe('the data file', () => {
  it('has five vendor cells per feature, every status in its set, and https sources dated no later than today', () => {
    const vendorIds = MATRIX_VENDORS.map((c) => c.id);
    expect(vendorIds).toHaveLength(5); // the pages say "five"
    const ids = MATRIX_FEATURES.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(21);
    const day = (iso: string) => {
      expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const d = new Date(`${iso}T00:00:00Z`);
      expect(d.toISOString().slice(0, 10)).toBe(iso);
      expect(d.getTime()).toBeLessThanOrEqual(Date.now());
    };
    day(MATRIX.checked_on);
    for (const f of MATRIX_FEATURES) {
      expect(['signin', 'agreements', 'records', 'gaps']).toContain(f.group);
      expect(['included', 'not_offered']).toContain(f.entrisa.status);
      // Entrisa does not offer exactly the gaps rows.
      expect(f.entrisa.status === 'not_offered', f.id).toBe(f.group === 'gaps');
      expect(Object.keys(f.cells).sort(), f.id).toEqual([...vendorIds].sort());
      for (const [vendor, cell] of Object.entries(f.cells)) {
        const at = `${f.id}.${vendor}`;
        expect(
          ['included', 'addon', 'higher_tier', 'listed_plan_unknown', 'not_listed'],
          at,
        ).toContain(cell.status);
        expect(['included', 'extra', 'plan_not_stated', 'not_listed'], at).toContain(
          cell.match_status,
        );
        expect(new URL(cell.source_url).protocol, at).toBe('https:');
        day(cell.checked_on);
        expect(cell.note.trim(), at).not.toBe('');
        // A plan is named exactly when the vendor's page names one.
        expect(cell.plan === null, at).toBe(
          cell.status === 'not_listed' || cell.status === 'listed_plan_unknown',
        );
      }
    }
    for (const c of MATRIX_VENDORS) {
      expect(new URL(c.source_url).protocol).toBe('https:');
      expect(new URL(c.match.source_url).protocol).toBe('https:');
      expect(['USD', 'EUR']).toContain(c.match.currency);
    }
    for (const id of MATRIX.core_rows) expect(ids, id).toContain(id);
    expect(MATRIX.core_rows).toHaveLength(8);
  });

  it('has Sign In App verified in US dollars at $630 a year, its Core plan', () => {
    const signInApp = MATRIX_VENDORS.find((c) => c.id === 'sign_in_app');
    expect(signInApp).toMatchObject({ usd_verified: true, year_usd: 630 });
    expect(signInApp?.match).toMatchObject({ plan: 'Core', year: 630, currency: 'USD' });
  });

  it('agrees with competitors.ts wherever both price a vendor', () => {
    const pairs = [
      ['envoy', 'envoy-alternative', 'Premium'],
      ['greetly', 'greetly-alternative', 'Essential'],
      ['facilityos', 'ilobby-alternative', 'Corporate'],
      ['sign_in_app', 'swipedon-alternative', 'Core'],
    ] as const;
    for (const [id, slug, planName] of pairs) {
      const matrix = MATRIX_VENDORS.find((c) => c.id === id);
      const page = COMPETITORS.find((c) => c.slug === slug);
      const plan = page?.plans.find((p) => p.name === planName);
      expect(matrix?.match.year, id).toBe(plan?.perYearForOneSite);
      expect(matrix?.year_usd, id).toBe(plan?.perYearForOneSite);
      expect(matrix?.match.from, id).toBe(plan?.from === true);
      expect(matrix?.alt_page, id).toBe(`/${slug}`);
      expect(matrix?.match.source_url, id).toBe(page?.sourceUrl);
    }
    expect(MATRIX_VENDORS.filter((c) => c.alt_page !== null)).toHaveLength(pairs.length);
  });

  it('types no Entrisa price or trial: those are PRICES and TRIAL_DAYS', () => {
    expect(Object.keys(MATRIX.entrisa).sort()).toEqual(['name', 'source_ref']);
    for (const file of ['feature-matrix.ts', 'compare-matrix.ts', 'matrix-table.ts']) {
      const source = readFileSync(new URL(`../../src/site/${file}`, import.meta.url), 'utf8');
      for (const typed of [
        `$${String(PRICES.monthly)}`,
        `$${String(PRICES.yearly)}`,
        `${String(TRIAL_DAYS)}-day`,
        'monthly_usd',
        'yearly_usd',
      ])
        expect(source, `${file}: ${typed}`).not.toContain(typed);
      // trial_days is PRICES' and TRIAL_DAYS' to fill, never a typed number.
      expect(source, file).not.toMatch(/trial_days:\s*\d/);
    }
  });
});

describe('the words', () => {
  it('keeps every pair whole in English and Spanish, with the same placeholders', () => {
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
    walk(MATRIX_TEXT, 'MATRIX_TEXT');
    walk(MATRIX, 'MATRIX');
    walk({ DOWNLOAD_CAVEAT }, 'DOWNLOAD_CAVEAT');
    expect(pairs.length).toBeGreaterThan(90);
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [at, pair] of pairs) {
      expect(Object.keys(pair).sort(), at).toEqual(['en', 'es']);
      expect(pair.en.trim(), at).not.toBe('');
      expect(pair.es.trim(), at).not.toBe('');
      expect(placeholders(pair.es), at).toEqual(placeholders(pair.en));
    }
  });

  it('marks every Spanish string as waiting for a native read', () => {
    for (const file of ['feature-matrix.ts', 'compare-matrix.ts', 'matrix-table.ts']) {
      const lines = readFileSync(new URL(`../../src/site/${file}`, import.meta.url), 'utf8').split(
        '\n',
      );
      let found = 0;
      lines.forEach((line, i) => {
        if (!/\bes: [`'"]/.test(line)) return;
        found++;
        expect(lines[i - 1], `${file}:${String(i + 1)}`).toContain('// es: needs a native read');
      });
      expect(found, file).toBeGreaterThan(0);
    }
  });

  it('types no number into its own words: they come from the data, PRICES and TRIAL_DAYS', () => {
    for (const [key, pair] of Object.entries(MATRIX_TEXT) as [string, Pair][]) {
      expect(numbersIn(pair.en), key).toEqual([]);
      expect(numbersIn(pair.es), key).toEqual([]);
    }
  });

  it('prints every data note word for word, except one the site may never print', () => {
    for (const note of [
      ...MATRIX_VENDORS.map((c) => c.match.note),
      ...MATRIX_FEATURES.flatMap((f) => Object.values(f.cells).map((c) => c.note)),
    ])
      expect(printableNote(note) === null, note).toBe(BANNED.test(note));
  });
});

/** Every output, by name: both pages' main and both downloads. */
const outputs = async () => [
  ...(await Promise.all(
    pages.map(async ([lang, path]) => [path, text(main(await get(path))), lang] as const),
  )),
  [MATRIX_DOWNLOADS.json, await get(MATRIX_DOWNLOADS.json), 'en'] as const,
  [MATRIX_DOWNLOADS.md, await get(MATRIX_DOWNLOADS.md), 'en'] as const,
];

describe('the pages and the downloads', () => {
  it('show no number but PRICES, TRIAL_DAYS, the data’s figures and dates, and the feature count', async () => {
    const allowed = new Set([
      ...numbersIn(JSON.stringify(MATRIX)),
      ...MATRIX_VENDORS.flatMap((c) => numbersIn(vendorFigure(c, 'en') ?? '')),
      ...LANGS.flatMap((lang) => numbersIn(publishedOn(MATRIX.checked_on, lang))),
      String(PRICES.monthly),
      String(PRICES.yearly),
      String(PRICES.monthly * 12),
      String(TRIAL_DAYS),
      String(MATRIX_FEATURES.length),
      String(MATRIX.core_rows.length),
    ]);
    for (const [name, body] of await outputs()) {
      const shown = numbersIn(body);
      expect(shown.length, name).toBeGreaterThan(20);
      for (const n of shown) expect(allowed, `${name} shows ${n}`).toContain(n);
      expect(body, name).toContain(
        name.endsWith('.json') ? String(PRICES.yearly) : dollars(PRICES.yearly),
      );
    }
  });

  it('say nothing banned in either language, and never that a vendor lacks something', async () => {
    const absenceExceptions = [
      MATRIX_TEXT.statusNote,
      MATRIX_TEXT.caveat,
      DOWNLOAD_CAVEAT,
      MATRIX.status_help.not_listed,
    ].flatMap((p) => [p.en, p.es]);
    for (const [name, raw] of await outputs()) {
      const body = decode(raw.replace(/\\"/g, '"'));
      for (const banned of [
        BANNED,
        /SQF compliant/i,
        /compliant with/i,
        /\bcertified\b/i,
        /\battorney/i,
        /hidden fees/i,
        /overpriced/i,
        /rip-off/i,
        /cheap/i,
        /scam/i,
        /\bbest\b/i,
        /lowest price/i,
        /\bfounder|\bfounding/i,
        /launch price/i,
        /introductory/i,
        /limited time/i,
        /early bird/i,
        /for now/i,
        // And their Spanish.
        /cargos ocultos|tarifas ocultas|barato|estafa|el mejor|la mejor|precio más bajo/i,
        /fundador|precio de lanzamiento|introductorio|tiempo limitado|por ahora/i,
        /\bcertificad[oa] (?:por|en|SQF)/i,
        /cumple con/i,
      ])
        expect(body, `${name}: ${String(banned)}`).not.toMatch(banned);
      // Absence: "Not listed" / "No indicado", and the caveat that explains it.
      let rest = body;
      for (const exception of absenceExceptions) rest = rest.split(exception).join(' ');
      expect(rest, name).not.toMatch(
        /\black(?:s|ing)?\b|doesn['’]t have|does not have|\bno tiene\b|\bcarece/i,
      );
    }
  });
});

describe('/compare and /es/compare', () => {
  it('are in the registry: the English page in the footer under Compare, both in the sitemap', async () => {
    expect(PUBLIC_PAGES.find((p) => p.path === MATRIX_PATHS.en)).toMatchObject({
      title: 'Feature comparison',
      group: 'compare',
      footer: true,
      summary:
        'Entrisa beside five visitor sign-in vendors, what each plan costs for one site and what it includes, every cell dated and linked',
    });
    expect(PUBLIC_PAGES.find((p) => p.path === MATRIX_PATHS.es)).toMatchObject({
      group: 'compare',
      footer: false,
    });
    const sitemap = await get('/sitemap.xml');
    for (const [, path] of pages) expect(sitemap).toContain(`<loc>${SITE}${path}</loc>`);
    const footer = /<div class="footnav">[\s\S]*?<\/div>/.exec(await get('/'))?.[0] ?? '';
    const compare = /<nav aria-label="Compare">[\s\S]*?<\/nav>/.exec(footer)?.[0] ?? '';
    expect(compare).toContain(`<li><a href="${MATRIX_PATHS.en}">Feature comparison</a></li>`);
    expect(footer).not.toContain(`href="${MATRIX_PATHS.es}"`);
  });

  it('are rate-limited, like the other comparison pages, and so are the downloads', () => {
    const table = (
      app as unknown as { routeTable: { method: string; url: string; rateLimited: boolean }[] }
    ).routeTable;
    for (const path of [...Object.values(MATRIX_PATHS), ...Object.values(MATRIX_DOWNLOADS)])
      expect(table.find((r) => r.method === 'GET' && r.url === path)?.rateLimited, path).toBe(true);
  });

  it.each(pages)(
    '%s: its language, title, description, one H1, canonical, og:url and reciprocal hreflang',
    async (lang, path) => {
      const html = await get(path);
      expect(html).toContain(`<html lang="${lang}">`);
      const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
      expect(title).toBe(MATRIX_TEXT.title[lang].replace('{year}', MATRIX.checked_on.slice(0, 4)));
      expect(title.length).toBeLessThanOrEqual(60);
      expect(title.endsWith(' | Entrisa')).toBe(true);
      const description = decode(
        /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '',
      );
      expect(description).toBe(MATRIX_TEXT.description[lang]);
      expect(description.length).toBeGreaterThanOrEqual(70);
      expect(description.length).toBeLessThanOrEqual(160);
      const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => decode(m[1] ?? ''));
      expect(h1s).toEqual([MATRIX_TEXT.h1[lang].replace('{monthly}', dollars(PRICES.monthly))]);
      expect([...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map((m) => m[1])).toEqual(
        [`${SITE}${path}`],
      );
      expect(html).toContain(`<meta property="og:url" content="${SITE}${path}">`);
      const alternates = [
        ...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g),
      ].map((m) => [m[1], m[2]]);
      expect(alternates).toEqual([
        ['en', `${SITE}${MATRIX_PATHS.en}`],
        ['es', `${SITE}${MATRIX_PATHS.es}`],
        ['x-default', `${SITE}${MATRIX_PATHS.en}`],
      ]);
      const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
      levels.slice(1).forEach((level, i) => {
        expect(level - (levels[i] ?? 1), path).toBeLessThanOrEqual(1);
      });
      const other = lang === 'en' ? 'es' : 'en';
      expect(main(html)).toContain(
        `<a href="${MATRIX_PATHS[other]}" hreflang="${other}" lang="${other}">`,
      );
    },
  );

  it.each(pages)(
    '%s: one JSON-LD graph, WebPage and breadcrumb only, no ratings; only the menu’s script; no image',
    async (_lang, path) => {
      const html = await get(path);
      const blocks = [
        ...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g),
      ].map((m) => m[1] ?? '');
      expect(blocks).toHaveLength(1);
      const graph = (JSON.parse(blocks[0] ?? '') as { '@graph': { '@type': string }[] })['@graph'];
      expect(graph.map((n) => n['@type'])).toEqual(['Organization', 'WebPage', 'BreadcrumbList']);
      expect(blocks[0]).not.toMatch(/aggregateRating|"review/i);
      const scripts = [...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]);
      expect(scripts).toEqual([' type="application/ld+json"', ' src="/site/menu-v1.js" defer']);
      expect(html).not.toMatch(/\son[a-z]+=/i);
      expect(main(html)).not.toMatch(/<img|<svg|<picture|<script/);
    },
  );

  it.each(pages)(
    '%s: the simple table: a caption, seven columns, the price row then the core rows, a word in every cell',
    async (lang, path) => {
      const html = main(await get(path));
      // The simple table and the full one, each in its own labelled scroll region.
      const regions = [
        ...html.matchAll(
          /<div class="mx-scroll" role="region" aria-labelledby="([^"]+)" tabindex="0">\s*<table class="mx-table">\s*<caption id="([^"]+)">/g,
        ),
      ];
      expect(regions.map((m) => [m[1], m[2]])).toEqual([
        ['mx-cap', 'mx-cap'],
        ['mx-full-cap', 'mx-full-cap'],
      ]);
      const [simple = ''] = tables(html);
      const date = publishedOn(MATRIX.checked_on, lang);
      expect(text(/<caption[^>]*>([\s\S]*?)<\/caption>/.exec(simple)?.[1] ?? '')).toBe(
        MATRIX_TEXT.caption[lang].replace('{date}', date),
      );
      const [head = '', price = '', ...rows] = rowsOf(simple);
      const heads = cellsOf(head);
      expect(heads.map((c) => c.attrs.includes('scope="col"'))).toEqual(Array(7).fill(true));
      expect(heads.map((c) => text(c.html))).toEqual([
        MATRIX_TEXT.colFeature[lang],
        'Entrisa',
        ...MATRIX_VENDORS.map((c) => c.product),
      ]);
      // Vendors' names are their own: English on the Spanish page.
      if (lang === 'es') for (const c of heads.slice(2)) expect(c.attrs).toContain('lang="en"');
      // The price row: Entrisa's yearly price and monthly line, each vendor's figure and plan.
      const priceCells = cellsOf(price);
      expect(priceCells[0]?.attrs).toContain('scope="row"');
      expect(text(priceCells[0]?.html ?? '')).toBe(MATRIX_TEXT.priceRow[lang]);
      expect(text(priceCells[1]?.html ?? '')).toBe(
        `${dollars(PRICES.yearly)} ${MATRIX_TEXT.entrisaMonthly[lang].replace('{monthly}', dollars(PRICES.monthly))}`,
      );
      MATRIX_VENDORS.forEach((c, i) => {
        const cell = text(priceCells[i + 2]?.html ?? '');
        const year = c.match.year ?? 0;
        const figure = c.match.currency === 'EUR' ? euros(year) : dollars(year);
        expect(cell, c.id).toBe(
          `${c.match.from ? MATRIX_TEXT.from[lang].replace('{price}', figure) : figure} ${c.match.plan}`,
        );
      });
      expect(text(price)).toContain('€1,199.40');
      expect(text(price)).toContain(MATRIX_TEXT.from[lang].replace('{price}', '$2,700'));
      // The core rows, in core_rows' order, each cell the word for its status.
      expect(rows).toHaveLength(MATRIX.core_rows.length);
      rows.forEach((row, i) => {
        const f = core[i];
        if (!f) return;
        const cells = cellsOf(row);
        expect(cells).toHaveLength(7);
        expect(cells[0]?.attrs).toContain('scope="row"');
        expect(text(cells[0]?.html ?? '')).toBe(f.label[lang]);
        expect(text(cells[1]?.html ?? '')).toBe(`✓ ${label('included', lang)}`);
        MATRIX_VENDORS.forEach((c, j) => {
          const cell = f.cells[c.id];
          const shown = cells[j + 2]?.html ?? '';
          const word = label(cell.match_status, lang);
          const plan =
            (cell.match_status === 'included' || cell.match_status === 'extra') && cell.plan
              ? ` ${cell.plan}`
              : '';
          expect(text(shown).replace(/^[✓+?–] /, ''), `${f.id}.${c.id}`).toBe(`${word}${plan}`);
          // The symbol is hidden from screen readers; the word carries the meaning.
          expect(shown).toMatch(/^<span class="w"><span aria-hidden="true">[✓+?–]<\/span> /);
        });
      });
    },
  );

  it.each(pages)(
    '%s: the full table in a closed <details>: every feature in four groups, the price row on top',
    async (lang, path) => {
      const html = main(await get(path));
      const details = /<details class="mx-all">([\s\S]*?)<\/details>/.exec(html)?.[0] ?? '';
      expect(details).toMatch(/^<details class="mx-all">\s*<summary>/);
      expect(text(/<summary>([\s\S]*?)<\/summary>/.exec(details)?.[1] ?? '')).toBe(
        MATRIX_TEXT.summary[lang].replace('{count}', String(MATRIX_FEATURES.length)),
      );
      const [full = ''] = tables(details);
      const bodies = [...full.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)].map((m) => m[1] ?? '');
      expect(bodies).toHaveLength(5);
      expect(rowsOf(bodies[0] ?? '')).toHaveLength(1);
      expect(text(rowsOf(bodies[0] ?? '')[0] ?? '')).toContain(MATRIX_TEXT.priceRow[lang]);
      const groups = ['signin', 'agreements', 'records', 'gaps'] as const;
      const headings = {
        signin: MATRIX_TEXT.groupSignin,
        agreements: MATRIX_TEXT.groupAgreements,
        records: MATRIX_TEXT.groupRecords,
        gaps: MATRIX_TEXT.groupGaps,
      };
      let count = 0;
      groups.forEach((group, g) => {
        const [first = '', ...rows] = rowsOf(bodies[g + 1] ?? '');
        expect(first).toMatch(/<th scope="rowgroup" colspan="7">/);
        expect(text(first)).toBe(headings[group][lang]);
        const features = MATRIX_FEATURES.filter((f) => f.group === group);
        expect(rows.map((r) => text(cellsOf(r)[0]?.html ?? ''))).toEqual(
          features.map((f) => f.label[lang]),
        );
        rows.forEach((r, i) => {
          const f = features[i];
          const entrisa = text(cellsOf(r)[1]?.html ?? '');
          expect(entrisa, f?.id).toBe(
            f?.entrisa.status === 'not_offered'
              ? `– ${label('not_offered', lang)}`
              : `✓ ${label('included', lang)}`,
          );
        });
        count += rows.length;
      });
      expect(count).toBe(MATRIX_FEATURES.length);
      // Every cell's note, status and source, after the table.
      for (const f of MATRIX_FEATURES) {
        expect(details).toContain(`<h3 id="f-${f.id}">`);
        for (const cell of Object.values(f.cells))
          expect(details).toContain(`<a href="${cell.source_url}" rel="nofollow">`);
      }
      expect(text(details)).toContain(MATRIX.vendor_trademark_note[lang]);
      expect(text(details)).toContain(MATRIX_TEXT.caveat[lang]);
    },
  );

  it.each(pages)(
    '%s: under the table, each vendor’s price as published, linked and dated, and the status note',
    async (lang, path) => {
      const html = main(await get(path));
      const about = /<ul class="about">([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? '';
      const items = [...about.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1] ?? '');
      expect(items).toHaveLength(MATRIX_VENDORS.length);
      MATRIX_VENDORS.forEach((c, i) => {
        const item = items[i] ?? '';
        expect(text(item)).toContain(c.match.price_text);
        expect(item).toContain(`<a href="${c.match.source_url}" rel="nofollow">`);
        expect(text(item)).toContain(
          MATRIX_TEXT.asPublished[lang].replace(
            '{date}',
            publishedOn(c.price_verified_on ?? MATRIX.checked_on, lang),
          ),
        );
      });
      expect(text(html)).toContain(MATRIX_TEXT.statusNote[lang]);
    },
  );

  it.each(pages)(
    '%s: links both downloads, the four alternative pages, the cost guide and the Quickstart; Start free trial says compare',
    async (lang, path) => {
      const full = await get(path);
      const html = main(full);
      expect(html).toContain(`<a href="${MATRIX_DOWNLOADS.json}" type="application/json">JSON</a>`);
      expect(html).toContain(`<a href="${MATRIX_DOWNLOADS.md}" type="text/markdown">Markdown</a>`);
      // The download line is outside the details: visible without opening it.
      expect(html.indexOf(MATRIX_DOWNLOADS.json)).toBeGreaterThan(html.indexOf('</details>'));
      const more = /<ul class="more">([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? '';
      expect([...more.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
        ...COMPETITORS.map((c) => `/${c.slug}`),
        lang === 'en'
          ? '/visitor-management-software-cost'
          : '/es/visitor-management-software-cost',
        '/quickstart',
      ]);
      const cta = COMPARE_TEXT.cta[lang];
      const links = [...full.matchAll(new RegExp(`<a [^>]*href="([^"]*)"[^>]*>${cta}<`, 'g'))].map(
        (m) => m[1],
      );
      expect(links).toHaveLength(3);
      for (const href of links) expect(href).toBe(`${APP}/signup?from=${MATRIX_FROM}`);
      expect(text(html)).toContain(
        COMPARE_TEXT.ctaFine[lang]
          .replace('{days}', String(TRIAL_DAYS))
          .replace('{monthly}', dollars(PRICES.monthly)),
      );
    },
  );
});

describe('the downloads', () => {
  it('/compare.json: valid JSON with the headers asked for, the caveat first, and every cell sourced and dated', async () => {
    const res = await fetch(MATRIX_DOWNLOADS.json);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.body.indexOf(DOWNLOAD_CAVEAT.en)).toBeLessThan(2000);
    const data = JSON.parse(res.body) as {
      url: string;
      last_checked: string;
      caveat: Pair;
      entrisa: Record<string, unknown>;
      vendors: { id: string; price_per_year: number | null; price_checked_on: string }[];
      features: {
        id: string;
        entrisa: { status: string; note: Pair };
        vendors: Record<string, Record<string, unknown>>;
      }[];
      pending_rows?: unknown;
    };
    expect(data.url).toBe(`${SITE}/compare`);
    expect(data.last_checked).toBe(MATRIX.checked_on);
    expect(data.caveat).toEqual(DOWNLOAD_CAVEAT);
    expect(data.entrisa).toMatchObject({
      currency: 'USD',
      price_per_location_per_month: PRICES.monthly,
      price_per_location_per_year: PRICES.yearly,
      trial_days: TRIAL_DAYS,
    });
    expect(data.vendors.map((v) => [v.id, v.price_per_year])).toEqual(
      MATRIX_VENDORS.map((c) => [c.id, c.match.year]),
    );
    expect(data.features.map((f) => f.id)).toEqual(MATRIX_FEATURES.map((f) => f.id));
    for (const f of data.features)
      for (const c of MATRIX_VENDORS) {
        const cell = f.vendors[c.id];
        expect(Object.keys(cell ?? {}), `${f.id}.${c.id}`).toEqual(
          expect.arrayContaining([
            'status',
            'plan',
            'status_at_priced_plan',
            'source_url',
            'checked_on',
            'note',
          ]),
        );
        expect(String(cell?.source_url)).toMatch(/^https:\/\//);
        expect(String(cell?.checked_on)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    // Rows not shown yet are our note, not the reader's (decision 0079).
    expect(data.pending_rows).toBeUndefined();
    for (const p of MATRIX.pending_rows) expect(res.body).not.toContain(p.note);
    const md = (await fetch(MATRIX_DOWNLOADS.md)).body;
    expect(md).not.toContain('Not shown yet');
    for (const p of MATRIX.pending_rows) expect(md).not.toContain(p.note);
  });

  it('/compare.md: Markdown with the headers asked for, the caveat near the top, all three tables and every source', async () => {
    const res = await fetch(MATRIX_DOWNLOADS.md);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    const lines = res.body.split('\n');
    expect(lines.slice(0, 10).join('\n')).toContain(DOWNLOAD_CAVEAT.en);
    // The price table, the core rows and every feature, as Markdown tables.
    const tableRows = lines.filter((l) => l.startsWith('| '));
    for (const f of MATRIX_FEATURES)
      expect(tableRows.some((l) => l.includes(f.label.en))).toBe(true);
    expect(res.body).toContain('## Prices for one site, for one year');
    expect(res.body).toContain(`## The ${String(MATRIX.core_rows.length)} core rows`);
    expect(res.body).toContain(`## All ${String(MATRIX_FEATURES.length)} features`);
    for (const f of MATRIX_FEATURES)
      for (const cell of Object.values(f.cells))
        expect(res.body).toContain(`<${cell.source_url}> (checked ${cell.checked_on})`);
  });

  it('are listed in /llms.txt under Comparison data, with the page', async () => {
    const llms = await get('/llms.txt');
    const section = llms.slice(llms.indexOf('## Comparison data'));
    expect(section).toContain(`(${SITE}/compare)`);
    expect(section).toContain(`(${SITE}/compare.md)`);
    expect(section).toContain(`(${SITE}/compare.json)`);
  });
});

describe('the alternative pages’ two-column table', () => {
  const alternatives = MATRIX_VENDORS.filter((c) => c.alt_page !== null);

  it.each(alternatives.map((c) => [c.alt_page ?? '', c] as const))(
    '%s: Entrisa and that vendor only, the price row, the core rows and a link to /compare',
    async (path, c) => {
      const html = main(await get(path));
      const region =
        /<div class="mx-scroll" role="region" aria-labelledby="mx-vendor-cap" tabindex="0">[\s\S]*?<\/table>\s*<\/div>/.exec(
          html,
        )?.[0];
      expect(region, path).toBeDefined();
      const [table = ''] = tables(region ?? '');
      const page = COMPETITORS.find((p) => `/${p.slug}` === path);
      expect(text(/<caption[^>]*>([\s\S]*?)<\/caption>/.exec(table)?.[1] ?? '')).toBe(
        `Entrisa and ${page?.name ?? ''}, feature by feature`,
      );
      const [head = '', price = '', ...rows] = rowsOf(table);
      expect(cellsOf(head).map((h) => text(h.html))).toEqual(['Feature', 'Entrisa', c.product]);
      expect(text(price)).toContain(vendorFigure(c, 'en') ?? 'none');
      expect(text(price)).toContain(c.match.plan);
      expect(rows.map((r) => text(cellsOf(r)[0]?.html ?? ''))).toEqual(
        core.map((f) => f?.label.en),
      );
      rows.forEach((r, i) => {
        const f = core[i];
        if (!f) return;
        expect(text(cellsOf(r)[2]?.html ?? '')).toContain(label(f.cells[c.id].match_status, 'en'));
      });
      // Under the "What's included" list, and before "Where it may be a better fit".
      expect(html.indexOf('mx-vendor-cap')).toBeGreaterThan(html.indexOf('<h2 id="included">'));
      expect(html.indexOf('mx-vendor-cap')).toBeLessThan(html.indexOf('<h2 id="better-fit">'));
      expect(html).toContain('<a href="/compare">See all five vendors</a>');
    },
  );
});

describe('pre-registration invites (decisions 0088, 0111)', () => {
  it('are included for Entrisa, with signing in, not among the gaps, on every format', async () => {
    const row = MATRIX_FEATURES.find((f) => f.id === 'prereg');
    expect(row?.entrisa.status).toBe('included');
    expect(row?.group).toBe('signin');
    expect(row?.entrisa.source_ref).toBe('decision 0088 (pre-registration invites)');
    const json = JSON.parse(
      (await app.inject({ method: 'GET', url: '/compare.json', headers: { host: 'entrisa.test' } }))
        .body,
    ) as { features: { id: string; group: string; entrisa: { status: string } }[] };
    const served = json.features.find((f) => f.id === 'prereg');
    expect(served?.group).toBe('signin');
    expect(served?.entrisa.status).toBe('included');
    for (const url of ['/compare', '/es/compare', '/compare.md']) {
      const body = (await app.inject({ method: 'GET', url, headers: { host: 'entrisa.test' } }))
        .body;
      expect(body, url).not.toContain('Not offered today. A booking link');
      expect(body, url).not.toContain('No se ofrece hoy. Hay un enlace de reservas');
    }
  });
});
