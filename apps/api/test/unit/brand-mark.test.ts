// The PDFs draw Entrisa's mark from the brand file itself, exactly.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { entrisaMark, MARK_FILE, parseMark } from '../../src/exports/brand-mark.ts';

describe('the Entrisa mark in PDFs', () => {
  it('is every path of the brand file, with its own colours and offset', () => {
    const svg = readFileSync(MARK_FILE, 'utf8');
    const mark = entrisaMark();
    expect(mark.size).toBe(100);
    expect(mark.paths.length).toBe((svg.match(/<path /g) ?? []).length);
    for (const p of mark.paths) expect(svg).toContain(`<path d="${p.d}" fill="${p.fill}"/>`);
    expect(mark.paths.map((p) => p.fill)).toEqual(['#036E7E', ...Array<string>(4).fill('#FFFFFF')]);
    expect(mark.translate).toEqual([1.945, 0]);
  });

  it('refuses a file that is not the plain square mark, rather than draw something else', () => {
    expect(() =>
      parseMark('<svg viewBox="0 0 100 50"><path d="M0 0" fill="#000000"/></svg>'),
    ).toThrow();
    expect(() => parseMark('<svg viewBox="0 0 100 100"></svg>')).toThrow();
  });
});
