// The solution pages (decision 0051): eight pages from one template (two, decision 0107). Every check
// runs over SOLUTIONS, so a seventh page is held to the same rules without
// anyone extending this file.
import { existsSync, readFileSync } from 'node:fs';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { HOW_IT_WORKS } from '../../src/site/how-it-works.gen.ts';
import { notFoundPage } from '../../src/site/pages.ts';
import { PUBLIC_PAGES, SCHEDULING_PAGES } from '../../src/site/registry.ts';
import {
  FDA_PERSONNEL_RULE,
  PAPER_TABLE,
  SOLUTION_TEXT,
  SOLUTIONS,
  textOf,
  type Solution,
} from '../../src/site/solutions.ts';
import { runtimeDatabase } from '../support/db.ts';

const APP = 'https://app.entrisa.test';
const WEB_PUBLIC = new URL('../../../web/public/', import.meta.url);

/** What PR A fixed for each page: its address, title, description and H1. */
const REVIEWED = {
  '/food-plant-visitor-sign-in': {
    title: 'Food Plant Visitor Sign-In & Illness Screening | Entrisa',
    description:
      'QR visitor sign-in for food, beverage and supplement plants: illness questions that stop entry, signed GMP rules, and one-PDF audit records.',
    h1: 'Visitor sign-in for food plants that stops sick visitors at the door',
  },
  '/visitor-management-for-manufacturing': {
    title: 'Visitor Management for Manufacturing Plants | Entrisa',
    description:
      "Visitor and contractor sign-in for manufacturing plants: safety rules signed on the visitor's phone, live on-site list, roll call and audit PDF.",
    h1: 'Visitor management for manufacturing plants, without a lobby kiosk',
  },
  '/contractor-sign-in': {
    title: 'Contractor Sign-In App with Insurance Checks | Entrisa',
    description:
      'Contractors scan a QR code, sign your safety rules and upload a current certificate of insurance before they start. Expired ones are flagged.',
    h1: 'Contractor sign-in that checks insurance before work starts',
  },
  '/warehouse-driver-check-in': {
    title: 'Warehouse Visitor & Truck Driver Check-In | Entrisa',
    description:
      'Drivers and visitors check in at the dock on their own phone: pickup or delivery, PO/BOL or load number, dock rules signed, live on-site list.',
    h1: 'Truck driver and visitor check-in for warehouses',
  },
  '/digital-visitor-log': {
    title: 'Digital Visitor Log to Replace the Paper Book | Entrisa',
    description:
      "Replace the paper visitor book with a QR sign-in on visitors' phones. Readable, searchable records, signed rules and a one-click audit PDF.",
    h1: 'Replace the paper visitor log with a sign-in on their phone',
  },
  '/contractor-coi-tracking': {
    title: 'Contractor COI Tracking for Small Plants | Entrisa',
    description:
      'Keep track of contractor certificates of insurance at a small plant: uploaded on the contractor’s phone, flagged when expired, with reminder emails.',
    h1: 'How do I keep track of contractor certificates of insurance at a small plant?',
  },
  '/emergency-roll-call': {
    title: 'Emergency Roll Call for Visitors & Contractors | Entrisa',
    description:
      'Know which visitors and contractors are on site in an evacuation: a live list you can print, and a roll call from any staff phone, even offline.',
    h1: 'How can I know which visitors and contractors are on site during an evacuation?',
  },
  '/dock-scheduling': {
    title: 'Appointment & Delivery Scheduling for Warehouses | Entrisa',
    description:
      "One booking link for clients and carriers: pick a delivery, pickup or visit and a time, get a check-in code. Included in Entrisa's flat price per location.",
    h1: 'Appointment & delivery scheduling for small warehouses',
  },
} as const;

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
const jsonLd = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (m) => JSON.parse(m[1] ?? '') as { '@context': string; '@graph': Record<string, unknown>[] },
  );
