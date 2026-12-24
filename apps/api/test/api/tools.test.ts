// The free tools' pages and the QR poster maker (decision 0053). The pages are
// in the registry, so the site tests (site.test.ts) check them like every other
// public page; this file checks what is special to them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { LEGACY_PRICES, PRICES } from '@app/shared/plans';
import { encode } from 'uqr';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { POSTER_RATE_LIMIT, RENAMED_TOOL_FILES } from '../../src/routes/tools.ts';
import { buildServer } from '../../src/server.ts';
import { PUBLIC_PAGES } from '../../src/site/registry.ts';
import { PREVIEW_SIZE, SHEET_FAQ, TOOL_PATHS } from '../../src/site/tools/pages.ts';
import { TOOL_FILES } from '../../src/site/tools/files.ts';
import * as TEXT from '../../src/site/tools/text.ts';
import { runtimeDatabase } from '../support/db.ts';
import { BANNED } from '../support/banned-phrases.ts';

const APP = 'https://app.entrisa.test';
const WEBSITE = 'https://entrisa.com';
const WEB_PUBLIC = fileURLToPath(new URL('../../../web/public/', import.meta.url));
let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  // The web app's public files as the build copies them, so the tools' files
  // are served without a build first (CI tests before it builds).
  app = await buildServer({ db, logLevel: 'silent', publicUrl: APP, webRoot: WEB_PUBLIC });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: 'entrisa.com' } });
let ip = 0;
/** A poster request, from a fresh address unless one is given (the rate limit is per address). */
const post = (
  form: Record<string, string>,
  { origin = WEBSITE, from }: { origin?: string | null; from?: string } = {},
) =>
  app.inject({
    method: 'POST',
    url: TOOL_PATHS.poster,
    remoteAddress: from ?? `10.53.${String(Math.floor(++ip / 250))}.${String((ip % 250) + 1)}`,
    headers: {
      host: 'entrisa.com',
      'content-type': 'application/x-www-form-urlencoded',
      ...(origin ? { origin } : {}),
    },
    payload: new URLSearchParams(form).toString(),
  });

const TOOL_PAGES = Object.values(TOOL_PATHS);
const textOf = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;|&rsquo;/g, '’');

describe('a renamed tool file', () => {
  it('has at least one old name, each moving to a file that is still served', () => {
    expect(Object.keys(RENAMED_TOOL_FILES).length).toBeGreaterThan(0);
    const current = new Set(TOOL_FILES.flatMap((f) => [f.name, f.preview]));
    for (const [from, to] of Object.entries(RENAMED_TOOL_FILES)) {
      expect(current.has(from), from).toBe(false);
      expect(current.has(to), `${from} -> ${to}`).toBe(true);
    }
  });

  it('answers its old address with a permanent redirect to the new one, and no body', async () => {
    for (const [from, to] of Object.entries(RENAMED_TOOL_FILES)) {
      const res = await get(`/tools/${from}`);
      expect(res.statusCode, from).toBe(301);
      expect(res.headers.location, from).toBe(`/tools/${to}`);
      expect(res.body, from).toBe('');
    }
  });
});

