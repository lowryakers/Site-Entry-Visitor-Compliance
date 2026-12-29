// Every brand file the code points at exists and is served, on the app's own
// address and on the public site's; the manifest lists real icons of the
// sizes it says. Covers references added later: it reads them from the source.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
// Vite copies public/ to the root of the build as it is, so serving public/
// answers exactly as the built app will.
const PUBLIC = join(REPO, 'apps/web/public');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|html)$/.test(name) ? [full] : [];
  });
}

/** Every root-relative brand or icon path the code refers to. */
const referenced = [
  ...new Set(
    [join(REPO, 'apps/web/src'), join(REPO, 'apps/api/src'), join(REPO, 'apps/web/index.html')]
      .flatMap((p) => (statSync(p).isDirectory() ? sourceFiles(p) : [p]))
      .flatMap((file) =>
        [
          ...readFileSync(file, 'utf8').matchAll(
            /["'`](\/(?:brand\/[\w./-]+|favicon[\w.-]*|apple-touch-icon[\w.-]*|site\.webmanifest|icon-[\w.-]+))["'`]/g,
          ),
        ].map((m) => m[1] ?? ''),
      ),
  ),
];

const manifest = JSON.parse(readFileSync(join(PUBLIC, 'site.webmanifest'), 'utf8')) as {
  icons: { src: string; sizes: string; type: string; purpose: string }[];
};

/** A PNG's width and height, from its header. */
const pngSize = (file: string) => {
  const b = readFileSync(file);
  expect(b.subarray(1, 4).toString()).toBe('PNG');
  return `${String(b.readUInt32BE(16))}x${String(b.readUInt32BE(20))}`;
};

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({
    db,
    logLevel: 'silent',
    webRoot: PUBLIC,
    publicUrl: 'https://app.entrisa.test',
  });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

describe('brand files', () => {
  it('finds the references it is meant to check', () => {
    expect(referenced).toEqual(
      expect.arrayContaining([
        '/favicon-v2.ico',
        '/favicon-32x32-v2.png',
        '/apple-touch-icon-v2.png',
        '/site.webmanifest',
        '/brand/entrisa-logo-horizontal-teal-v2.svg',
        '/brand/entrisa-mark-teal-v2.svg',
        '/brand/entrisa-logo-horizontal-none-dark-v2.svg',
        '/brand/entrisa-logo-horizontal-none-v2.svg',
        '/brand/entrisa-logo-horizontal-teal-v2.png',
        '/brand/fonts/bricolage-grotesque-display-v1.woff2',
      ]),
    );
  });

  it('exist for every path the code refers to, and are served on both addresses', async () => {
    for (const path of [...referenced, ...manifest.icons.map((i) => i.src)]) {
      expect(statSync(join(PUBLIC, path)).isFile(), path).toBe(true);
      for (const host of ['app.entrisa.test', 'entrisa.test']) {
        const res = await app.inject({ method: 'GET', url: path, headers: { host } });
        expect(res.statusCode, `${host}${path}`).toBe(200);
        expect(res.rawPayload.equals(readFileSync(join(PUBLIC, path))), path).toBe(true);
      }
    }
  });

  it('still serves the files that emails already sent, and old bookmarks, point at', async () => {
    // Logo v2 adds files under new names; the old ones stay, so an email sent
    // before it still shows its logo, and /favicon.ico (asked for by name)
    // carries the new icon.
    for (const path of [
      '/brand/entrisa-logo-horizontal-light.png',
      '/brand/og-entrisa-v3.png',
      '/favicon.ico',
      '/favicon-32x32.png',
      '/apple-touch-icon.png',
      '/icon-192.png',
      '/icon-maskable-512.png',
    ]) {
      const res = await app.inject({ method: 'GET', url: path });
      expect(res.statusCode, path).toBe(200);
    }
    expect(
      readFileSync(join(PUBLIC, 'favicon.ico')).equals(
        readFileSync(join(PUBLIC, 'favicon-v2.ico')),
      ),
    ).toBe(true);
  });

  it('versions the public site’s scripts by name, keeps them a year, and serves every one a page loads', async () => {
    // A script is cached as immutable, so a changed script gets a new name
    // (decision 0030, as for fonts in 0028).
    const scripts = readdirSync(join(PUBLIC, 'site')).filter((n) => n.endsWith('.js'));
    expect(scripts).toContain('menu-v3.js');
    for (const name of scripts) {
      expect(name, name).toMatch(/-v\d+\.js$/);
      const res = await app.inject({ method: 'GET', url: `/site/${name}` });
      expect(res.statusCode, name).toBe(200);
      expect(res.headers['cache-control'], name).toBe('public, max-age=31536000, immutable');
    }
    // Every script a public page asks for is one of them.
    for (const url of ['/', '/terms', '/privacy', '/dpa']) {
      const html = (await app.inject({ method: 'GET', url })).body;
      const srcs = [...html.matchAll(/<script\b[^>]*\bsrc="(\/site\/[^"]+)"/g)].map(
        (m) => m[1] ?? '',
      );
      expect(srcs.length, url).toBeGreaterThan(0);
      for (const src of srcs) expect(scripts, `${url} ${src}`).toContain(src.replace('/site/', ''));
    }
  });

  it('versions every font file by name and lets browsers keep it for a year', async () => {
    // A font is cached as immutable, so a changed font must get a new name
    // (decision 0028); a font without a version in its name is refused here.
    const fonts = readdirSync(join(PUBLIC, 'brand/fonts')).filter((n) => n.endsWith('.woff2'));
    expect(fonts.length).toBeGreaterThan(0);
    for (const name of fonts) {
      expect(name, name).toMatch(/-v\d+\.woff2$/);
      const res = await app.inject({ method: 'GET', url: `/brand/fonts/${name}` });
      expect(res.statusCode, name).toBe(200);
      expect(res.headers['cache-control'], name).toBe('public, max-age=31536000, immutable');
    }
    // Every font the code refers to is one of them, so no page asks for an old name.
    for (const path of referenced.filter((p) => p.startsWith('/brand/fonts/')))
      expect(fonts, path).toContain(path.replace('/brand/fonts/', ''));
    // Files that can change under the same name are not kept.
    for (const path of ['/brand/entrisa-logo-horizontal-light.svg', '/brand/fonts/README.md']) {
      const res = await app.inject({ method: 'GET', url: path });
      expect(res.statusCode, path).toBe(200);
      expect(res.headers['cache-control'] ?? '', path).not.toContain('immutable');
    }
  });

  it('keeps brand artwork with a version in its name a year, served as its type', async () => {
    // Artwork named -vN is never changed in place: a new picture gets a new
    // name, so browsers may keep it. Unversioned logos keep a short cache.
    const TYPES: Record<string, string> = {
      webp: 'image/webp',
      svg: 'image/svg+xml',
      png: 'image/png',
    };
    const versioned = readdirSync(join(PUBLIC, 'brand')).filter((n) =>
      /-v\d+\.(webp|svg|png)$/.test(n),
    );
    expect(versioned).toEqual(
      expect.arrayContaining([
        'footer-plant-panorama-v1.webp',
        'footer-qr-try-v1.svg',
        'og-entrisa-v3.png',
        'og-entrisa-v4.png',
        'entrisa-mark-teal-v2.svg',
        'entrisa-mark-none-v2.svg',
        'entrisa-mark-none-dark-v2.svg',
        'entrisa-logo-horizontal-teal-v2.svg',
        'entrisa-logo-horizontal-teal-v2.png',
        'entrisa-logo-horizontal-none-v2.svg',
        'entrisa-logo-horizontal-none-dark-v2.svg',
        'entrisa-logo-horizontal-one-color-v2.svg',
      ]),
    );
    for (const name of versioned) {
      for (const host of ['app.entrisa.test', 'entrisa.test']) {
        const res = await app.inject({ method: 'GET', url: `/brand/${name}`, headers: { host } });
        expect(res.statusCode, name).toBe(200);
        expect(res.headers['content-type'], name).toContain(TYPES[name.split('.').pop() ?? '']);
        expect(res.headers['cache-control'], name).toBe('public, max-age=31536000, immutable');
      }
    }
    for (const name of readdirSync(join(PUBLIC, 'brand')).filter(
      (n) => /^entrisa-.*\.(svg|png)$/.test(n) && !versioned.includes(n),
    )) {
      const res = await app.inject({ method: 'GET', url: `/brand/${name}` });
      expect(res.statusCode, name).toBe(200);
      expect(res.headers['cache-control'] ?? '', name).not.toContain('immutable');
    }
  });

  it('has a manifest listing the four app icons, each the size it says', () => {
    expect(manifest.icons.map((i) => `${i.src} ${i.purpose}`).sort()).toEqual([
      '/icon-192-v2.png any',
      '/icon-512-v2.png any',
      '/icon-maskable-192-v2.png maskable',
      '/icon-maskable-512-v2.png maskable',
    ]);
    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      expect(pngSize(join(PUBLIC, icon.src)), icon.src).toBe(icon.sizes);
    }
  });

  it('uses one theme colour: the manifest’s, in the app and on the public site', async () => {
    const theme = (
      JSON.parse(readFileSync(join(PUBLIC, 'site.webmanifest'), 'utf8')) as {
        theme_color: string;
      }
    ).theme_color;
    expect(theme).toBe('#0B3B3C');
    const indexHtml = readFileSync(join(REPO, 'apps/web/index.html'), 'utf8');
    expect(indexHtml).toContain(`<meta name="theme-color" content="${theme}" />`);
    const site = (await app.inject({ method: 'GET', url: '/terms' })).body;
    expect(site).toContain(`<meta name="theme-color" content="${theme}">`);
  });

  it('keeps the favicon PNGs at their named sizes', () => {
    const favicons = readdirSync(PUBLIC).filter((n) => /^favicon-\d+x\d+(-v\d+)?\.png$/.test(n));
    expect(favicons).toEqual(
      expect.arrayContaining([
        'favicon-16x16-v2.png',
        'favicon-32x32-v2.png',
        'favicon-48x48-v2.png',
      ]),
    );
    for (const name of favicons)
      expect(pngSize(join(PUBLIC, name)), name).toBe(/(\d+x\d+)/.exec(name)?.[1]);
    for (const name of ['apple-touch-icon.png', 'apple-touch-icon-v2.png'])
      expect(pngSize(join(PUBLIC, name)), name).toBe('180x180');
    for (const name of ['favicon.ico', 'favicon-v2.ico']) {
      // An ICO starts with reserved 0, type 1 (icon), then the image count.
      const ico = readFileSync(join(PUBLIC, name));
      expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], name).toEqual([
        0, 1, 3,
      ]);
    }
    // The new icon holds 16, 32 and 48 px images, in that order.
    const ico = readFileSync(join(PUBLIC, 'favicon-v2.ico'));
    expect([0, 1, 2].map((i) => ico.readUInt8(6 + 16 * i))).toEqual([16, 32, 48]);
  });
});