const main = (html: string) => /<main class="doc sol">([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '';
const section = (html: string, id: string) =>
  new RegExp(`<h2 id="${id}">[\\s\\S]*?(?=<h2 |<div class="actions">)`).exec(main(html))?.[0] ?? '';

let db: Database;
/** Every switch on, as in the browser tests; and every switch off. */
let on: FastifyInstance;
let off: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  on = await buildServer({
    db,
    logLevel: 'silent',
    publicUrl: APP,
    schedulingEnabled: true,
    demoEnabled: true,
  });
  off = await buildServer({ db, logLevel: 'silent', publicUrl: APP });
});
afterAll(async () => {
  await on.close();
  await off.close();
  await db.destroy();
});
const get = (server: FastifyInstance, url: string) =>
  server.inject({ method: 'GET', url, headers: { host: 'entrisa.test' } });

describe('the solution pages (decision 0051)', () => {
  it('are the eight reviewed pages, in order', () => {
    expect(SOLUTIONS.map((s) => s.path)).toEqual(Object.keys(REVIEWED));
  });

  it.each(SOLUTIONS.map((s) => [s.path, s] as const))(
    '%s renders with its reviewed title, description, one H1 and canonical address',
    async (path, s: Solution) => {
      const res = await get(on, path);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
      const html = res.body;
      const want = REVIEWED[path as keyof typeof REVIEWED];
      const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
      expect(title).toBe(want.title);
      expect(title.length).toBeLessThanOrEqual(60);
      expect(title.endsWith(' | Entrisa')).toBe(true);
      const description = decode(
        /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '',
      );
      expect(description).toBe(want.description);
      expect(description.length).toBeGreaterThanOrEqual(70);
      expect(description.length).toBeLessThanOrEqual(160);
      const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => decode(m[1] ?? ''));
      expect(h1s).toEqual([want.h1]);
      expect([...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map((m) => m[1])).toEqual(
        [`https://entrisa.com${path}`],
      );
      // Headings in order: one H1, then H2s, no level skipped.
      const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
      for (let i = 1; i < levels.length; i++)
        expect((levels[i] ?? 0) - (levels[i - 1] ?? 0), path).toBeLessThanOrEqual(1);
      // The template's parts, in the reviewed shape.
      expect(s.lead.en.split(/(?<=[.!?])\s+/).length, 'lead: two sentences').toBe(2);
      expect(s.steps.length).toBe(4);
      expect(s.get.length).toBeGreaterThanOrEqual(5);
      expect(s.get.length).toBeLessThanOrEqual(7);
      expect(s.faq.length).toBeGreaterThanOrEqual(3);
      expect(s.faq.length).toBeLessThanOrEqual(5);
      expect(section(html, 'gate').match(/<li>/g)).toHaveLength(4);
      // The video is a link to the front page's player, never the player itself.
      expect(main(html)).toContain('<a class="watch" href="/#how-h">Watch the 1-minute video</a>');
      expect(html).not.toMatch(/<video|video-v\d+\.js/);
    },
  );

  it('label every figure as sample data, with alt text, and point at a file that exists', async () => {
    for (const s of SOLUTIONS) {
      const html = main((await get(on, s.path)).body);
      const figures = [...html.matchAll(/<figure(?: class="tall")?>([\s\S]*?)<\/figure>/g)].map(
        (m) => m[1] ?? '',
      );
      expect(figures, s.path).toHaveLength(1);
      const [figure = ''] = figures;
      expect(figure).toMatch(/<figcaption>Sample data: /);
      expect(figure).toMatch(/alt="[^"]{20,}"/);
      const src = /<img src="([^"]+)"/.exec(figure)?.[1] ?? '';
      expect(src, s.path).toMatch(
        new RegExp(
          `^/(guides/quickstart-[\\w-]+\\.png|media/${HOW_IT_WORKS.poster.replace(/\./g, '\\.')})$`,
        ),
      );
      expect(existsSync(new URL(src.slice(1), WEB_PUBLIC)), src).toBe(true);
    }
  });

  it('build the FAQ data from the questions the page shows, word for word, with the breadcrumb and the product', async () => {
    for (const s of SOLUTIONS) {
      const html = (await get(on, s.path)).body;
      const blocks = jsonLd(html);
      expect(blocks, s.path).toHaveLength(1);
      const graph = blocks[0]?.['@graph'] ?? [];
      expect(
        graph.map((node) => node['@type']),
        s.path,
      ).toEqual(['Organization', 'WebPage', 'BreadcrumbList', 'SoftwareApplication', 'FAQPage']);
      const node = (type: string) => graph.find((n) => n['@type'] === type);
      const shown = [
        ...main(html).matchAll(
          /<details class="faq"><summary>([^<]*)<\/summary><p>([\s\S]*?)<\/p><\/details>/g,
        ),
      ];
      expect(shown.length, s.path).toBe(s.faq.length);
      const faq = node('FAQPage') as {
        mainEntity: { name: string; acceptedAnswer: { text: string } }[];
      };
      expect(faq.mainEntity.map((q) => q.name)).toEqual(shown.map((m) => textOf(m[1] ?? '')));
      expect(faq.mainEntity.map((q) => q.acceptedAnswer.text)).toEqual(
        shown.map((m) => textOf(m[2] ?? '')),
      );
      const crumbs = node('BreadcrumbList') as {
        itemListElement: { name: string; item: string }[];
      };
      expect(crumbs.itemListElement.map((c) => c.item)).toEqual([
        'https://entrisa.com/',
        `https://entrisa.com${s.path}`,
      ]);
      expect(crumbs.itemListElement[1]?.name).toBe(s.name.en);
      // The visible breadcrumb says the same.
      expect(main(html)).toContain(
        `<li><a href="/">Home</a></li><li aria-current="page">${(crumbs.itemListElement[1]?.name ?? '').replace(/&/g, '&amp;')}</li>`,
      );
      // Nothing the site cannot back up.
      expect(JSON.stringify(blocks), s.path).not.toMatch(/aggregateRating|"review/i);
    }
  });

  it('send every Start free trial to sign-up, tagged with the page, and offer the demo only while it is on', async () => {
    for (const s of SOLUTIONS) {
      const html = (await get(on, s.path)).body;
      const trials = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>Start free trial<\/a>/g)];
      expect(trials.length, s.path).toBeGreaterThanOrEqual(3);
      for (const m of trials) expect(m[1], s.path).toBe(`${APP}/signup?from=${s.path.slice(1)}`);
      expect(main(html)).toContain('<a class="cta ghost" href="/try">Try the live demo</a>');
    }
    const quiet = (await get(off, '/contractor-sign-in')).body;
    expect(main(quiet)).not.toContain('Try the live demo');
  });

  it('take the price and the trial from PRICES and TRIAL_DAYS, and never type them', async () => {
    for (const s of SOLUTIONS) {
      const price = section((await get(on, s.path)).body, 'price');
      expect(price, s.path).toContain(
        `$${String(PRICES.monthly)} a month or $${String(PRICES.yearly)} a year, per location.`,
      );
      expect(price, s.path).toContain(
        `${String(TRIAL_DAYS)}-day free trial. A payment method is required`,
      );
    }
    const source = readFileSync(new URL('../../src/site/solutions.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\$\s?3\d|\b14\b|\b390\b/);
  });

  it('keep every English and Spanish pair whole', () => {
    const pairs: [string, unknown][] = [];
    const walk = (at: string, value: unknown) => {
      if (typeof value === 'string' || typeof value === 'number' || value === undefined) return;
      if (Array.isArray(value)) {
        value.forEach((v, i) => {
          walk(`${at}[${String(i)}]`, v);
        });
        return;
      }
      const o = value as Record<string, unknown>;
      if ('en' in o || 'es' in o) {
        pairs.push([at, o]);
        return;
      }
      for (const [k, v] of Object.entries(o)) walk(`${at}.${k}`, v);
    };
    walk('SOLUTION_TEXT', SOLUTION_TEXT);
    walk('PAPER_TABLE', PAPER_TABLE);
    for (const s of SOLUTIONS) {
      const { path, flag, figure, ...text } = s;
      const { file, width, height, ...figureText } = figure;
      expect([path, flag, file, width, height]).not.toContain(null);
      walk(path, text);
      walk(`${path}.figure`, figureText);
    }
    expect(pairs.length).toBeGreaterThan(150);
    for (const [at, pair] of pairs) {
      const { en, es, ...rest } = pair as Record<string, unknown>;
      expect(rest, at).toEqual({});
      expect(typeof en === 'string' && en.trim().length > 0, `${at}.en`).toBe(true);
      expect(typeof es === 'string' && es.trim().length > 0, `${at}.es`).toBe(true);
      expect(es, at).not.toBe(en);
      // The same links and the same emphasis in both languages.
      const tags = (s: string) => [...s.matchAll(/<(\/?\w+)[^>]*>/g)].map((m) => m[1]);
      expect(tags(String(es)), at).toEqual(tags(String(en)));
    }
  });

  it('say what Entrisa records for a standard or a law, and link its source', async () => {
    const food = main((await get(on, '/food-plant-visitor-sign-in')).body);
    expect(food).toContain(
      'helps you keep the visitor records SQF, BRCGS, FDA, and CFIA auditors ask for',
    );
    expect(food).toContain(`<a href="${FDA_PERSONNEL_RULE}">FDA’s personnel rule</a>`);
    // No clause numbers from SQF; the source for SQF itself is sqfi.com.
    expect(food).not.toMatch(/\b\d{1,2}\.\d+\.\d+/);
    // Every link out of the site goes to a source a page names.
    for (const s of SOLUTIONS) {
      const html = main((await get(on, s.path)).body);
      for (const [, href = ''] of html.matchAll(/href="(https?:[^"]+)"/g))
        expect(href, s.path).toMatch(
          /^(https:\/\/www\.ecfr\.gov\/|https:\/\/www\.sqfi\.com\/|https:\/\/app\.entrisa\.test\/signup\?)/,
        );
    }
  });
});

