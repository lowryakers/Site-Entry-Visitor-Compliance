// Logo v2 (docs/brand/BRAND-GUIDE.md): every v2 SVG is plain path data, with
// each scale baked into its coordinates. Covers any -v2 (or later) logo file
// added to public/brand/ without anyone listing it here.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const BRAND = fileURLToPath(new URL('../../../web/public/brand/', import.meta.url));
const read = (name: string) => readFileSync(join(BRAND, name), 'utf8');

const TEAL = '#0B3B3C';
const WHITE = '#FFFFFF';
const SUNSET = '#FF6B35';
const SUNSET_DARK = '#C84314';

/** The fills each file draws, in order: the mark's paths, then the wordmark's seven. */
const word = (fill: string) => Array<string>(7).fill(fill);
const EXPECTED: Record<string, { box: string; fills: string[] }> = {
  'entrisa-mark-teal-v2.svg': { box: '0 0 100 100', fills: [TEAL, WHITE, WHITE, SUNSET, WHITE] },
  'entrisa-mark-none-v2.svg': { box: '0 0 100 100', fills: [TEAL, TEAL, SUNSET_DARK, TEAL] },
  'entrisa-mark-none-dark-v2.svg': { box: '0 0 100 100', fills: [WHITE, WHITE, SUNSET, WHITE] },
  'entrisa-logo-horizontal-teal-v2.svg': {
    box: '0 0 450.5 106',
    fills: [TEAL, WHITE, WHITE, SUNSET, WHITE, ...word(TEAL)],
  },
  'entrisa-logo-horizontal-none-v2.svg': {
    box: '6.148 5.55 444.352 92.58',
    fills: [TEAL, TEAL, SUNSET_DARK, TEAL, ...word(TEAL)],
  },
  'entrisa-logo-horizontal-none-dark-v2.svg': {
    box: '6.148 5.55 444.352 92.58',
    fills: [WHITE, WHITE, SUNSET, WHITE, ...word(WHITE)],
  },
  'entrisa-logo-horizontal-one-color-v2.svg': {
    box: '6.148 5.55 444.352 92.58',
    fills: [TEAL, TEAL, TEAL, TEAL, ...word(TEAL)],
  },
};

const logoFiles = readdirSync(BRAND).filter((n) =>
  /^entrisa-(mark|logo)-.*-v([2-9]|\d\d+)\.svg$/.test(n),
);
const paths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)" fill="(#[0-9A-F]{6})"\/>/g)];
/** Every number in a path, in order, with the command letters. */
const tokens = (d: string) => d.match(/[A-Za-z]|-?\d*\.?\d+/g) ?? [];

/** Checks that `scaled` is `source` with every point scaled by k around (cx, cy), radii by k. */
function expectScaled(source: string, scaled: string, k: number, cx: number, cy: number) {
  const a = tokens(source);
  const b = tokens(scaled);
  expect(b.length).toBe(a.length);
  let cmd = '';
  let arg = 0;
  for (let i = 0; i < a.length; i++) {
    const t = a[i] ?? '';
    if (/[A-Za-z]/.test(t)) {
      expect(b[i]).toBe(t);
      cmd = t;
      arg = 0;
      continue;
    }
    const v = Number(t);
    const w = Number(b[i]);
    let want: number;
    if (cmd === 'A') {
      // rx ry rotation large-arc sweep x y
      want = arg < 2 ? v * k : arg < 5 ? v : arg === 5 ? cx + (v - cx) * k : cy + (v - cy) * k;
    } else if (cmd === 'H') want = cx + (v - cx) * k;
    else if (cmd === 'V') want = cy + (v - cy) * k;
    else want = arg % 2 === 0 ? cx + (v - cx) * k : cy + (v - cy) * k;
    expect(
      Math.abs(w - want),
      `${cmd} argument ${String(arg)}: ${String(w)} vs ${String(want)}`,
    ).toBeLessThan(1e-3);
    arg++;
  }
}

describe('logo v2 artwork', () => {
  it('has every file of the approved set', () => {
    expect(logoFiles.sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(logoFiles)('%s holds only path and g elements, no transform, rect or stroke', (name) => {
    const svg = read(name);
    const elements = [...svg.matchAll(/<([a-zA-Z][\w:-]*)\b/g)].map((m) => m[1]);
    expect(elements[0]).toBe('svg');
    expect(new Set(elements.slice(1))).toEqual(
      new Set(name.includes('-logo-') ? ['g', 'path'] : ['path']),
    );
    expect(svg).not.toMatch(/\btransform=|<rect\b|\bstroke[\w-]*=|<use\b|<style\b|\bstyle=/);
    // Paths carry only d and fill; groups carry nothing.
    expect(svg.match(/<path\b/g)?.length).toBe(paths(svg).length);
    expect(svg.match(/<g\b/g)?.length ?? 0).toBe(svg.match(/<g>/g)?.length ?? 0);
  });

  it.each(Object.entries(EXPECTED))(
    '%s has its viewBox, size and fills',
    (name, { box, fills }) => {
      const svg = read(name);
      const [, , w, h] = box.split(' ');
      expect(svg).toContain(`width="${w ?? ''}" height="${h ?? ''}" viewBox="${box}"`);
      expect(paths(svg).map((m) => m[2])).toEqual(fills);
      if (name.includes('-logo-')) expect(svg.match(/<g>/g)?.length, 'mark, then wordmark').toBe(2);
    },
  );

  it('draws the no-tile mark as the teal mark’s glyph scaled 1.3x around its centre', () => {
    const glyph = paths(read('entrisa-mark-teal-v2.svg'))
      .slice(1)
      .map((m) => m[1] ?? '');
    for (const name of ['entrisa-mark-none-v2.svg', 'entrisa-mark-none-dark-v2.svg']) {
      const none = paths(read(name)).map((m) => m[1] ?? '');
      glyph.forEach((d, i) => {
        expectScaled(d, none[i] ?? '', 1.3, 50, 50);
      });
    }
  });

  it('builds each lockup from its mark scaled 1.06x, and one shared wordmark', () => {
    const mark = (name: string) => paths(read(name)).map((m) => m[1] ?? '');
    const lockups: [string, string][] = [
      ['entrisa-logo-horizontal-teal-v2.svg', 'entrisa-mark-teal-v2.svg'],
      ['entrisa-logo-horizontal-none-v2.svg', 'entrisa-mark-none-v2.svg'],
      ['entrisa-logo-horizontal-none-dark-v2.svg', 'entrisa-mark-none-dark-v2.svg'],
      ['entrisa-logo-horizontal-one-color-v2.svg', 'entrisa-mark-none-v2.svg'],
    ];
    const words = mark('entrisa-logo-horizontal-teal-v2.svg').slice(5);
    expect(words.length).toBe(7);
    for (const [lockup, source] of lockups) {
      const all = mark(lockup);
      const marks = mark(source);
      marks.forEach((d, i) => {
        expectScaled(d, all[i] ?? '', 1.06, 0, 0);
      });
      expect(all.slice(marks.length), lockup).toEqual(words);
    }
  });
});