describe('every free tool page', () => {
  it('is in the registry: group tools, in the footer', () => {
    for (const path of TOOL_PAGES) {
      expect(
        PUBLIC_PAGES.find((p) => p.path === path),
        path,
      ).toMatchObject({ group: 'tools', footer: true });
    }
  });

  it('has a unique title of 60 characters or fewer ending " | Entrisa", a 70–160 character description and one H1', async () => {
    const titles = new Set<string>();
    for (const path of TOOL_PAGES) {
      const html = (await get(path)).body;
      const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
      const decoded = title.replace(/&amp;/g, '&');
      expect(decoded.length, path).toBeLessThanOrEqual(60);
      expect(decoded, path).toMatch(/ \| Entrisa$/);
      titles.add(decoded);
      const description = (
        /<meta name="description" content="([^"]*)">/.exec(html)?.[1] ?? ''
      ).replace(/&#39;/g, "'");
      expect(description.length, path).toBeGreaterThanOrEqual(70);
      expect(description.length, path).toBeLessThanOrEqual(160);
      expect(html.match(/<h1[\s>]/g)?.length, path).toBe(1);
    }
    expect(titles.size).toBe(TOOL_PAGES.length);
  });

  it('ends with "Do this on their phone instead" and a trial link named for the page', async () => {
    for (const path of TOOL_PAGES) {
      const html = (await get(path)).body;
      const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? '';
      expect(main, path).toMatch(
        new RegExp(
          `<h2 id="phone-h">Do this on their phone instead</h2>[\\s\\S]*<a class="cta" href="${APP}/signup\\?from=${path.slice(1)}">Start free trial</a>\\s*</section>\\s*</main>$`,
        ),
      );
      // Every "Start free trial" in the page's body goes there too.
      const trials = [...main.matchAll(/<a [^>]*href="([^"]*)"[^>]*>Start free trial<\/a>/g)].map(
        (m) => m[1],
      );
      expect(trials.length, path).toBeGreaterThan(0);
      for (const href of trials) expect(href, path).toBe(`${APP}/signup?from=${path.slice(1)}`);
    }
  });

  it('runs no inline script and no on* attribute; the poster result runs one script of its own', async () => {
    const result = await post({ link: 'https://example.com/sign-in' });
    for (const [label, html] of [
      ...(await Promise.all(TOOL_PAGES.map(async (p) => [p, (await get(p)).body] as const))),
      ['poster result', result.body] as const,
    ]) {
      expect(html, label).not.toMatch(/\son[a-z]+=/i);
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(
        (m) => !(m[1] ?? '').includes('application/ld+json'),
      );
      for (const m of scripts) expect(m[2], label).toBe('');
      const own = scripts
        .map((m) => /src="([^"]+)"/.exec(m[1] ?? '')?.[1])
        .filter((s) => s !== '/site/menu-v1.js');
      expect(own, label).toEqual(label === 'poster result' ? ['/site/print-v1.js'] : []);
    }
  });

  it('says nothing the public site may not say, and types no price or trial length', async () => {
    // The words (layout numbers in files.ts and the styles are not copy).
    const source = ['pages.ts', 'text.ts']
      .map((f) => readFileSync(new URL(`../../src/site/tools/${f}`, import.meta.url), 'utf8'))
      .join('\n');
    for (const typed of [...Object.values(PRICES), ...Object.values(LEGACY_PRICES)])
      expect(source).not.toContain(`$${String(typed)}`);
    expect(source).not.toMatch(/\b14\b/);
    const result = await post({ link: 'https://example.com/sign-in', languages: 'en-es' });
    for (const html of [
      ...(await Promise.all(TOOL_PAGES.map(async (p) => (await get(p)).body))),
      result.body,
    ]) {
      const text = textOf(html);
      expect(text).not.toMatch(BANNED);
    }
    // The approved phrase, once, on the template page only.
    const approved = 'helps you keep the visitor records SQF auditors ask for';
    const counts = await Promise.all(
      TOOL_PAGES.map(async (p) => textOf((await get(p)).body).split(approved).length - 1),
    );
    expect(counts).toEqual(TOOL_PAGES.map((p) => (p === TOOL_PATHS.policy ? 1 : 0)));
  });
});

describe('every TEXT pair', () => {
  it('is whole: English and Spanish, neither empty, Spanish not a copy of the English', () => {
    const tables = {
      NOTE: { note: TEXT.NOTE },
      COLUMNS: TEXT.COLUMNS,
      FILE_TEXT: TEXT.FILE_TEXT,
      TOOLS_TEXT: TEXT.TOOLS_TEXT,
    };
    for (const [table, pairs] of Object.entries(tables))
      for (const [key, pair] of Object.entries(
        pairs as Record<string, { en: string; es: string }>,
      )) {
        expect(Object.keys(pair).sort(), `${table}.${key}`).toEqual(['en', 'es']);
        expect(pair.en.trim(), `${table}.${key}`).not.toBe('');
        expect(pair.es.trim(), `${table}.${key}`).not.toBe('');
        // Words that are the same in both languages are the only copies.
        if (!['No', 'Visitor sign-in sheet'].includes(pair.en) && !/^(No)$/.test(pair.en))
          expect(pair.es, `${table}.${key}`).not.toBe(pair.en);
      }
  });

  it('marks the Spanish as needing a native read', () => {
    const source = readFileSync(new URL('../../src/site/tools/text.ts', import.meta.url), 'utf8');
    for (const table of ['NOTE', 'COLUMNS', 'FILE_TEXT', 'TOOLS_TEXT'])
      expect(source, table).toMatch(
        new RegExp(
          `es: needs a native read[\\s\\S]{0,40}${table}|export const ${table}[\\s\\S]*?es: needs a native read`,
        ),
      );
  });
});

