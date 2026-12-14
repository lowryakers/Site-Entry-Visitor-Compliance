// Copy rules for the public site and the legal documents (decision 0069): no
// "only", "cheapest", "lowest" or "SQF compliant", and no claim of compliance,
// certification or outside review. Checked on what a reader gets: every page in
// the registry (with delivery scheduling and the demo on and off), the JSON-LD
// and attributes inside them, and the downloads. A page added to the registry
// is covered without anyone extending this file.
//
// The legal documents are checked as served, so the versions in force are
// covered. Earlier versions are frozen records of what someone accepted and
// stay as they were; they are not served, so they are not checked.
import { readdirSync } from 'node:fs';
import { LEGAL_DOCUMENTS, LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { PLAIN_TERMS_LINES, PLAIN_TERMS_TEXT } from '../../src/site/plain-terms.ts';
import { PRICING_TEXT } from '../../src/site/pricing.ts';
import { publicPagesFor } from '../../src/site/registry.ts';
import { runtimeDatabase } from '../support/db.ts';

/** Banned words, and claims the site never makes. "HttpOnly" and "certificate
 * of insurance" are not matches: they are a cookie setting and a document. */
const BANNED =
  /\b(?:only|cheapest|lowest)\b|\bSQF[- ]?compliant\b|\bcompliant\b|\bcertified\b|\bcertification\b|\battorneys?\b|\blawyers?\b|\bCPAs?\b|\breviewed by\b/i;

/**
 * Sentences in the legal documents in force that still say "only". Changing a
 * legal sentence is the owner's decision, so each waits here for his answer
 * (decision 0069 lists the proposed rewording). The list may shrink, never
 * grow: an entry that no longer appears fails the test, so it is removed the
 * day its sentence changes.
 */
const PENDING_OWNER_ANSWER: readonly { path: string; text: string }[] = [
  { path: '/terms', text: 'We use it only to provide' },
  { path: '/privacy', text: 'as controller, only to show how Entrisa works' },
  { path: '/privacy', text: 'are kept only as "passed"' },
  { path: '/privacy', text: 'the site is told only that the' },
  { path: '/privacy', text: 'Only to run Entrisa for the customer' },
  { path: '/privacy', text: 'never kept as answers: only "passed"' },
  { path: '/privacy', text: 'itself, not only in the application' },
  { path: '/dpa', text: 'processes Visitor Data only to provide' },
  { path: '/dpa', text: 'process Visitor Data only on Customer' },
  { path: '/dpa', text: 'append-only storage of signed' },
  { path: '/dpa', text: 'use only the subprocessors listed' },
];

/** Downloads other pages offer. */
const DOWNLOADS = ['/llms.txt', '/compare.json', '/compare.md'];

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

/** The first banned match with its surroundings, or null. */
function firstBanned(text: string): string | null {
  const m = BANNED.exec(text);
  return m ? `"${m[0]}" in …${text.slice(Math.max(0, m.index - 60), m.index + 60)}…` : null;
}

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

describe('banned words and claims (decision 0069)', () => {
  it('no public page, legal document in force or download uses them', async () => {
    const seenPending = new Set<string>();
    let checked = 0;
    for (const [i, app] of apps.entries()) {
      const paths = [
        ...publicPagesFor({ scheduling: variants[i]?.scheduling ?? false }).map((p) => p.path),
        ...DOWNLOADS,
      ];
      for (const path of paths) {
        const res = await app.inject({ method: 'GET', url: path, headers: { host: 'entrisa.test' } });
        expect(res.statusCode, path).toBe(200);
        let text = readable(res.body);
        for (const pending of PENDING_OWNER_ANSWER.filter((p) => p.path === path)) {
          if (text.includes(pending.text)) seenPending.add(`${pending.path} ${pending.text}`);
          text = text.split(pending.text).join(' ');
        }
        expect(firstBanned(text), path).toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
    // Every pending sentence is still there; once one is reworded, delete its entry.
    expect(
      PENDING_OWNER_ANSWER.map((p) => `${p.path} ${p.text}`).filter((k) => !seenPending.has(k)),
    ).toEqual([]);
  });

  it('serves the legal versions in force, and keeps every earlier version on file', async () => {
    for (const doc of LEGAL_DOCUMENTS) {
      const res = await apps[0]?.inject({ method: 'GET', url: `/${doc}`, headers: { host: 'entrisa.test' } });
      expect(res?.statusCode).toBe(200);
      expect(res?.body).toContain(`Version ${LEGAL_VERSIONS[doc]}.`);
    }
    // The versions that came before stay, so what someone accepted can be shown.
    const files = (doc: string) => readdirSync(new URL(`../../../../legal/${doc}/`, import.meta.url));
    expect(files('terms')).toEqual(expect.arrayContaining(['2026-12.md', '2026-12-2.md', '2026-12-3.md', '2026-12-4.md']));
    expect(files('privacy')).toEqual(
      expect.arrayContaining(['2026-12.md', '2026-12-5.md', '2026-12-6.md', '2026-12-8.md']),
    );
  });

  it('keeps the pricing and plain terms lines whole in English and Spanish, and free of the banned words', () => {
    const pairs: [string, { en: string | readonly string[]; es: string | readonly string[] }][] = [
      ...Object.entries(PRICING_TEXT),
      ...Object.entries(PLAIN_TERMS_TEXT),
      ...PLAIN_TERMS_LINES.map((line, i): [string, { en: string; es: string }] => [`line ${String(i)}`, line]),
    ];
    for (const [key, pair] of pairs) {
      const en = ([] as string[]).concat(pair.en);
      const es = ([] as string[]).concat(pair.es);
      expect(es.length, key).toBe(en.length);
      for (const [j, line] of en.entries()) {
        expect(line.trim(), key).not.toBe('');
        expect(es[j]?.trim(), key).not.toBe('');
        expect(es[j], key).not.toBe(line);
        expect(firstBanned(line), key).toBeNull();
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
      'Fully compliant with OSHA',
      'Certified for audits',
      'Reviewed by an attorney.',
      'Our CPA checked it.',
    ])
      expect(firstBanned(bad), bad).not.toBeNull();
    for (const fine of [
      'in a secure, HttpOnly cookie',
      'a certificate of insurance',
      'Certificates of insurance',
      'your own legal compliance',
      'one site, one price',
    ])
      expect(firstBanned(fine), fine).toBeNull();
    expect(readable('it&#39;s &quot;passed&quot;\n  and')).toBe('it\'s "passed" and');
  });
});
