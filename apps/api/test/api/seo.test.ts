// The public website's search basics (decision 0054), checked for every page in
// the page registry and every public route, so a page added later is covered
// without anyone extending this file.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLANS, PRICES } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { strFromU8, unzipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { footerNav, guidesRow, SAME_AS, SITE_TEXT } from '../../src/site/pages.ts';
import { PUBLIC_PAGES, type PublicPage, SITEMAP_PATHS } from '../../src/site/registry.ts';
import { BANNED } from '../support/banned-phrases.ts';
import { runtimeDatabase } from '../support/db.ts';

const APP = 'https://app.entrisa.test';
const SITE = 'https://entrisa.com';
// The web app's static files as the site serves them, without needing a build:
// the build copies public/ as it is.
const WEB_PUBLIC = fileURLToPath(new URL('../../../web/public/', import.meta.url));

/** Public HTML routes that are not pages to index, each for a reason. Adding
 * one changes in review, on purpose. (The 404 is GET /*'s answer.) */
const NOT_INDEXED: Record<string, string> = {
  'GET /try': 'the live demo’s redirect (decision 0049); the 404 page while the demo is off',
  'GET /leads/unsubscribe/:token': 'one person’s unsubscribe link',
  'GET /certificates/stop/:token': 'one contractor’s opt-out link (decision 0099)',
  'GET /dock-scheduling':
    'a switched page (SCHEDULING_PAGES, decision 0051); the 404 page while scheduling is off',
  'GET /for-your-site':
    'where "Visitor sign-in by Entrisa" leads (NOINDEX_PAGES, decision 0097): noindex, in no list',
};

let db: Database;
let app: FastifyInstance;
const pages = new Map<string, string>();
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', publicUrl: APP, webRoot: WEB_PUBLIC });
  for (const { path } of PUBLIC_PAGES) {
    const res = await app.inject({ method: 'GET', url: path, headers: { host: 'entrisa.test' } });
    pages.set(path, res.body);
  }
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: 'entrisa.test' } });
const page = (path: string) => pages.get(path) ?? '';
const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
const text = (html: string) =>
  decode(html.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
const head = (html: string) => /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? '';
const meta = (html: string, key: string) =>
  new RegExp(`<meta (?:property|name)="${key.replace(/[.:]/g, '\\$&')}" content="([^"]*)">`).exec(
    head(html),
  )?.[1];

type Node = Record<string, unknown> & { '@type'?: string; '@id'?: string };
const jsonLd = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (m) => JSON.parse(m[1] ?? '') as { '@context'?: string; '@graph'?: Node[] },
  );
/** Every key anywhere in a JSON value. */
const keysIn = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keysIn)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([k, v]) => [k, ...keysIn(v)])
      : [];

