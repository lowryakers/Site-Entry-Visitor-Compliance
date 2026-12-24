// Delivery scheduling on the public site (decision 0047), both ways round.
// Off: the front page and /llms.txt are byte for byte main's output from before
// the change (saved copies in fixtures/, made from main, not from this code),
// and no new line shows on any page. On: every new line is on the page, every
// line has its Spanish, and the switched page is linked and in the sitemap.
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { DELIVERY_TEXT, DOCK_PAGE } from '../../src/site/delivery.ts';
import { PRICING_TEXT } from '../../src/site/pricing.ts';
import { PUBLIC_PAGES, SCHEDULING_PAGES } from '../../src/site/registry.ts';
import { BANNED } from '../support/banned-phrases.ts';
import { runtimeDatabase } from '../support/db.ts';
import { reviewedParts } from './fixtures/extract-reviewed.ts';

const APP = 'https://app.entrisa.test';
const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
/** A line as the page's HTML has it: "&" as "&amp;". */
const asHtml = (text: string) => text.replace(/&/g, '&amp;');
/** Lines that go on the front page; the /llms.txt line goes there instead. */
const PAGE_KEYS = (Object.keys(DELIVERY_TEXT) as (keyof typeof DELIVERY_TEXT)[]).filter(
  (key) => key !== 'llms',
);

let db: Database;
let off: FastifyInstance;
let on: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  off = await buildServer({ db, logLevel: 'silent', publicUrl: APP });
  on = await buildServer({ db, logLevel: 'silent', publicUrl: APP, schedulingEnabled: true });
});
afterAll(async () => {
  await off.close();
  await on.close();
  await db.destroy();
});

const get = async (app: FastifyInstance, url: string) => {
  const res = await app.inject({ method: 'GET', url, headers: { host: 'entrisa.test' } });
  return { status: res.statusCode, body: res.body };
};
/** The links of a page's footer Solutions group, in order. */
const solutionsLinks = (html: string) =>
  [
    ...(/<nav aria-label="Solutions">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '').matchAll(
      /href="([^"]+)"/g,
    ),
  ].map((m) => m[1]);
const faqData = (html: string) => {
  const graph = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1] ?? '{}') as { '@graph'?: { '@type': string }[] })
    .flatMap((block) => block['@graph'] ?? []);
  const faq = graph.find((node) => node['@type'] === 'FAQPage') as
    { mainEntity: { name: string; acceptedAnswer: { text: string } }[] } | undefined;
  return faq?.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]) ?? [];
};

describe('delivery scheduling, switched off', () => {
  it('serves the front page byte for byte as main did', async () => {
    const home = await get(off, '/');
    expect(home.status).toBe(200);
    expect(home.body).toBe(fixture('home-scheduling-off.html'));
  });

  it('serves /llms.txt byte for byte as main did', async () => {
    expect((await get(off, '/llms.txt')).body).toBe(fixture('llms-scheduling-off.txt'));
  });

  it('shows none of the new lines, in either language, on any public page or /llms.txt', async () => {
    const bodies = [
      ...(await Promise.all(
        PUBLIC_PAGES.map(async (p) => [p.path, (await get(off, p.path)).body]),
      )),
      ['/llms.txt', (await get(off, '/llms.txt')).body],
    ];
    for (const [path, body] of bodies) {
      for (const [key, text] of Object.entries(DELIVERY_TEXT)) {
        expect(body, `${String(path)} ${key}`).not.toContain(text.en);
        expect(body, `${String(path)} ${key}`).not.toContain(text.es);
      }
    }
    expect((await get(off, '/')).body).not.toContain(`href="${DOCK_PAGE}"`);
  });

  it('keeps the dock page out of every public page’s footer', async () => {
    for (const p of PUBLIC_PAGES) {
      const solutions = solutionsLinks((await get(off, p.path)).body);
      expect(solutions, p.path).toEqual(
        PUBLIC_PAGES.filter((r) => r.footer && r.group === 'solutions').map((r) => r.path),
      );
      expect(solutions, p.path).not.toContain(DOCK_PAGE);
    }
  });

  it('keeps the dock page out of the sitemap and serves it as not found', async () => {
    const sitemap = (await get(off, '/sitemap.xml')).body;
    for (const page of SCHEDULING_PAGES) {
      expect(sitemap).not.toContain(`${page.path}<`);
      expect((await get(off, page.path)).status).toBe(404);
    }
  });
});

