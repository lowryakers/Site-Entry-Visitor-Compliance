// "Visitor sign-in by Entrisa" (decision 0097): the app's counting redirect
// /r/site-link/:place and the page it leads to, /for-your-site.
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import {
  SITE_LINK_PLACES,
  SITE_LINK_RATE_LIMIT,
  type SiteLinkPlace,
} from '../../src/leads/site-link.ts';
import { buildServer } from '../../src/server.ts';
import { FOR_YOUR_SITE_PATH, NOINDEX_PAGES } from '../../src/site/registry.ts';
import { ownerClient, runtimeDatabase } from '../support/db.ts';

const APP = 'https://app.entrisa.test';
// A day of its own, far from today, so other runs and files never share its count.
const DAY = '2031-03-14';
const NOW = () => new Date(`${DAY}T23:59:30Z`);

let db: Database;
let app: FastifyInstance;
let ip = 0;
const nextIp = () => `10.97.${Math.floor(++ip / 250)}.${ip % 250}`;

beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', publicUrl: APP, now: NOW });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

const countOf = async (place: SiteLinkPlace, day = DAY) =>
  (
    await db
      .selectFrom('growth.site_link_clicks')
      .select('count')
      .where('place', '=', place)
      .where('day', '=', sql<Date>`${day}::date`)
      .executeTakeFirst()
  )?.count ?? 0;

const follow = (url: string, remoteAddress = nextIp()) =>
  app.inject({ method: 'GET', url, remoteAddress, headers: { host: 'app.entrisa.test' } });

