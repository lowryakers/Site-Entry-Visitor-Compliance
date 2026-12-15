// INVARIANT: a browser test that waits for a message to appear finds that
// message, not a longer one that contains it. Playwright's getByText matches a
// case-insensitive substring, so getByText('Saved') passed on "Unsaved
// changes" while a save was still in flight, and the test's reload cancelled
// it (PR #126). Any getByText(catalog['key']) whose text sits inside another
// message of the same catalogs must say { exact: true }. A check that a
// message is absent (.toHaveCount(0), .not.) is left loose on purpose: there
// the substring match is the stricter one. Walks every file in apps/web/e2e,
// so a test or a message added later is checked without editing this file.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bookingEn } from '../../../web/src/i18n/booking-en.ts';
import { bookingEs } from '../../../web/src/i18n/booking-es.ts';
import { en } from '../../../web/src/i18n/en.ts';
import { es } from '../../../web/src/i18n/es.ts';
import { staffEn } from '../../../web/src/i18n/staff-en.ts';
import { staffEs } from '../../../web/src/i18n/staff-es.ts';

const e2eDir = fileURLToPath(new URL('../../../web/e2e/', import.meta.url));
const catalogs: Record<string, string>[] = [
  { ...en, ...staffEn, ...bookingEn },
  { ...es, ...staffEs, ...bookingEs },
];

/** Other keys whose message contains this key's message, in either language. */
function containedIn(key: string): string[] {
  const found = new Set<string>();
  for (const catalog of catalogs) {
    const text = catalog[key]?.toLowerCase();
    if (!text) continue;
    for (const [other, value] of Object.entries(catalog)) {
      if (other !== key && value.toLowerCase().includes(text)) found.add(other);
    }
  }
  return [...found];
}

/** `file:line key (also inside: …)` for each loose positive getByText. */
function looseMatches(source: string, file: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/getByText\(\s*\w+\['([\w.]+)'\]\s*(,[^)]*)?\)/g)) {
    if (m[2]?.includes('exact')) continue;
    const start = m.index;
    const end = source.indexOf(';', start);
    const statement = source.slice(start, end === -1 ? undefined : end);
    if (/\.toHaveCount\(0\)|\.not\./.test(statement)) continue;
    const key = m[1] ?? '';
    const others = containedIn(key);
    if (others.length === 0) continue;
    const line = source.slice(0, start).split('\n').length;
    out.push(`${file}:${line} ${key} (also inside: ${others.slice(0, 3).join(', ')})`);
  }
  return out;
}

describe('browser tests find the message they wait for, not one containing it', () => {
  it('finds catalog keys that sit inside other messages (the check itself works)', () => {
    expect(
      looseMatches("await expect(page.getByText(m['setup.saved'])).toBeVisible();", 'x'),
    ).toEqual([expect.stringContaining('x:1 setup.saved')]);
    expect(
      looseMatches(
        "await expect(page.getByText(m['setup.saved'], { exact: true })).toBeVisible();",
        'x',
      ),
    ).toEqual([]);
    expect(
      looseMatches("await expect(page.getByText(m['setup.saved'])).toHaveCount(0);", 'x'),
    ).toEqual([]);
  });

  it('every positive getByText(catalog[key]) in apps/web/e2e is exact when it must be', () => {
    const files = readdirSync(e2eDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    const loose = files.flatMap((f) => looseMatches(readFileSync(join(e2eDir, f), 'utf8'), f));
    expect(loose).toEqual([]);
  });
});
