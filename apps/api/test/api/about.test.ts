// /about (decision 0107): the company's facts, each from its constant, and a
// plain line saying which Entrisa this is. The search basics every page shares
// (title, description, one h1, canonical, JSON-LD) are checked for it by
// seo.test.ts, as for every registry page.
import { readFileSync } from 'node:fs';
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { ABOUT_PATH, ABOUT_TEXT } from '../../src/site/about.ts';
import { PUBLIC_PAGES } from '../../src/site/registry.ts';
import { runtimeDatabase } from '../support/db.ts';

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
const main = (html: string) => /<main class="doc about">([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '';

let db: Database;
let app: FastifyInstance;
let html = '';
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', publicUrl: 'https://app.entrisa.test' });
  const res = await app.inject({
    method: 'GET',
    url: ABOUT_PATH,
    headers: { host: 'entrisa.test' },
  });
  expect(res.statusCode).toBe(200);
  html = res.body;
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

describe('/about (decision 0107)', () => {
  it('is a registry page in the footer, with a summary for /llms.txt', () => {
    expect(PUBLIC_PAGES.find((p) => p.path === ABOUT_PATH)).toMatchObject({
      group: 'product',
      footer: true,
      summary: expect.stringMatching(/\S/) as unknown,
    });
  });

  it('says what Entrisa is, what it includes, its price and who makes it, from the constants, without JavaScript', () => {
    const words = text(main(html));
    expect(words).toContain(
      'Entrisa is visitor, contractor and driver sign-in for small food, supplement and manufacturing plants and warehouses. Visitors scan a QR code and sign in on their own phone, in English or Spanish.',
    );
    for (const thing of [
      'Screening questions',
      'Signed site rules',
      'Certificates of insurance',
      'Who is on site',
      'Evacuation roll call',
      'The audit PDF',
    ])
      expect(words, thing).toContain(thing);
    expect(words).toContain(
      `$${String(PRICES.monthly)} per location per month, or $${String(PRICES.yearly)} per location per year.`,
    );
    expect(words).toContain(
      `${String(TRIAL_DAYS)}-day free trial. A payment method is required to start it.`,
    );
    expect(words).toContain(`${COMPANY.legalName}, ${COMPANY.mailingAddress}`);
    expect(main(html)).toContain(`<a href="mailto:${COMPANY.email}">${COMPANY.email}</a>`);
    // No price, trial length or address typed into the source: they come from the constants.
    const source = readFileSync(new URL('../../src/site/about.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\$\s?\d|\b14\b|\b49\b|\b490\b|84111|Clinker|hello@/);
  });

  it('says plainly which Entrisa this is, names no one else and links nowhere else', () => {
    expect(text(main(html))).toContain(
      'Entrisa at entrisa.com is visitor and contractor sign-in software for plants and warehouses, made by Clinker Software LLC. It is not connected to the Entrisa ticket app for iPhone.',
    );
    expect(html).not.toMatch(/entrisa\.app/i);
    // Every link stays on the site, but the email address.
    for (const [, href = ''] of main(html).matchAll(/href="([^"]+)"/g))
      expect(href).toMatch(/^(\/|mailto:)/);
  });

  it('links pricing, every solution page and Support', () => {
    const hrefs = [...main(html).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toContain('/#pricing');
    expect(hrefs).toContain('/support');
    for (const p of PUBLIC_PAGES.filter((row) => row.group === 'solutions'))
      expect(hrefs, p.path).toContain(p.path);
  });

  it('is an AboutPage whose main entity is the Organization', () => {
    const data = JSON.parse(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}',
    ) as { '@graph': Record<string, unknown>[] };
    const page = data['@graph'].find((n) => n['@type'] === 'AboutPage');
    expect(page).toMatchObject({
      url: `https://entrisa.com${ABOUT_PATH}`,
      mainEntity: { '@id': 'https://entrisa.com/#organization' },
    });
    expect(data['@graph'].filter((n) => n['@type'] === 'WebPage')).toEqual([]);
  });

  it('keeps every English and Spanish pair whole, with the same tags', () => {
    const pairs = Object.entries(ABOUT_TEXT).flatMap(([key, value]) =>
      Array.isArray(value)
        ? (value as { en: string; es: string }[]).map(
            (p, i) => [`${key}[${String(i)}]`, p] as const,
          )
        : [[key, value as { en: string; es: string }] as const],
    );
    expect(pairs.length).toBeGreaterThan(15);
    const tags = (s: string) => [...s.matchAll(/<(\/?\w+)[^>]*>/g)].map((m) => m[1]);
    for (const [key, { en, es }] of pairs) {
      expect(en.trim(), key).not.toBe('');
      expect(es.trim(), key).not.toBe('');
      expect(es, key).not.toBe(en);
      expect(tags(es), key).toEqual(tags(en));
    }
  });
});