describe('the sign-in sheets page', () => {
  it('links each sheet as a PDF of one page, with a preview of its real size and alt text', async () => {
    const html = (await get(TOOL_PATHS.sheets)).body;
    for (const [file, label] of [
      ['entrisa-visitor-sign-in-sheet-v1', 'Download the visitor sign-in sheet (PDF, 1 page)'],
      [
        'entrisa-food-visitor-sign-in-sheet-v1',
        'Download the food plant visitor sign-in sheet (PDF, 1 page)',
      ],
      [
        'entrisa-contractor-sign-in-sheet-v1',
        'Download the contractor sign-in sheet (PDF, 1 page)',
      ],
    ] as const) {
      expect(html).toContain(`<a class="dl" href="/tools/${file}.pdf" download>${label}</a>`);
      const img = new RegExp(
        `<img src="/tools/${file}\\.png" width="(\\d+)" height="(\\d+)" alt="([^"]+)"`,
      ).exec(html);
      expect(img, file).not.toBeNull();
      expect([Number(img?.[1]), Number(img?.[2])]).toEqual([...PREVIEW_SIZE.landscape]);
      expect(img?.[3]?.length ?? 0).toBeGreaterThan(40);
    }
  });

  it('asks in FAQPage data exactly the questions it shows', async () => {
    const html = (await get(TOOL_PATHS.sheets)).body;
    const graph = JSON.parse(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}',
    ) as {
      '@graph': {
        '@type': string;
        mainEntity?: { name: string; acceptedAnswer: { text: string } }[];
      }[];
    };
    const data = graph['@graph'].find((node) => node['@type'] === 'FAQPage') ?? {
      '@type': 'none',
      mainEntity: [],
    };
    expect(data['@type']).toBe('FAQPage');
    const shown = [
      ...html.matchAll(
        /<details class="faq"><summary>([^<]*)<\/summary><p>([^<]*)<\/p><\/details>/g,
      ),
    ];
    const unescape = (s: string) =>
      s
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&');
    expect((data.mainEntity ?? []).map((q) => [q.name, q.acceptedAnswer.text])).toEqual(
      shown.map((m) => [unescape(m[1] ?? ''), unescape(m[2] ?? '')]),
    );
    expect(shown.length).toBe(SHEET_FAQ.length);
    expect(JSON.stringify(data)).not.toMatch(/rating|review/i);
  });
});

describe('the files', () => {
  it('are served with their type and a year’s immutable cache', async () => {
    const types = {
      pdf: 'application/pdf',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      png: 'image/png',
    };
    const names = TOOL_FILES.flatMap((f) => [f.name, ...(f.preview ? [f.preview] : [])]);
    for (const name of names) {
      const res = await app.inject({ method: 'GET', url: `/tools/${name}` });
      expect(res.statusCode, name).toBe(200);
      expect(res.headers['content-type'], name).toBe(
        types[name.split('.').pop() as keyof typeof types],
      );
      expect(res.headers['cache-control'], name).toBe('public, max-age=31536000, immutable');
    }
  });
});

describe('the previews', () => {
  it('are PNGs of the size the pages say', () => {
    for (const file of TOOL_FILES.filter((f) => f.preview)) {
      const png = readFileSync(
        new URL(`../../../web/public/tools/${file.preview ?? ''}`, import.meta.url),
      );
      const size = [png.readUInt32BE(16), png.readUInt32BE(20)];
      expect([[...PREVIEW_SIZE.landscape], [...PREVIEW_SIZE.portrait]], file.name).toContainEqual(
        size,
      );
    }
  });
});

describe('the template and questionnaire pages', () => {
  it('show the note in a box, and link the Word file and the PDF', async () => {
    const note = TEXT.NOTE.en;
    for (const path of [TOOL_PATHS.policy, TOOL_PATHS.health]) {
      expect((await get(path)).body, path).toContain(
        `<div class="note" role="note"><p>${note}</p></div>`,
      );
    }
    const policy = (await get(TOOL_PATHS.policy)).body;
    expect(policy).toContain(
      'href="/tools/entrisa-visitor-entry-procedure-template-v1.docx" download',
    );
    expect(policy).toContain(
      'href="/tools/entrisa-visitor-entry-procedure-template-v1.pdf" download',
    );
    expect(policy).toContain('href="https://www.sqfi.com/"');
  });

  it('links 21 CFR 117.10 at the eCFR, and says a "yes" stops sign-in on the phone', async () => {
    const html = (await get(TOOL_PATHS.health)).body;
    expect(html).toMatch(
      /<a href="https:\/\/www\.ecfr\.gov\/[^"]*section-117\.10" rel="noopener">Read 21 CFR 117\.10/,
    );
    expect(html).toContain('stops sign-in on a “yes”');
  });
});

