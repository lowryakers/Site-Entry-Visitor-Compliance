// Copy rules (decision 0079, the owner's answers of December 14, 2026). The ban
// is on claims about Entrisa in marketing and comparisons: "the only tool
// that…", "the cheapest", "lowest price", "SQF compliant", certification or
// outside review, in English and Spanish ("el único", "el más barato", "el
// precio más bajo"). "Solo" is not banned ("un solo precio").
//
// What is checked, and how hard:
// - The marketing site: every registry page except the legal documents (with
//   delivery scheduling and the demo on and off, attributes and JSON-LD
//   included) and /llms.txt. Here the words "only", "cheapest" and "lowest"
//   are not used at all, as well as the claims.
// - UI copy (apps/web/src/i18n) and emails (src/email/templates.ts): the claims.
//   Limiting words such as "sign with my typed name only" are not claims.
// A page added to the registry, a catalog file or a template is covered
// without anyone extending this file.
//
// What is not checked, by path:
// - /terms, /privacy, /dpa (legal/terms, legal/privacy, legal/dpa): limiting
//   words in legal text are not claims, and the owner keeps that wording.
// - The comparison data, src/site/feature-matrix.ts, and its downloads
//   /compare.json and /compare.md: its vendor notes and plan names describe
//   competitors' plans word for word ("is Pro only", "lowest-priced plan");
//   they are not claims about us. Its strings are taken out of the comparison
//   pages before those are checked; the pages' own words are still checked.
import { readdirSync, readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { MATRIX } from '../../src/site/feature-matrix.ts';
import { PLAIN_TERMS_LINES, PLAIN_TERMS_TEXT } from '../../src/site/plain-terms.ts';
import { PRICING_TEXT } from '../../src/site/pricing.ts';
import { NOINDEX_PAGES, publicPagesFor } from '../../src/site/registry.ts';
import { BANNED as BANNED_PHRASES } from '../support/banned-phrases.ts';
import { runtimeDatabase } from '../support/db.ts';

/** Claims about Entrisa, anywhere it speaks: site, UI and emails. */
const CLAIMS =
  /\b(?:the|our) only\b|\bonly (?:\w+ ){0,2}(?:tool|app|software|product|platform|solution|system|one)s? (?:that|which|to|for|with|in)\b|\bcheapest\b|\blowest(?:[- ]priced)?\b|\bSQF[- ]?compliant\b|\bcertified\b|\bcertification\b|\breviewed by\b|(?:^|[^\p{L}])(?:el|la) únic[oa](?![\p{L}])|\bm[aá]s barat[oa]s?(?![\p{L}])|\bprecio m[aá]s bajo\b/iu;
/** On the marketing site the words themselves are not used either. */
const SITE_WORDS = /\b(?:only|cheapest|lowest)\b/i;

/** Legal documents: not checked (owner, December 14, 2026). */
const LEGAL_PATHS = new Set(['/terms', '/privacy', '/dpa']);

/** Every string in the comparison data, longest first, to take out of a page. */
const MATRIX_STRINGS: readonly string[] = (() => {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      if (v.length > 3) out.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(MATRIX);
  return [...out].sort((a, b) => b.length - a.length);
})();

/** What a reader or a search engine gets: style sheets and code comments left
 * out, entities decoded, whitespace and line breaks as one space. */
const readable = (body: string) =>
  body
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/&#39;|&rsquo;|&#x27;/g, "'")
    .replace(/&quot;|\\"/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

/** The first match of any of the patterns, with its surroundings, or null. */
function firstMatch(text: string, ...patterns: RegExp[]): string | null {
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) return `"${m[0]}" in …${text.slice(Math.max(0, m.index - 60), m.index + 60)}…`;
  }
  return null;
}
const siteProblem = (text: string) => firstMatch(text, SITE_WORDS, CLAIMS, BANNED_PHRASES);

/** A source file's text with its comments taken out. */
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

const apps: FastifyInstance[] = [];
const variants = [
  { scheduling: false, demo: false },
  { scheduling: true, demo: true },
];
let db: Database;
beforeAll(async () => {
  db = runtimeDatabase();
  for (const v of variants)
    apps.push(
      await buildServer({
        db,
        logLevel: 'silent',
        schedulingEnabled: v.scheduling,
        demoEnabled: v.demo,
      }),
    );
});
afterAll(async () => {
  for (const app of apps) await app.close();
  await db.destroy();
});