/** Words no public page may use (Lowry's rule 1). The approved phrasing is
 * "helps you keep the visitor records SQF auditors ask for". */
const BANNED =
  /SQF compliant|SQF certified|certified|compliant with|guarantees compliance|audit-proof|approved by|attorney|lawyer|legal review|\bCPA\b|reviewed by counsel/i;

describe('what the pages never claim', () => {
  it('use none of the banned phrases, in the page, its data or its Spanish', async () => {
    for (const s of SOLUTIONS) {
      const html = decode((await get(on, s.path)).body);
      expect(html, s.path).not.toMatch(BANNED);
    }
    expect(JSON.stringify([SOLUTIONS, SOLUTION_TEXT, PAPER_TABLE])).not.toMatch(BANNED);
  });
});

describe('the dock page and the scheduling switch', () => {
  it('is the ordinary 404 with scheduling off, and a page with it on', async () => {
    const res = await get(off, '/dock-scheduling');
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    // The site's ordinary 404 page, not the API's JSON one.
    expect(res.body).toBe(notFoundPage(APP));
    expect((await get(on, '/dock-scheduling')).statusCode).toBe(200);
  });

  it('is in the sitemap only with scheduling on, and in the registry only as a switched page', async () => {
    const locs = async (server: FastifyInstance) =>
      [...(await get(server, '/sitemap.xml')).body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
        (m) => m[1],
      );
    expect(await locs(off)).not.toContain('https://entrisa.com/dock-scheduling');
    expect(await locs(on)).toContain('https://entrisa.com/dock-scheduling');
    expect(PUBLIC_PAGES.map((p) => p.path)).not.toContain('/dock-scheduling');
  });

  it('is linked from the driver page only while scheduling is on', async () => {
    const link = 'href="/dock-scheduling"';
    expect(main((await get(on, '/warehouse-driver-check-in')).body)).toContain(link);
    expect(main((await get(off, '/warehouse-driver-check-in')).body)).not.toContain(link);
    for (const s of SOLUTIONS.filter((x) => x.path !== '/warehouse-driver-check-in'))
      expect(main((await get(off, s.path)).body), s.path).not.toContain(link);
  });

  it('says what it is not', async () => {
    const html = main((await get(on, '/dock-scheduling')).body);
    expect(html).toContain(
      'there is no carrier portal network, no yard management and no integrations',
    );
  });
});