describe('the QR poster maker', () => {
  it('shows the empty form on GET, posting to itself', async () => {
    const res = await get(TOOL_PATHS.poster);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(
      `<form class="poster-form" method="post" action="${TOOL_PATHS.poster}">`,
    );
    expect(res.body).toMatch(
      /<input type="url" id="link" name="link" required maxlength="300"[^>]*value=""/,
    );
    expect(res.body).not.toContain('<svg role="img"');
  });

  it('makes a poster for an https link: the code, the words, the link in full; never cached or indexed', async () => {
    const link = 'https://example.com/sign-in?site=Plant%201&x=<b>';
    const res = await post({ siteName: 'North <Plant> & Co', link, languages: 'en-es' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    expect(res.body).not.toContain('<link rel="canonical"');
    const svg = /<svg role="img"[^>]*viewBox="0 0 (\d+) (\d+)"[^>]*><path d="([^"]*)"/.exec(
      res.body,
    );
    const { size, data } = encode(link, { ecc: 'M', border: 2 });
    expect([Number(svg?.[1]), Number(svg?.[2])]).toEqual([size, size]);
    expect((svg?.[3] ?? '').match(/M/g)?.length).toBe(data.flat().filter(Boolean).length);
    expect(res.body).toContain('<p class="p-head">Sign in here</p>');
    expect(res.body).toContain('<p class="p-head" lang="es">Regístrese aquí</p>');
    expect(res.body).toContain('<p class="p-site">North &lt;Plant&gt; &amp; Co</p>');
    expect(res.body).toContain(
      `<p class="p-link">https://example.com/sign-in?site=Plant%201&amp;x=&lt;b&gt;</p>`,
    );
    expect(res.body).toContain('Poster made free at entrisa.com');
    expect(res.body).toContain(
      '<button class="cta" type="button" data-print hidden>Print poster</button>',
    );
    expect(res.body).toContain('Use your browser’s Print command');
  });

  it('is in English only unless Spanish is chosen', async () => {
    const res = await post({ link: 'https://example.com/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('Regístrese aquí');
  });

  it('refuses anything but a plain https link, and a site name over 60 characters', async () => {
    for (const link of [
      '',
      'http://example.com/',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'https://user:pass@example.com/',
      'https://user@example.com/',
      'https://exa mple.com/',
      'https:///path',
      `https://example.com/${'a'.repeat(281)}`,
    ]) {
      const res = await post({ link });
      expect(res.statusCode, link).toBe(400);
      expect(res.body, link).toContain('role="alert"');
      expect(res.body, link).not.toContain('<svg role="img"');
      expect(res.headers['cache-control'], link).toBe('no-store');
    }
    expect(`https://example.com/${'a'.repeat(280)}`.length).toBe(300);
    expect((await post({ link: `https://example.com/${'a'.repeat(280)}` })).statusCode).toBe(200);
    expect(
      (await post({ link: 'https://example.com/', siteName: 'x'.repeat(61) })).statusCode,
    ).toBe(400);
    expect(
      (await post({ link: 'https://example.com/', siteName: 'x'.repeat(60) })).statusCode,
    ).toBe(200);
  });

  it('takes the form from the website or the app, and from nowhere else', async () => {
    const form = { link: 'https://example.com/' };
    expect((await post(form, { origin: WEBSITE })).statusCode).toBe(200);
    expect((await post(form, { origin: APP })).statusCode).toBe(200);
    expect((await post(form, { origin: 'https://attacker.example' })).statusCode).toBe(403);
    expect((await post(form, { origin: 'https://entrisa.com.attacker.example' })).statusCode).toBe(
      403,
    );
    expect((await post(form, { origin: null })).statusCode).toBe(403);
  });

  it('refuses a body over 2 KB', async () => {
    const res = await post({ link: 'https://example.com/', siteName: 'x'.repeat(2100) });
    expect(res.statusCode).toBe(413);
  });

  it(`allows ${String(POSTER_RATE_LIMIT)} posters a minute from one address, then 429`, async () => {
    const from = '10.99.0.1';
    for (let i = 0; i < POSTER_RATE_LIMIT; i++)
      expect(
        (await post({ link: 'https://example.com/' }, { from })).statusCode,
        String(i + 1),
      ).toBe(200);
    expect((await post({ link: 'https://example.com/' }, { from })).statusCode).toBe(429);
    // Another address is not held up.
    expect((await post({ link: 'https://example.com/' })).statusCode).toBe(200);
  });

  it('logs no part of the form', async () => {
    const lines: string[] = [];
    const logged = await buildServer({
      db,
      publicUrl: APP,
      logLevel: 'trace',
      logStream: { write: (line: string) => lines.push(line) } as unknown as NodeJS.WritableStream,
    });
    const secret = 'https://example.com/a-link-that-must-not-be-logged';
    const res = await logged.inject({
      method: 'POST',
      url: TOOL_PATHS.poster,
      headers: {
        host: 'entrisa.com',
        origin: WEBSITE,
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: new URLSearchParams([
        ['link', secret],
        ['siteName', 'Secret Site Name'],
      ]).toString(),
    });
    await logged.close();
    expect(res.statusCode).toBe(200);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toMatch(/a-link-that-must-not-be-logged|Secret Site Name/);
  });
});
