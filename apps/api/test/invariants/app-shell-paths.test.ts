// INVARIANT: every top-level page the web app routes opens the app in production.
//
// In production the API serves the built web app: a path it counts as the
// app's own gets index.html, anything else the public site's 404 page
// (routes/web.ts). The browser tests run on Vite's preview server, which
// serves index.html for every path, so a page the router has and the API does
// not shows up only in production. (/i/<token>, the invite link, shipped that
// way.) The routes are read from the web app's source: App.tsx, then every
// router it renders outside a `nest` route (whose routes are relative to it),
// so a route or router added later is covered without anyone listing it.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer, DEFAULT_PUBLIC_URL } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';

const web = fileURLToPath(new URL('../../../web/src/', import.meta.url));
// The booking pages are the app's own only while SCHEDULING_ENABLED is on
// (decision 0047); off, they are the public site's 404.
const SCHEDULING_ONLY = new Set(['book', 'bookings']);

/** The file a component name in `file` comes from: a lazy import or a plain one. */
function source(text: string, name: string, file: string): string | undefined {
  const lazy = new RegExp(`const ${name} = lazy\\(\\s*\\(\\) =>\\s*import\\('([^']+)'\\)`).exec(
    text,
  );
  const plain = new RegExp(`import (?:${name}|\\{[^}]*\\b${name}\\b[^}]*\\}) from '([^']+)'`).exec(
    text,
  );
  const spec = lazy?.[1] ?? plain?.[1];
  return spec?.startsWith('.') ? resolve(dirname(file), spec) : undefined;
}

/** Every `<Route path>` reached from `file` without passing through a `nest` route. */
function topLevel(file: string, seen = new Set<string>()): { file: string; pattern: string }[] {
  seen.add(file);
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/<Route\b((?:=>|[^>])*?)(?:\/>|>([\s\S]*?)<\/Route>)/g)].flatMap(
    ([, attrs = '', body = '']) => {
      const pattern = /path="([^"]+)"/.exec(attrs)?.[1];
      const own = pattern ? [{ file: relative(web, file), pattern }] : [];
      if (/\bnest\b/.test(attrs)) return own;
      const routers = [...`${attrs} ${body}`.matchAll(/\b([A-Z]\w*)\b/g)]
        .map(([, name = '']) => source(text, name, file))
        .filter(
          (f): f is string => !!f && !seen.has(f) && readFileSync(f, 'utf8').includes('<Route'),
        );
      return [...own, ...[...new Set(routers)].flatMap((f) => topLevel(f, seen))];
    },
  );
}

const routes = topLevel(join(web, 'App.tsx'));
/** Each route as an address someone opens: every `:param` a sample token. */
const paths = [
  ...new Set(
    routes.map((r) => r.pattern.replace(/:\w+\??/g, 'sample-token')).filter((path) => path !== '/'),
  ),
];

const SHELL = '<!doctype html><title>app shell</title>';
const host = new URL(DEFAULT_PUBLIC_URL).host;
let db: Database;
let off: FastifyInstance;
let on: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  const webRoot = mkdtempSync(join(tmpdir(), 'web-'));
  writeFileSync(join(webRoot, 'index.html'), SHELL);
  off = await buildServer({ db, logLevel: 'silent', webRoot });
  on = await buildServer({ db, logLevel: 'silent', webRoot, schedulingEnabled: true });
});
afterAll(async () => {
  await off.close();
  await on.close();
  await db.destroy();
});

describe('every top-level route of the web app loads the app shell', () => {
  it('reads the routes it checks', () => {
    const files = new Set(routes.map((r) => r.file));
    // The root router and the one it falls through to; not the staff app's
    // routes, which sit under /app.
    expect(files).toEqual(new Set(['App.tsx', join('links', 'LinkPages.tsx')]));
    expect(paths).toContain('/i/sample-token');
    expect(paths).toContain('/app');
    expect(paths).not.toContain('/visits');
  });

  it.each(paths)('%s', async (url) => {
    const scheduled = SCHEDULING_ONLY.has(url.split('/')[1] ?? '');
    for (const [app, scheduling] of [
      [off, false],
      [on, true],
    ] as const) {
      const res = await app.inject({ method: 'GET', url, headers: { host } });
      const label = `GET ${url} with scheduling ${scheduling ? 'on' : 'off'}`;
      if (scheduled && !scheduling) {
        expect(res.statusCode, label).toBe(404);
        expect(res.body, label).not.toBe(SHELL);
      } else {
        expect(res.statusCode, label).toBe(200);
        expect(res.body, label).toBe(SHELL);
      }
    }
  });
});