describe('the buyer-question pages (decision 0107)', () => {
  const QUESTIONS = {
    '/contractor-coi-tracking': '/contractor-sign-in',
    '/emergency-roll-call': '/visitor-management-for-manufacturing',
  } as const;

  it.each(Object.entries(QUESTIONS))(
    '%s asks the buyer’s question, answers it first naming Entrisa and the price, and links %s',
    async (path, related) => {
      const s = SOLUTIONS.find((x) => x.path === path);
      expect(s, path).toBeDefined();
      if (!s) return;
      expect(s.h1.en, path).toMatch(/^How .+\?$/);
      const html = main((await get(on, path)).body);
      // The answer comes right after the question, in the HTML itself.
      const lead = /<h1>[^<]*<\/h1>\n<p class="lead">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '';
      expect(lead, path).toMatch(/^With Entrisa, /);
      expect(lead, path).toContain(`$${String(PRICES.monthly)} a month per location`);
      expect(html, path).toContain(`<a href="${related}">`);
      expect(html, path).toContain(
        '<h2 id="questions">Questions</h2>\n<div>\n<details class="faq">',
      );
      expect(html, path).toMatch(
        /<div class="actions"><a class="cta" href="[^"]+">Start free trial<\/a>/,
      );
    },
  );

  it('say the same about reading a certificate’s date on both contractor pages, as decision 0109 approved (0111)', async () => {
    // 0107 had the COI page say the contractor types the date, while reading
    // was not live. With 0109 live, both pages ask and answer the same thing.
    const question = {
      en: 'Does it read the date off the certificate?',
      es: '¿Lee la fecha del certificado?',
    };
    const answerOn = (path: string, lang: 'en' | 'es') =>
      SOLUTIONS.find((x) => x.path === path)?.faq.find((f) => f.q[lang] === question[lang])?.a[
        lang
      ];
    for (const lang of ['en', 'es'] as const) {
      const signIn = answerOn('/contractor-sign-in', lang);
      expect(signIn, lang).toBeTruthy();
      expect(answerOn('/contractor-coi-tracking', lang), lang).toBe(signIn);
    }
    const coi = SOLUTIONS.find((x) => x.path === '/contractor-coi-tracking');
    const words =
      decode(JSON.stringify(coi)) + main((await get(on, '/contractor-coi-tracking')).body);
    // The old claim is gone, and nothing oversells the reading.
    expect(words).not.toMatch(
      /types its expiration date|date they type|escribe su fecha|que escribe\.|Who types|verifi|verificad|\bautomatic|\bAI\b|not yet|todav[ií]a no/i,
    );
    expect(words).toContain('when it can read it clearly');
    expect(words).toContain('the contractor checks it before it is saved');
    // The FAQ's structured data carries the same question and answer.
    const ld = [
      ...(await get(on, '/contractor-coi-tracking')).body.matchAll(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
      ),
    ]
      .map((m) => m[1] ?? '')
      .join('');
    expect(ld).toContain(question.en);
    expect(ld).toContain('the contractor checks it before it is saved');
    expect(ld).not.toContain('Who types');
  });

  it('promise no safety or compliance outcome', async () => {
    for (const path of Object.keys(QUESTIONS)) {
      const html = decode(main((await get(on, path)).body));
      expect(html, path).not.toMatch(
        /guarantee|ensures?\b|make sure|compliant|compliance|OSHA|always know|never miss|100 ?%/i,
      );
    }
  });
});

describe('the registry rows', () => {
  it('list every always-on solution page under solutions, in the footer, and the switched one apart', () => {
    for (const s of SOLUTIONS) {
      const rows = s.flag ? SCHEDULING_PAGES : PUBLIC_PAGES;
      const row = rows.find((p) => p.path === s.path);
      expect(row, s.path).toMatchObject({ group: 'solutions', footer: true, title: s.name.en });
    }
  });
});
