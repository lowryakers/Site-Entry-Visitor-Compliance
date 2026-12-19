// Every public page's lastmod is the day its words last changed (decision
// 0107), never the deploy's date. The lock holds each page's lastmod and a hash
// of what it says: its title, its description and the text of its <main> (the
// shared header and footer do not count). Changing a page's words without a
// newer lastmod fails here, and so does moving a lastmod when the words did
// not change. A new page fails until the lock says so: one line, which the
// failure prints. Every row of the registry is covered, so a page added later
// is held to this without anyone extending this file.
//
// To print every page's line as it stands now (to review, not to copy blindly):
//   PRINT_PAGE_LASTMOD=1 pnpm vitest run page-lastmod
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import {
  NOINDEX_PAGES,
  PUBLIC_PAGES,
  type PublicPage,
  SCHEDULING_PAGES,
} from '../../src/site/registry.ts';
import { runtimeDatabase } from '../support/db.ts';

const LOCK_FILE = new URL('./page-lastmod.json', import.meta.url);
const lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8')) as Record<
  string,
  { lastmod: string; sha256: string }
>;

/** Every row there is: the sitemap's, the switched ones and the noindex ones. */
const ROWS: readonly PublicPage[] = [...PUBLIC_PAGES, ...SCHEDULING_PAGES, ...NOINDEX_PAGES];

/** Pages whose <main> shows live numbers from the database: their digits are
 * left out of the hash, so the lock follows their words, not the day's totals. */
const LIVE_NUMBERS = new Set(['/record']);

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** What a page says: title, description and the text of <main>. */
function pageWords(path: string, html: string): string {
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
  const description = /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? '';
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';
  const text = decode(
    main
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ')
      // Words a reader gets from attributes: image alt text and labels.
      .replace(/\b(?:alt|aria-label|title)="([^"]*)"/g, ' $1 ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
  const words = `${decode(title)}\n${decode(description)}\n${text}`;
  return LIVE_NUMBERS.has(path) ? words.replace(/\d/g, '#') : words;
}

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  // Every switch on, so the switched page is served; the demo off, so no page
  // carries the demo's lines (they are not the page's own words).
  app = await buildServer({
    db,
    logLevel: 'silent',
    publicUrl: 'https://app.entrisa.test',
    schedulingEnabled: true,
  });
});
const now: Record<string, { lastmod: string; sha256: string }> = {};
afterAll(async () => {
  if (process.env.PRINT_PAGE_LASTMOD) process.stdout.write(`${JSON.stringify(now, null, 2)}\n`);
  await app.close();
  await db.destroy();
});

const today = new Date().toISOString().slice(0, 10);

describe.each(ROWS.map((row) => [row.path, row] as const))('page %s', (path, row) => {
  it('has a lastmod that is a real day, not after today', () => {
    expect(row.lastmod, path).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(`${row.lastmod}T00:00:00Z`).toISOString().slice(0, 10), path).toBe(row.lastmod);
    expect(row.lastmod <= today, `${path}: lastmod ${row.lastmod} is after today`).toBe(true);
  });

  it('moves its lastmod when, and only when, its words change', async () => {
    const res = await app.inject({ method: 'GET', url: path, headers: { host: 'entrisa.test' } });
    expect(res.statusCode, path).toBe(200);
    const sha256 = createHash('sha256').update(pageWords(path, res.body)).digest('hex');
    now[path] = { lastmod: row.lastmod, sha256 };
    const line = JSON.stringify({ [path]: { lastmod: row.lastmod, sha256 } });
    const locked = lock[path];
    expect(locked, `add to test/invariants/page-lastmod.json: ${line}`).toBeDefined();
    if (!locked) return;
    if (locked.sha256 === sha256) {
      expect(
        row.lastmod,
        `${path}: its words did not change, so its lastmod stays ${locked.lastmod} (a deploy is not a change)`,
      ).toBe(locked.lastmod);
    } else {
      expect(
        row.lastmod > locked.lastmod,
        `${path}: its words changed: set its lastmod in src/site/registry.ts to the day they changed (today is ${today}), then put this in page-lastmod.json: ${JSON.stringify({ [path]: { lastmod: today, sha256 } })}`,
      ).toBe(true);
      expect.fail(`${path}: a new lastmod: put ${line} in test/invariants/page-lastmod.json`);
    }
  });
});

it('the lock lists every page, and no page that is gone', () => {
  expect(Object.keys(lock).sort()).toEqual(ROWS.map((r) => r.path).sort());
});

it('gives the sitemap real dates: not one date for every page', () => {
  expect(new Set(PUBLIC_PAGES.map((r) => r.lastmod)).size).toBeGreaterThan(1);
});
