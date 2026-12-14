// Copy rules (decision 0067, Lowry's rule 4) for the words the product itself
// shows and sends: every web catalog (visitor, staff, booking, auditor and any
// added later), the packet's and spreadsheets' labels, and every email. The
// public site and its files have their own check (seo.test.ts); this covers
// the app's text, which a site's people and its auditor read.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BANNED } from '../support/banned-phrases.ts';

/** Claims about Entrisa, and founder or launch wording, in English and Spanish. */
const CLAIMS =
  /cheapest|lowest price|\bthe only\b|\bel único\b|\bla única\b|el más barato|el precio más bajo|\bfounder|\blaunch|limited[- ]time/i;

const here = new URL('.', import.meta.url).pathname;
const i18n = join(here, '../../../web/src/i18n');
const FILES = [
  ...readdirSync(i18n)
    .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
    .map((f) => join(i18n, f)),
  join(here, '../../src/exports/labels.ts'),
  join(here, '../../src/email/templates.ts'),
];

/** The file's text without its comments, which are notes to us, not copy. */
const copyOf = (file: string) =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

describe.each(FILES)('%s', (file) => {
  it('claims no compliance, certification or outside review, and no ranking or launch', () => {
    const text = copyOf(file);
    expect(text).not.toMatch(BANNED);
    expect(text).not.toMatch(CLAIMS);
  });
});

it('reads the auditor catalogs and every other one', () => {
  expect(FILES.some((f) => f.endsWith('auditor-es.ts'))).toBe(true);
  expect(FILES.length).toBeGreaterThanOrEqual(12);
});