describe('/r/site-link/:place', () => {
  for (const place of SITE_LINK_PLACES) {
    it(`${place}: adds one to that place's count for the day (UTC) and sends the person to /for-your-site`, async () => {
      const others = SITE_LINK_PLACES.filter((p) => p !== place);
      const before = await countOf(place);
      const othersBefore = await Promise.all(others.map((p) => countOf(p)));
      const res = await follow(`/r/site-link/${place}`);
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe(
        `https://entrisa.com/for-your-site?utm_source=entrisa-app&utm_medium=referral&utm_campaign=${place}`,
      );
      expect(res.headers['cache-control']).toBe('no-store');
      // Nothing set on the phone.
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await countOf(place)).toBe(before + 1);
      // The other place's count and the next day's are untouched.
      expect(await Promise.all(others.map((p) => countOf(p)))).toEqual(othersBefore);
      expect(await countOf(place, '2031-03-15')).toBe(0);
      // Again: the same row, one more.
      await follow(`/r/site-link/${place}`);
      expect(await countOf(place)).toBe(before + 2);
    });
  }

  it('answers a HEAD (a link preview or prefetch) the same, without counting it', async () => {
    const before = await countOf('check-in');
    const res = await app.inject({
      method: 'HEAD',
      url: '/r/site-link/check-in',
      remoteAddress: nextIp(),
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(
      'https://entrisa.com/for-your-site?utm_source=entrisa-app&utm_medium=referral&utm_campaign=check-in',
    );
    expect(await countOf('check-in')).toBe(before);
  });

  it('answers 404 for any other place, and counts nothing', async () => {
    const before = await Promise.all(SITE_LINK_PLACES.map((p) => countOf(p)));
    for (const url of [
      '/r/site-link/pass',
      '/r/site-link/CHECK-IN',
      '/r/site-link/check-in-x',
      '/r/site-link/',
    ]) {
      const res = await follow(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.headers.location, url).toBeUndefined();
    }
    expect(await Promise.all(SITE_LINK_PLACES.map((p) => countOf(p)))).toEqual(before);
  });

  it('ignores anything added to the address: the destination is the same for everyone', async () => {
    const res = await follow('/r/site-link/check-in?site=acme&visitor=123&utm_campaign=x');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(
      'https://entrisa.com/for-your-site?utm_source=entrisa-app&utm_medium=referral&utm_campaign=check-in',
    );
  });

  it(`answers 429 past ${String(SITE_LINK_RATE_LIMIT.max)} a minute from one address, without counting`, async () => {
    const remoteAddress = nextIp();
    const before = await countOf('visitor-pass');
    const statuses: number[] = [];
    for (let i = 0; i <= SITE_LINK_RATE_LIMIT.max; i++)
      statuses.push((await follow('/r/site-link/visitor-pass', remoteAddress)).statusCode);
    expect(statuses.slice(0, SITE_LINK_RATE_LIMIT.max).every((s) => s === 302)).toBe(true);
    expect(statuses[SITE_LINK_RATE_LIMIT.max]).toBe(429);
    expect(await countOf('visitor-pass')).toBe(before + SITE_LINK_RATE_LIMIT.max);
    // Another address is not held up.
    expect((await follow('/r/site-link/visitor-pass')).statusCode).toBe(302);
  });

  it('is one public, rate-limited GET', () => {
    const routes = app.routeTable.filter(
      (r) => r.url === '/r/site-link/:place' && r.method !== 'HEAD',
    );
    expect(routes).toEqual([
      expect.objectContaining({ method: 'GET', access: 'public', rateLimited: true }),
    ]);
  });
});

describe('the request log', () => {
  it('has no line for /r/site-link, whatever the answer: no address, user agent or place', async () => {
    const lines: string[] = [];
    const logStream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const logged = await buildServer({ db, logLevel: 'info', logStream, publicUrl: APP, now: NOW });
    const remoteAddress = '198.51.100.77';
    const userAgent = 'TapperPhone/9.9 (site-link-log-test)';
    const ask = (method: 'GET' | 'HEAD', url: string) =>
      logged.inject({ method, url, remoteAddress, headers: { 'user-agent': userAgent } });
    try {
      // Counted, HEAD, unknown place, and past the rate limit (429).
      const statuses = new Set<number>();
      for (const place of SITE_LINK_PLACES)
        statuses.add((await ask('GET', `/r/site-link/${place}`)).statusCode);
      statuses.add((await ask('HEAD', '/r/site-link/check-in')).statusCode);
      statuses.add((await ask('GET', '/r/site-link/elsewhere')).statusCode);
      for (let i = 0; i <= SITE_LINK_RATE_LIMIT.max; i++)
        statuses.add((await ask('GET', '/r/site-link/visitor-pass')).statusCode);
      expect([...statuses].sort()).toEqual([302, 404, 429]);
      const fromLink = lines.join('');
      expect(fromLink).not.toContain(remoteAddress);
      expect(fromLink).not.toContain('site-link-log-test');
      expect(fromLink).not.toContain('/r/site-link');

      // The capture works: another page's request is logged with its address.
      await ask('GET', '/quickstart');
      expect(lines.join('')).toContain(remoteAddress);
    } finally {
      await logged.close();
    }
  });
});

describe('growth.site_link_clicks', () => {
  it('has a place, a day and a count, and no column that could hold a visitor, address or site', async () => {
    const owner = await ownerClient();
    try {
      const { rows } = await owner.query<{ name: string; type: string }>(
        `SELECT column_name AS name, data_type AS type FROM information_schema.columns
          WHERE table_schema = 'growth' AND table_name = 'site_link_clicks'
          ORDER BY column_name`,
      );
      // Exactly these: a new column changes this test, on purpose.
      expect(rows).toEqual([
        { name: 'count', type: 'integer' },
        { name: 'day', type: 'date' },
        { name: 'place', type: 'text' },
      ]);
    } finally {
      await owner.end();
    }
  });

  it('refuses a place the route does not have', async () => {
    await expect(
      sql`INSERT INTO growth.site_link_clicks (place, day, count) VALUES ('203.0.113.9', ${DAY}, 1)`.execute(
        db,
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe('/for-your-site', () => {
  const get = (url: string) =>
    app.inject({ method: 'GET', url, remoteAddress: nextIp(), headers: { host: 'entrisa.test' } });
  const text = (html: string) =>
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#39;|&rsquo;|’/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ');

  it('is a page with the heading, the price, a trial and a way to see how it works', async () => {
    const res = await get(FOR_YOUR_SITE_PATH);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    const body = res.body;
    expect(body).toMatch(/<h1>Want this at your site\?<\/h1>/);
    expect(text(body)).toContain(
      '$49 per location per month, or $490 per location per year. 14-day free trial.',
    );
    expect(body).toContain(
      `<a class="cta" href="${APP}/signup?from=for-your-site">Start a free trial</a>`,
    );
    expect(body).toContain('<a class="cta ghost" href="/quickstart">See how it works</a>');
    // The site's own header and footer.
    expect(body).toMatch(/<header class="top/);
    expect(body).toMatch(/<footer/);
  });

  it('is kept out of search and out of every list', async () => {
    const res = await get(FOR_YOUR_SITE_PATH);
    expect(res.body).toContain('<meta name="robots" content="noindex">');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    expect(NOINDEX_PAGES.map((p) => p.path)).toContain(FOR_YOUR_SITE_PATH);
    // Every page kept out of search, not just this one.
    for (const { path } of NOINDEX_PAGES) {
      expect((await get('/sitemap.xml')).body, path).not.toContain(`${path}<`);
      expect((await get('/llms.txt')).body, path).not.toContain(path);
      expect((await get('/')).body, path).not.toContain(`href="${path}"`);
      const page = (await get(path)).body;
      expect(page, path).toContain('<meta name="robots" content="noindex">');
    }
  });

  it('says nothing about where the person came from, or about referrals', async () => {
    const plain = text((await get(FOR_YOUR_SITE_PATH)).body);
    expect(plain).not.toMatch(/refer|reward|invite|utm_/i);
  });
});