describe('the page registry', () => {
  it('has every public HTML page, and every row answers 200 with HTML', async () => {
    const concrete = (url: string) => url.replace(/:\w+/g, 'AAAAAAAAAAAAAAAAAAAAAAAA');
    const html: string[] = [];
    for (const r of app.routeTable) {
      if (r.method !== 'GET' || r.access !== 'public' || r.url === '/*') continue;
      const res = await get(concrete(r.url));
      if (String(res.headers['content-type']).startsWith('text/html')) html.push(`GET ${r.url}`);
    }
    const indexable = html.filter((route) => !(route in NOT_INDEXED));
    expect(indexable.sort()).toEqual(PUBLIC_PAGES.map((p) => `GET ${p.path}`).sort());
    // The exceptions are real routes, not leftovers.
    for (const route of Object.keys(NOT_INDEXED))
      expect(
        app.routeTable.some((r) => `${r.method} ${r.url}` === route),
        route,
      ).toBe(true);
    for (const { path } of PUBLIC_PAGES) {
      const res = await get(path);
      expect(res.statusCode, path).toBe(200);
      expect(res.headers['content-type'], path).toBe('text/html; charset=utf-8');
    }
  });

  it('lists each path once, as a path, with a link title and a well-formed lastmod', () => {
    expect(new Set(SITEMAP_PATHS).size).toBe(SITEMAP_PATHS.length);
    for (const row of PUBLIC_PAGES) {
      expect(row.path, row.path).toMatch(/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/);
      expect(row.title.trim(), row.path).not.toBe('');
      // Required (decision 0107): the sitemap never falls back to the deploy's date.
      expect(row.lastmod, row.path).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${row.lastmod}T00:00:00Z`).toISOString().slice(0, 10), row.path).toBe(
        row.lastmod,
      );
    }
  });
});

describe('every public page, for search results', () => {
  it('has a unique title of 60 characters or fewer ending " | Entrisa", a 70–160 character description, one h1, and its canonical address', () => {
    const titles = new Set<string>();
    for (const { path } of PUBLIC_PAGES) {
      const html = page(path);
      const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
      expect(title.length, `${path}: ${title}`).toBeLessThanOrEqual(60);
      expect(title, path).toMatch(/ \| Entrisa$/);
      titles.add(title);
      const description = decode(meta(html, 'description') ?? '');
      expect(description.length, `${path}: ${description}`).toBeGreaterThanOrEqual(70);
      expect(description.length, `${path}: ${description}`).toBeLessThanOrEqual(160);
      expect(html.match(/<h1[\s>]/g)?.length, `${path} h1s`).toBe(1);
      const canonicals = [...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)];
      expect(
        canonicals.map((m) => m[1]),
        path,
      ).toEqual([`${SITE}${path}`]);
      expect(meta(html, 'og:url'), path).toBe(`${SITE}${path}`);
    }
    expect(titles.size).toBe(PUBLIC_PAGES.length);
  });

  it('never says what the product cannot back up: every page, /llms.txt, every PDF and every /tools file', async () => {
    for (const { path } of PUBLIC_PAGES) expect(text(page(path)), path).not.toMatch(BANNED);
    expect((await get('/llms.txt')).body).not.toMatch(BANNED);
    // Every file the site serves under /tools and every PDF it serves anywhere.
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        return statSync(full).isDirectory() ? files(full) : [full];
      });
    const served = files(WEB_PUBLIC).map((full) => full.slice(WEB_PUBLIC.length));
    const pdfs = served.filter((f) => f.endsWith('.pdf'));
    expect(pdfs.length).toBeGreaterThanOrEqual(2);
    // And every PDF a public route makes, such as the sample audit packet (decision 0070).
    // A route that needs a token (an auditor's link, decision 0082) makes the
    // same packet from the same code and labels, which the sample already shows.
    const made = app.routeTable
      .filter(
        (r) =>
          r.access === 'public' &&
          r.method === 'GET' &&
          r.url.endsWith('.pdf') &&
          !r.url.includes('/:'),
      )
      .map((r) => r.url);
    expect(made.length).toBeGreaterThanOrEqual(2);
    const bytes = new Map<string, Buffer>(
      pdfs.map((file) => [file, readFileSync(join(WEB_PUBLIC, file))]),
    );
    for (const url of made) {
      const res = await get(url);
      // A renamed file's old address makes no PDF: it moves for good to one
      // the site still serves, which is read below.
      if (res.statusCode === 301) {
        expect(bytes.has(String(res.headers.location).replace(/^\//, '')), url).toBe(true);
        continue;
      }
      bytes.set(url, res.rawPayload);
    }
    for (const [file, data] of bytes) {
      const pdf = await getDocument({
        data: new Uint8Array(data),
        useSystemFonts: false,
      }).promise;
      let words = '';
      for (let n = 1; n <= pdf.numPages; n++) {
        const content = await (await pdf.getPage(n)).getTextContent();
        words += ` ${content.items.map((i) => ('str' in i ? i.str : '')).join(' ')}`;
      }
      expect(words.length, file).toBeGreaterThan(200);
      expect(words.replace(/\s+/g, ' '), file).not.toMatch(BANNED);
    }
    for (const file of served.filter(
      (f) => f.startsWith('tools/') && /\.(html?|txt|md|json|csv|svg)$/.test(f),
    ))
      expect(readFileSync(join(WEB_PUBLIC, file), 'utf8'), file).not.toMatch(BANNED);
    // And every Word file under /tools, by the words in its document (decision 0053).
    for (const file of served.filter((f) => f.startsWith('tools/') && f.endsWith('.docx'))) {
      const xml = strFromU8(
        unzipSync(readFileSync(join(WEB_PUBLIC, file)))['word/document.xml'] ?? new Uint8Array(),
      );
      const words = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('');
      expect(words.length, file).toBeGreaterThan(200);
      expect(words, file).not.toMatch(BANNED);
    }
  });
});

describe('structured data (JSON-LD)', () => {
  const graphs = () =>
    PUBLIC_PAGES.map(({ path }) => {
      const blocks = jsonLd(page(path));
      expect(blocks.length, `${path}: one JSON-LD block`).toBe(1);
      const [data] = blocks;
      expect(data?.['@context'], path).toBe('https://schema.org');
      return { path, graph: data?.['@graph'] ?? [] };
    });

  it('names the Organization on every page; inner pages add their WebPage and a Home > page breadcrumb that point at it', () => {
    const types: string[] = [];
    for (const { path, graph } of graphs()) {
      types.push(`${path}: ${graph.map((n) => n['@type']).join(', ')}`);
      const orgs = graph.filter((n) => n['@type'] === 'Organization');
      expect(
        orgs.map((n) => n['@id']),
        path,
      ).toEqual([`${SITE}/#organization`]);
      expect(orgs[0], path).toMatchObject({
        name: 'Clinker Software LLC',
        brand: { name: 'Entrisa' },
        url: SITE,
        email: 'hello@entrisa.com',
      });
      // Every @id reference names a node in the same graph.
      const ids = new Set(graph.map((n) => n['@id']));
      const refs = JSON.stringify(graph).match(/\{"@id":"[^"]+"\}/g) ?? [];
      for (const ref of refs)
        expect(ids.has((JSON.parse(ref) as Node)['@id']), `${path}: ${ref}`).toBe(true);
      if (path === '/') {
        expect(graph.map((n) => n['@type'])).toEqual([
          'Organization',
          'SoftwareApplication',
          'FAQPage',
        ]);
        continue;
      }
      // An About page's WebPage is an AboutPage about the Organization (decision 0107).
      const webPage = graph.find((n) => n['@type'] === 'WebPage' || n['@type'] === 'AboutPage');
      if (path === '/about')
        expect(webPage, path).toMatchObject({
          '@type': 'AboutPage',
          mainEntity: { '@id': `${SITE}/#organization` },
        });
      else expect(webPage?.['@type'], path).toBe('WebPage');
      expect(webPage, path).toMatchObject({
        url: `${SITE}${path}`,
        publisher: { '@id': `${SITE}/#organization` },
        breadcrumb: { '@id': `${SITE}${path}#breadcrumb` },
      });
      const lang = /<html lang="(en|es)">/.exec(page(path))?.[1] as 'en' | 'es';
      expect(lang, path).toBeDefined();
      expect(webPage?.inLanguage, path).toBe(lang);
      const crumbs = graph.find((n) => n['@type'] === 'BreadcrumbList');
      const title = PUBLIC_PAGES.find((p) => p.path === path)?.title;
      expect(crumbs, path).toMatchObject({
        '@id': `${SITE}${path}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            // "Home" in the page's own language (decision 0063).
            name: SITE_TEXT.home[lang],
            item: `${SITE}/`,
          },
          { '@type': 'ListItem', position: 2, name: title, item: `${SITE}${path}` },
        ],
      });
    }
    // Each page's @type list, for a reviewer: PRINT_JSONLD_TYPES=1 pnpm vitest run seo
    if (process.env.PRINT_JSONLD_TYPES)
      process.stdout.write(`JSON-LD @types per page:\n${types.join('\n')}\n`);
  });

  it('gives the Organization its verified listings as sameAs: the reviewed list, each https (decision 0107)', () => {
    // Typed out, so a listing added or removed is a change to this test too.
    const REVIEWED_SAME_AS = [
      'https://www.g2.com/products/entrisa/reviews',
      'https://www.capterra.com/p/10315570/Entrisa/',
      'https://www.softwareadvice.com/product/823107-Entrisa/',
    ];
    expect([...SAME_AS]).toEqual(REVIEWED_SAME_AS);
    for (const { path, graph } of graphs()) {
      const org = graph.find((n) => n['@type'] === 'Organization');
      expect(org?.sameAs, path).toEqual(REVIEWED_SAME_AS);
    }
    for (const url of SAME_AS) {
      expect(new URL(url).protocol, url).toBe('https:');
      expect(new URL(url).href, url).toBe(url);
    }
    // No profile that is not confirmed as Entrisa's.
    expect(SAME_AS.join(' ')).not.toMatch(
      /getapp|linkedin|crunchbase|producthunt|twitter\.com|\bx\.com|github|entrisa\.app/i,
    );
  });

  it('has no ratings or reviews anywhere, and nothing it cannot back up', () => {
    for (const { path, graph } of graphs()) {
      const keys = keysIn(graph).map((k) => k.toLowerCase());
      expect(keys, path).not.toContain('aggregaterating');
      expect(keys, path).not.toContain('review');
      expect(keys, path).not.toContain('reviews');
      expect(JSON.stringify(graph), path).not.toMatch(
        /"@type":"(?:Review|AggregateRating|Rating)"/,
      );
      expect(JSON.stringify(graph), path).not.toMatch(BANNED);
    }
  });

  it('answers each FAQ question with the words the page shows, and prices each offer at PRICES', () => {
    let questions = 0;
    let apps = 0;
    for (const { path, graph } of graphs()) {
      const html = page(path);
      const shown = new Map(
        [
          ...html.matchAll(
            /<details[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g,
          ),
        ].map((m) => [text(m[1] ?? ''), text(m[2] ?? '')]),
      );
      for (const faq of graph.filter((n) => n['@type'] === 'FAQPage')) {
        const entities = faq.mainEntity as { name: string; acceptedAnswer: { text: string } }[];
        expect(entities.length, path).toBeGreaterThan(0);
        for (const q of entities) {
          questions++;
          expect(shown.has(q.name), `${path}: "${q.name}" is shown`).toBe(true);
          expect(q.acceptedAnswer.text, `${path}: ${q.name}`).toBe(shown.get(q.name));
        }
      }
      for (const sw of graph.filter((n) => n['@type'] === 'SoftwareApplication')) {
        apps++;
        const offers = sw.offers as {
          price: string;
          priceCurrency: string;
          priceSpecification: { price: string; referenceQuantity: { unitText: string } };
        }[];
        expect(
          offers.map((o) => [o.price, o.priceCurrency, o.priceSpecification.price]),
          path,
        ).toEqual(PLANS.map((plan) => [String(PRICES[plan]), 'USD', String(PRICES[plan])]));
        for (const o of offers)
          expect(o.priceSpecification.referenceQuantity.unitText).toBe('location');
      }
    }
    expect(questions).toBeGreaterThanOrEqual(4);
    expect(apps).toBeGreaterThanOrEqual(1);
  });
});

describe('/sitemap.xml', () => {
  it('is a well-formed sitemap of registry pages on https://entrisa.com/, each once, each answering 200', async () => {
    const res = await get('/sitemap.xml');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/xml; charset=utf-8');
    // The whole document, nothing else: the declaration, the 0.9 urlset, and one
    // <url> per line with an escaped <loc> and a date.
    expect(res.body).toMatch(
      /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">\n(?: {2}<url><loc>[^<>&"']+<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod><\/url>\n)+<\/urlset>\n$/,
    );
    const locs = [...res.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1] ?? '');
    expect(new Set(locs).size).toBe(locs.length);
    for (const loc of locs) {
      expect(loc).toMatch(/^https:\/\/entrisa\.com\//);
      expect(SITEMAP_PATHS, loc).toContain(new URL(loc).pathname);
    }
    // Every registry page that answers is listed; one that does not, is not.
    const answering: string[] = [];
    for (const path of SITEMAP_PATHS)
      if ((await get(path)).statusCode === 200) answering.push(path);
    expect(locs).toEqual(answering.map((path) => `${SITE}${path}`));
    // Each URL carries its row's lastmod, the day its words last changed
    // (decision 0107), never the deploy's date; so they are not all one date.
    const listed = new Set(locs);
    const dates: string[] = [];
    for (const row of PUBLIC_PAGES) {
      if (!listed.has(`${SITE}${row.path}`)) continue;
      const lastmod = new RegExp(`<loc>${SITE}${row.path}</loc><lastmod>([^<]+)</lastmod>`).exec(
        res.body,
      )?.[1];
      expect(lastmod, row.path).toBe(row.lastmod);
      dates.push(lastmod ?? '');
    }
    expect(dates.length).toBe(locs.length);
    expect(new Set(dates).size, 'every URL has the same lastmod').toBeGreaterThan(1);
  });
});

describe('links', () => {
  it('every internal link and asset on every public page answers 200', async () => {
    const checked = new Map<string, number>();
    for (const { path } of PUBLIC_PAGES) {
      const html = page(path);
      const refs = [
        ...html.matchAll(/\s(?:href|src)="([^"]+)"/g),
        ...html.matchAll(/url\('?(\/[^')]+)/g),
      ]
        .map((m) => decode(m[1] ?? ''))
        .filter((ref) => ref.startsWith('/') && !ref.startsWith('//'))
        .map((ref) => ref.replace(/#.*$/, '') || '/');
      expect(refs.length, path).toBeGreaterThan(5);
      for (const ref of refs) {
        if (!checked.has(ref)) checked.set(ref, (await get(ref)).statusCode);
        expect(checked.get(ref), `${path} → ${ref}`).toBe(200);
      }
    }
    // The footer's Product links are among them, on every page.
    for (const row of PUBLIC_PAGES.filter((p) => p.footer)) expect(checked.get(row.path)).toBe(200);
  });

  it('every in-page #anchor lands on an id of the page it points to', async () => {
    for (const { path } of PUBLIC_PAGES) {
      for (const [, target = '', id = ''] of page(path).matchAll(/href="(\/[^"#]*)?#([\w-]+)"/g)) {
        const html =
          target && target !== path ? (pages.get(target) ?? (await get(target)).body) : page(path);
        expect(html, `${path} → ${target}#${id}`).toContain(`id="${id}"`);
      }
    }
  });
});

describe('the footer', () => {
  const footnav = (html: string) => /<div class="footnav">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';

  it('links the registry’s footer pages under their groups, a labelled nav each, only the groups that have pages, above the legal links', () => {
    // The footer's groups, in order; help sits with Product.
    const GROUPS: [string, string[]][] = [
      ['Product', ['product', 'help']],
      ['Solutions', ['solutions']],
      ['Compare', ['compare']],
      ['Free tools', ['tools']],
    ];
    const expected = new Map(
      GROUPS.map(([label, groups]): [string, string[]] => [
        label,
        groups.flatMap((g) =>
          PUBLIC_PAGES.filter((p) => p.footer && p.group === g).map((p) => p.path),
        ),
      ]).filter(([, paths]) => paths.length > 0),
    );
    for (const { path } of PUBLIC_PAGES) {
      const html = page(path);
      const navs = [...footnav(html).matchAll(/<nav aria-label="([^"]+)">([\s\S]*?)<\/nav>/g)];
      expect(
        navs.map((m) => m[1]),
        path,
      ).toEqual([...expected.keys()]);
      for (const [, label = '', body = ''] of navs) {
        expect(
          [...body.matchAll(/href="([^"]+)"/g)].map((m) => m[1]),
          `${path} ${label}`,
        ).toEqual(expected.get(label));
      }
      expect(html.indexOf('<div class="footnav">'), path).toBeLessThan(
        html.indexOf('<nav aria-label="Legal">'),
      );
      expect(html.indexOf('<div class="footnav">'), path).toBeGreaterThan(
        html.indexOf('<div class="foot">'),
      );
    }
    // Today: Quickstart, Security, Support, Plain terms; then the solution pages (decision 0051),
    // the comparison pages (decision 0052), the cost guide (0063) and the
    // feature comparison (0066), and the free tools (decision 0053).
    expect([...footnav(page('/')).matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      '/quickstart',
      '/security',
      '/about',
      '/support',
      '/plain-terms',
      '/food-plant-visitor-sign-in',
      '/visitor-management-for-manufacturing',
      '/contractor-sign-in',
      '/warehouse-driver-check-in',
      '/digital-visitor-log',
      '/contractor-coi-tracking',
      '/emergency-roll-call',
      '/envoy-alternative',
      '/swipedon-alternative',
      '/greetly-alternative',
      '/ilobby-alternative',
      '/visitor-management-software-cost',
      '/compare',
      '/visitor-sign-in-sheet',
      '/visitor-policy-template',
      '/visitor-health-questionnaire',
      '/qr-sign-in-poster',
    ]);
  });

  it('makes every footer link a target at least 24 px tall', () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(page('/'))?.[1] ?? '';
    const rule = /\.footnav a\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('display:inline-flex');
    expect(Number(/min-height:(\d+)px/.exec(rule)?.[1])).toBeGreaterThanOrEqual(24);
  });

  it('shows no guides row on the front page, nor its rules: the dark footer lists those pages', () => {
    const home = page('/');
    expect(home).not.toContain('class="guides-row"');
    expect(home).not.toContain('.guides-row');
    expect(home).not.toContain(SITE_TEXT.guidesRow.en);
    // Every page the row listed is in the footer instead.
    const links = [...footnav(home).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    for (const row of PUBLIC_PAGES.filter((p) => p.group === 'tools' || p.group === 'solutions'))
      expect(links, row.path).toContain(row.path);
  });

  it('keeps every new footer and guides-row line in English and Spanish', () => {
    for (const [key, pair] of Object.entries(SITE_TEXT)) {
      expect(pair.en.trim(), key).not.toBe('');
      expect(pair.es.trim(), key).not.toBe('');
      expect(pair.es, key).not.toBe(pair.en);
    }
  });

  it('grows with the registry: a group shows once it has a footer row, and the guides row lists tools and solutions', () => {
    const rows: PublicPage[] = [
      ...PUBLIC_PAGES,
      {
        path: '/tools/badge-maker',
        title: 'Badge maker',
        group: 'tools',
        footer: true,
        lastmod: '2026-12-19',
      },
      {
        path: '/food-plants',
        title: 'Food plants',
        group: 'solutions',
        footer: true,
        lastmod: '2026-12-19',
      },
      {
        path: '/vs-paper',
        title: 'Entrisa vs paper',
        group: 'compare',
        footer: false,
        lastmod: '2026-12-19',
      },
    ];
    const nav = footerNav(false, rows);
    expect([...nav.matchAll(/<nav aria-label="([^"]+)">/g)].map((m) => m[1])).toEqual([
      'Product',
      'Solutions',
      'Compare',
      'Free tools',
    ]);
    expect(nav).toContain('<a href="/tools/badge-maker">Badge maker</a>');
    expect(nav).not.toContain('/vs-paper');
    expect(footerNav(true, rows)).toMatch(/<nav aria-label="Product">.*?<li><a href="\/try">/);
    const row = guidesRow(rows);
    // The registry's own tools and solutions rows come first, in its order.
    expect([...row.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(
      rows.filter((p) => p.group === 'tools' || p.group === 'solutions').map((p) => p.path),
    );
    expect(row).toContain('href="/tools/badge-maker"');
    expect(row).toContain('href="/food-plants"');
    expect(row.match(/<h2[ >]/g)).toHaveLength(1);
    expect(
      guidesRow(PUBLIC_PAGES.filter((p) => p.group !== 'tools' && p.group !== 'solutions')),
    ).toBe('');
  });
});
