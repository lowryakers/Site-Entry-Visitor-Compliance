import { readFileSync } from 'node:fs';
import { LEGAL_DOCUMENTS, LEGAL_VERSIONS } from '@app/shared/legal';
import { PRICES } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { legalSource } from '../../src/site/pages.ts';
import { runtimeDatabase } from '../support/db.ts';
import { reviewedParts } from './fixtures/extract-reviewed.ts';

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

const get = (url: string, host = 'entrisa.test') =>
  app.inject({ method: 'GET', url, headers: { host } });

describe('the front page', () => {
  it('shows what a payment processor checks: business name, prices, contact, refund terms', async () => {
    const res = await get('/');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    const html = res.body;
    // Business name and where it is.
    expect(html).toContain('Entrisa is a product of Clinker Software LLC, Vineyard, Utah');
    // Prices and the trial.
    expect(html).toContain('$39');
    expect(html).toContain('per location per month');
    expect(html).toContain('$390');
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
    // No script: it reads the same with or without JavaScript.
    expect(html).not.toContain('<script');
  });

  it('heads every public page with the Entrisa logo, linked home, named for screen readers', async () => {
    for (const url of ['/', '/terms', '/privacy', '/dpa']) {
      const html = (await get(url)).body;
      expect(html).toMatch(
        /<a class="brand" href="\/"><img src="\/brand\/entrisa-logo-horizontal-light\.svg" alt="Entrisa"[^>]*><\/a>/,
      );
      expect(html).toContain('<link rel="icon" href="/favicon.ico"');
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

  it('works out the yearly saving and monthly equivalent from the prices', async () => {
    const html = (await get('/')).body;
    const saving = PRICES.monthly * 12 - PRICES.yearly;
    expect(html).toContain(`Save $${String(saving)} a year (two months free)`);
    expect(html).toContain(`That's $${(PRICES.yearly / 12).toFixed(2)} a month, billed yearly`);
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

describe('the legal documents', () => {
  it.each(LEGAL_DOCUMENTS)('%s has a file for its current version, marked as a draft', (doc) => {
    expect(legalSource(doc, LEGAL_VERSIONS[doc])).toContain(
      `Version ${LEGAL_VERSIONS[doc]} draft, pending attorney review`,
    );
  });

  it.each(LEGAL_DOCUMENTS)('/%s is published', async (doc) => {
    const res = await get(`/${doc}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('class="draft"');
    expect(res.body).toContain('Effective date');
  });

  it('links the refund section of the terms by name', async () => {
    const res = await get('/terms');
    expect(res.body).toContain('<h2 id="refunds">4. Refunds and cancellation</h2>');
  });

  it('names every subprocessor in the privacy policy', async () => {
    const res = await get('/privacy');
    for (const name of ['Railway', 'Postmark', 'Stripe', 'Cloudflare'])
      expect(res.body).toContain(name);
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