describe('copy rules (decision 0079)', () => {
  it('no marketing page or /llms.txt says "only", "cheapest" or "lowest", or makes a claim', async () => {
    let checked = 0;
    for (const [i, app] of apps.entries()) {
      const paths = [
        ...[...publicPagesFor({ scheduling: variants[i]?.scheduling ?? false }), ...NOINDEX_PAGES]
          .map((p) => p.path)
          .filter((path) => !LEGAL_PATHS.has(path)),
        '/llms.txt',
      ];
      for (const path of paths) {
        const res = await app.inject({
          method: 'GET',
          url: path,
          headers: { host: 'entrisa.test' },
        });
        expect(res.statusCode, path).toBe(200);
        let text = readable(res.body);
        for (const s of MATRIX_STRINGS) text = text.split(s).join(' ');
        expect(siteProblem(text), path).toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  it('no UI catalog or email template makes a claim', () => {
    const i18n = new URL('../../../web/src/i18n/', import.meta.url);
    const files = [
      ...readdirSync(i18n)
        .filter((f) => f.endsWith('.ts'))
        .map((f) => new URL(f, i18n)),
      new URL('../../src/email/templates.ts', import.meta.url),
    ];
    expect(files.length).toBeGreaterThan(6);
    for (const file of files)
      expect(
        firstMatch(withoutComments(readFileSync(file, 'utf8')), CLAIMS, BANNED_PHRASES),
        file.pathname,
      ).toBeNull();
  });

  it('keeps the pricing and plain terms lines whole in English and Spanish, and within the rules', () => {
    const pairs: [string, { en: unknown; es: unknown }][] = [
      ...Object.entries(PRICING_TEXT),
      ...Object.entries(PLAIN_TERMS_TEXT),
      ...PLAIN_TERMS_LINES.map((line, i): [string, { en: string; es: string }] => [
        `line ${String(i)}`,
        line,
      ]),
    ];
    for (const [key, pair] of pairs) {
      // A "Not included" item is [item, why]: both halves are checked (decision 0111).
      const lines = (v: unknown) => [v].flat(2).filter((x): x is string => typeof x === 'string');
      const en = lines(pair.en);
      const es = lines(pair.es);
      expect(es.length, key).toBe(en.length);
      for (const [j, line] of en.entries()) {
        expect(line.trim(), key).not.toBe('');
        expect(es[j]?.trim(), key).not.toBe('');
        expect(es[j], key).not.toBe(line);
        expect(siteProblem(line), key).toBeNull();
        expect(firstMatch(es[j] ?? '', CLAIMS), key).toBeNull();
      }
    }
  });

  it('the check itself finds the words and claims, and passes look-alikes', () => {
    for (const bad of [
      'Text-message alerts are the only extras.',
      'Only an owner manages billing.',
      'The cheapest plan',
      'the lowest paid plans',
      'Entrisa is SQF compliant.',
      'SQF-compliant sign-in',
      'Certified for audits',
      'Reviewed by an attorney.',
    ])
      expect(siteProblem(bad), bad).not.toBeNull();
    for (const claim of [
      'Entrisa is the only tool that keeps the wording.',
      'The only visitor app for food plants',
      'Our only rival',
      'The lowest price for plants',
      'Entrisa es el único sistema que guarda el texto.',
      'La única herramienta',
      'El más barato del mercado',
      'el precio más bajo',
    ])
      expect(firstMatch(claim, CLAIMS), claim).not.toBeNull();
    for (const fine of [
      'Sign with my typed name only.',
      'Only if “{question}” is “{answer}”',
      'Entrisa tiene un solo precio por ubicación.',
      'No se ofrece hoy. Solo correo.',
      'in a secure, HttpOnly cookie',
      'a certificate of insurance',
      'your own legal compliance',
    ])
      expect(firstMatch(fine, CLAIMS, BANNED_PHRASES), fine).toBeNull();
    expect(siteProblem('in a secure, HttpOnly cookie, a certificate of insurance')).toBeNull();
    expect(readable('it&#39;s &quot;passed&quot;\n  and')).toBe('it\'s "passed" and');
  });
});