describe('delivery scheduling, switched on', () => {
  it('shows every new front-page line in English, each once', async () => {
    const home = (await get(on, '/')).body;
    // Visible once in <main>; the FAQ data repeats the question, checked
    // below, and the footer's link to the page has the heading's words.
    const visible = home.replace(/<script\b[\s\S]*?<\/script>/g, '');
    const inMain = /<main>[\s\S]*<\/main>/.exec(visible)?.[0] ?? '';
    // The Included item has the section heading's words, so it is counted
    // inside the Included list, and every other line on the page without it.
    const list = /<ul class="incl">[\s\S]*?<\/ul>/.exec(inMain)?.[0] ?? '';
    const rest = inMain.replace(list, '');
    for (const key of PAGE_KEYS) {
      const scope = key === 'included' ? list : rest;
      expect(scope.split(asHtml(DELIVERY_TEXT[key].en)).length - 1, key).toBe(1);
    }
    const main = visible.slice(visible.indexOf('<main>'));
    // In their places: nothing under the hero's lead (its line went with
    // decision 0115), the section after the video and before the industries,
    // in the Included list after "Pre-registration invites" and just before the
    // records line, which stays last, with the same tick as the rest, and the
    // question last in the FAQ.
    const order = [
      'id="hero-h"',
      'aria-labelledby="how-h"',
      'aria-labelledby="sched-h"',
      'aria-labelledby="who"',
      'class="price-grid"',
      '<ul class="incl">',
      'Pre-registration invites',
      `${asHtml(DELIVERY_TEXT.included.en)}</li>`,
      `${asHtml(PRICING_TEXT.included.en.at(-1) ?? '')}</li></ul>`,
      'class="price-note"',
      DELIVERY_TEXT.faqQuestion.en,
      'aria-labelledby="refunds"',
    ].map((marker) => main.indexOf(marker));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const items = [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1] ?? '');
    expect(items.at(-2)).toMatch(
      new RegExp(`^<svg[\\s\\S]*</svg>${asHtml(DELIVERY_TEXT.included.en)}$`),
    );
    expect(items.at(-2)?.replace(/<\/svg>.*$/, '')).toBe(items[0]?.replace(/<\/svg>.*$/, ''));
    expect(items.at(-1)).toMatch(/download your records after your plan ends$/);
    // No line under the hero's lead.
    expect(home).not.toContain('hero-sched');
    // The old line under the prices is gone, in either language.
    expect(home).not.toContain('price-incl');
    expect(home).not.toContain('Every plan includes');
    expect(home).not.toContain('Todos los planes');
  });

  it('keeps every line whole in Spanish, waiting for a Spanish front page', () => {
    for (const [key, text] of Object.entries(DELIVERY_TEXT)) {
      expect(text.en.trim(), key).not.toBe('');
      expect(text.es.trim(), key).not.toBe('');
      expect(text.es, key).not.toBe(text.en);
      // A number in one language is in the other: 14 days, 30 minutes.
      expect(text.es.match(/\d+/g) ?? [], key).toEqual(text.en.match(/\d+/g) ?? []);
    }
  });

  it('changes nothing else: the hero headline and button, and the reviewed parts, are as with it off', async () => {
    const home = (await get(on, '/')).body;
    const before = (await get(off, '/')).body;
    expect(reviewedParts(home)).toBe(reviewedParts(before));
    const hero = /<h1 id="hero-h"[\s\S]*?<\/h1>|<a class="btn primary" href="[^"]+\/signup">/g;
    expect(home.match(hero)).toEqual(before.match(hero));
  });

  it('asks the new question in the FAQ data with the same words it shows', async () => {
    const home = (await get(on, '/')).body;
    const shown = [
      ...home.matchAll(/<details class="faq"><summary>(.*?)<\/summary><p>(.*?)<\/p>/g),
    ].map((m) => [m[1], (m[2] ?? '').replace(/<[^>]+>/g, '')]);
    expect(faqData(home)).toEqual(shown);
    expect(shown.at(-1)).toEqual([DELIVERY_TEXT.faqQuestion.en, DELIVERY_TEXT.faqAnswer.en]);
    expect(faqData((await get(off, '/')).body)).toHaveLength(shown.length - 1);
  });

  it('links the section to the dock page, which answers, and lists the page in the sitemap and /llms.txt', async () => {
    const home = (await get(on, '/')).body;
    const section = /<section class="sec tight sched"[\s\S]*?<\/section>/.exec(home)?.[0] ?? '';
    expect(section).toContain(`<a class="btn ghost" href="${DOCK_PAGE}">`);
    expect(SCHEDULING_PAGES.map((p) => p.path)).toContain(DOCK_PAGE);
    expect((await get(on, DOCK_PAGE)).status).toBe(200);
    const sitemap = (await get(on, '/sitemap.xml')).body;
    const llms = (await get(on, '/llms.txt')).body;
    for (const page of SCHEDULING_PAGES) {
      expect(sitemap).toContain(`<loc>https://entrisa.com${page.path}</loc>`);
      expect(llms).toContain(`(https://entrisa.com${page.path})`);
    }
    // The front page's guides row is gone (its pages are all in the footer).
    expect(home).not.toContain('guides-row');
    expect(llms.split(DELIVERY_TEXT.llms.en).length - 1).toBe(1);
  });

  it('ends every public page’s Solutions footer group with the dock page, after the others in their order', async () => {
    for (const p of [...PUBLIC_PAGES, ...SCHEDULING_PAGES]) {
      const solutions = solutionsLinks((await get(on, p.path)).body);
      expect(solutions, p.path).toEqual([
        ...PUBLIC_PAGES.filter((r) => r.footer && r.group === 'solutions').map((r) => r.path),
        ...SCHEDULING_PAGES.map((r) => r.path),
      ]);
    }
    // The site's own 404 page too.
    expect(solutionsLinks((await get(on, '/no-such-page')).body).at(-1)).toBe(DOCK_PAGE);
    expect(SCHEDULING_PAGES.map((r) => r.title)).toEqual(['Appointment & delivery scheduling']);
  });

  it('adds no script and claims nothing the product does not do', async () => {
    const home = (await get(on, '/')).body;
    const llms = (await get(on, '/llms.txt')).body;
    const scripts = (html: string) => html.match(/<script\b[^>]*>/g);
    expect(scripts(home)).toEqual(scripts((await get(off, '/')).body));
    for (const text of [home, llms, JSON.stringify(DELIVERY_TEXT)]) {
      expect(text).not.toMatch(BANNED);
      // No reminders, texts or integrations: decision 0047 lists them as later.
      expect(text).not.toMatch(/\breminder|\bSMS\b|text message|integrat|calendar feed|\.ics\b/i);
    }
  });
});
