// The price everywhere the public reads it (decision 0067): every public page
// (with delivery scheduling on and off), /llms.txt, the JSON-LD inside them,
// and the comparison downloads once they exist, show no earlier price, and
// never frame today's price as temporary. New pages and downloads are covered
// without anyone extending this list: it reads the registry.
import { LEGACY_PRICES } from '@app/shared/plans';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { publicPagesFor } from '../../src/site/registry.ts';
import { runtimeDatabase } from '../support/db.ts';

/** An earlier price, as a figure a reader would see: $39, US$390, "price":"39" in JSON-LD. */
const EARLIER = new RegExp(
  Object.values(LEGACY_PRICES)
    .flatMap((n) => [`\\$${String(n)}(?![\\d.,])`, `"price":\\s*"${String(n)}"`])
    .join('|'),
);
/**
 * Words that would make today's price sound temporary. "For now" only near a
 * dollar figure: "Still on paper for now?" is about paper, not the price.
 */
const TEMPORARY =
  /\bfounders?\b|\bfounding\b|launch price|introductory|limited[- ]time|early[- ]bird|\$\d[^.<]{0,40}\bfor now\b|\bfor now\b[^.<]{0,40}\$\d/i;
/** Downloads other pages offer; checked when served (the comparison pages add them). */
const DOWNLOADS = ['/llms.txt', '/compare.json', '/compare.md'];

let db: Database;
const apps: FastifyInstance[] = [];
beforeAll(async () => {
  db = runtimeDatabase();
  for (const schedulingEnabled of [false, true])
    apps.push(await buildServer({ db, logLevel: 'silent', schedulingEnabled }));
});
afterAll(async () => {
  for (const app of apps) await app.close();
  await db.destroy();
});

it('no public page, JSON-LD block or download shows an earlier price or calls the price temporary', async () => {
  let checked = 0;
  for (const [i, app] of apps.entries()) {
    const paths = [...publicPagesFor({ scheduling: i === 1 }).map((p) => p.path), ...DOWNLOADS];
    for (const path of paths) {
      const res = await app.inject({ method: 'GET', url: path, headers: { host: 'entrisa.test' } });
      if (res.statusCode === 404 && DOWNLOADS.includes(path) && path !== '/llms.txt') continue;
      expect(res.statusCode, path).toBe(200);
      expect(res.body, path).not.toMatch(EARLIER);
      expect(res.body, path).not.toMatch(TEMPORARY);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(20);
});

it('the check itself finds an earlier price and temporary wording', () => {
  expect('<p class="price">$390<small>').toMatch(EARLIER);
  expect('From $39 a month').toMatch(EARLIER);
  expect('{"price":"39","priceCurrency":"USD"}').toMatch(EARLIER);
  expect('$39.99 elsewhere, $3,900').not.toMatch(EARLIER);
  expect('$49 a month, $490 a year').not.toMatch(EARLIER);
  expect('Founding customer price').toMatch(TEMPORARY);
  expect('$49 a month for now').toMatch(TEMPORARY);
  expect('Still on paper for now? Use the free tool.').not.toMatch(TEMPORARY);
});
