// INVARIANT: every English string and its Spanish keep the same {placeholders}
// (and {{fields}}), so a translation never drops a name, a date or a count, or
// shows a raw {placeholder}. Covers the web app's three catalogs, the export
// labels, and every { en, es } pair exported from the API's source, found by
// walking each module's exports: a key or a module added later is checked
// without anyone extending this file.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bookingEn } from '../../../web/src/i18n/booking-en.ts';
import { bookingEs } from '../../../web/src/i18n/booking-es.ts';
import { en } from '../../../web/src/i18n/en.ts';
import { es } from '../../../web/src/i18n/es.ts';
import { staffEn } from '../../../web/src/i18n/staff-en.ts';
import { staffEs } from '../../../web/src/i18n/staff-es.ts';
import { EXPORT_LABELS } from '../../src/exports/labels.ts';

const placeholders = (s: string) => [...s.matchAll(/\{+(\w+)\}+/g)].map((m) => m[1]).sort();

/** Keys whose English and Spanish name different placeholders. */
function mismatches(english: Record<string, string>, spanish: Record<string, string>): string[] {
  return Object.keys(english)
    .filter(
      (k) =>
        JSON.stringify(placeholders(english[k] ?? '')) !==
        JSON.stringify(placeholders(spanish[k] ?? '')),
    )
    .map((k) => `${k}: ${english[k] ?? ''} | ${spanish[k] ?? ''}`);
}

describe('placeholders match between English and Spanish', () => {
  it.each([
    ['en.ts / es.ts', en, es],
    ['staff-en.ts / staff-es.ts', staffEn, staffEs],
    ['booking-en.ts / booking-es.ts', bookingEn, bookingEs],
    ['export labels', EXPORT_LABELS.en, EXPORT_LABELS.es],
  ] as const)('web and export catalogs: %s', (_name, english, spanish) => {
    expect(Object.keys(english).length).toBeGreaterThan(10);
    expect(mismatches(english, spanish)).toEqual([]);
  });

  // Every catalog pair in the web app's i18n folder, found by name (x-en.ts and
  // x-es.ts), so a catalog added later is checked without listing it here.
  it('every web catalog pair, found by file name', async () => {
    const dir = fileURLToPath(new URL('../../../web/src/i18n/', import.meta.url));
    const pairs = readdirSync(dir)
      .map((f) => /^(\w+)-en\.ts$/.exec(f)?.[1])
      .filter((name): name is string => name !== undefined);
    expect(pairs).toContain('kiosk');
    const only = async (file: string) =>
      Object.values((await import(join(dir, file))) as Record<string, unknown>).find(
        (v): v is Record<string, string> => typeof v === 'object' && v !== null,
      ) ?? {};
    for (const name of pairs) {
      const english = await only(`${name}-en.ts`);
      const spanish = await only(`${name}-es.ts`);
      expect(Object.keys(spanish).sort(), `${name}-es.ts has every key`).toEqual(
        Object.keys(english).sort(),
      );
      expect(mismatches(english, spanish), name).toEqual([]);
    }
  });

  it('every { en, es } pair exported from the API source', async () => {
    const src = fileURLToPath(new URL('../../src/', import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      // main.ts starts the server: the one module with work to do on import.
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && f !== 'main.ts')
      .sort();
    const bad: string[] = [];
    let pairs = 0;
    const seen = new WeakSet<object>();
    const walk = (v: unknown, path: string) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      const o = v as Record<string, unknown>;
      if (typeof o.en === 'string' && typeof o.es === 'string') {
        pairs++;
        if (JSON.stringify(placeholders(o.en)) !== JSON.stringify(placeholders(o.es)))
          bad.push(`${path}: ${o.en} | ${o.es}`);
        return;
      }
      for (const [k, child] of Object.entries(o)) walk(child, `${path}.${k}`);
    };
    for (const file of files) {
      const mod = (await import(join(src, file))) as Record<string, unknown>;
      for (const [name, value] of Object.entries(mod))
        walk(value, `${relative(src, join(src, file))} ${name}`);
    }
    expect(pairs).toBeGreaterThan(500);
    expect(bad).toEqual([]);
  }, 60_000);
});
