// The temporary video diagnostic pages: hidden, noindex, one with the site's
// CSP and one without.
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server.ts';
import { CONTENT_SECURITY_POLICY } from '../../src/http/security-headers.ts';
import type { Database } from '../../src/db/database.ts';
import { runtimeDatabase } from '../support/db.ts';

const WEB_PUBLIC = fileURLToPath(new URL('../../../web/public/', import.meta.url));
let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', webRoot: WEB_PUBLIC });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

describe('the video diagnostic pages', () => {
  it('/video-check has the home page’s CSP; /video-check-nocsp has none; both are noindex', async () => {
    const home = await app.inject({ url: '/' });
    const withCsp = await app.inject({ url: '/video-check' });
    const noCsp = await app.inject({ url: '/video-check-nocsp' });
    expect(home.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(withCsp.headers['content-security-policy']).toBe(
      home.headers['content-security-policy'],
    );
    expect(noCsp.headers['content-security-policy']).toBeUndefined();
    for (const res of [withCsp, noCsp]) {
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(res.body).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(res.body.match(/<video\b/g)).toHaveLength(9);
      expect(res.body).toContain('<script src="/site/video-check-v1.js" defer></script>');
      expect(res.body).not.toMatch(/<script>|\son\w+=/);
      // Every other header the same.
      for (const name of [
        'x-content-type-options',
        'x-frame-options',
        'referrer-policy',
        'permissions-policy',
      ])
        expect(res.headers[name], name).toBe(home.headers[name]);
    }
  });

  it('is in no sitemap, and no other page links to it', async () => {
    const sitemap = await app.inject({ url: '/sitemap.xml' });
    expect(sitemap.body).not.toContain('video-check');
    for (const url of ['/', '/llms.txt', '/support', '/quickstart', '/security', '/privacy'])
      expect((await app.inject({ url })).body, url).not.toContain('video-check');
  });

  it('every file the page names exists', async () => {
    const page = (await app.inject({ url: '/video-check' })).body;
    const files = [
      ...page.matchAll(/(?:src|data-src-wide|data-src-tall)="(\/(?:media|site)\/[^"]+)"/g),
    ].map((m) => m[1] ?? '');
    expect(files.length).toBeGreaterThan(8);
    for (const file of new Set(files))
      expect((await app.inject({ method: 'HEAD', url: file })).statusCode, file).toBe(200);
  });
});
