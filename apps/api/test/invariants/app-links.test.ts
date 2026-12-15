// INVARIANT: every link the API writes into the web app goes somewhere real.
//
// An email, a Stripe return URL or a QR code points at a path in the web app.
// Each `new URL('/…', publicUrl)` in apps/api/src is read from the source and
// matched against the routes the web app actually declares: a top-level route
// in App.tsx, then, under /app, a route in the staff app, and for /app/setup a
// #section that Setup really has. Covers links added later without anyone
// listing them. (PR-F's setup-help email pointed at /setup#team, outside the
// staff app, and nothing noticed: decision 0085.)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const api = fileURLToPath(new URL('../../src/', import.meta.url));
const web = fileURLToPath(new URL('../../../web/src/', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

/** Every literal path handed to `new URL(…)`, with each `${…}` as one segment. */
function linksIn(file: string): { at: string; link: string }[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/new URL\(\s*(['`])(\/[^'`]*)\1/g)].map((m) => ({
    at: `${relative(api, file)}:${String(text.slice(0, m.index).split('\n').length)}`,
    link: (m[2] ?? '').replace(/\$\{[^}]*\}/g, 'x'),
  }));
}

/** The `<Route path="…">` patterns a component declares, and whether each nests. */
function routes(file: string): { pattern: string; nest: boolean }[] {
  const text = readFileSync(join(web, file), 'utf8');
  return [...text.matchAll(/<Route path="([^"]+)"( nest)?/g)].map((m) => ({
    pattern: m[1] ?? '',
    nest: m[2] !== undefined,
  }));
}

/** A wouter pattern as a regular expression: `:name` one segment, `:name?` optional. */
const matcher = (pattern: string, nest: boolean) =>
  new RegExp(
    `^${pattern
      .replace(/\/:\w+\?/g, '(?:/[^/]+)?')
      .replace(/:\w+/g, '[^/]+')}${nest ? '(?:/.*)?' : '/?'}$`,
  );

const matches = (path: string, list: { pattern: string; nest: boolean }[]) =>
  list.some((r) => matcher(r.pattern, r.nest).test(path));

describe('links into the web app', () => {
  const top = routes('App.tsx');
  const staff = routes('staff/StaffApp.tsx');
  const sections = [
    ...readFileSync(join(web, 'staff/setup/SetupPage.tsx'), 'utf8').matchAll(/\{ id: '(\w+)'/g),
  ].map((m) => m[1]);
  const links = sources(api).flatMap(linksIn);

  it('reads the routes and links it checks', () => {
    expect(top.length).toBeGreaterThan(3);
    expect(staff.length).toBeGreaterThan(3);
    expect(sections).toContain('team');
    expect(links.length).toBeGreaterThan(3);
  });

  it('each one is a route the web app has, a staff route under /app, a real Setup section', () => {
    const wrong = links.flatMap(({ at, link }) => {
      const url = new URL(link, 'http://site.test');
      const path = url.pathname;
      const problems: string[] = [];
      if (!matches(path, top)) problems.push('no such page');
      if (path === '/app' || path.startsWith('/app/')) {
        const inside = path.slice('/app'.length) || '/';
        if (!matches(inside, staff)) problems.push('no such staff page');
        if (inside === '/setup' && url.hash && !sections.includes(url.hash.slice(1)))
          problems.push('no such Setup section');
      }
      return problems.map((p) => `${at} ${link}: ${p}`);
    });
    expect(wrong).toEqual([]);
  });
});
