// The front page's motion (decision 0114, addendum 2026-12-27). Nothing it
// does may draw text at part opacity (axe measured text caught mid-fade below
// AA) or blur it (WebKit draws a blurred element slowly enough to double the
// front page's browser tests): every rule that applies only with motion on
// (any selector naming motion-on), and every animation such a rule runs,
// leaves opacity and filter alone, and transitions neither. A
// rule added later is checked without anyone listing it. The script and the
// styles name the same elements, and the script stays small.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { homePage } from '../../src/site/home.ts';

const APP = 'https://app.entrisa.test';
const SCRIPT = new URL('../../../web/public/site/motion-v1.js', import.meta.url);
/** Every style rule in a page's <style>: its selector and its declarations, at rule depth. */
const rules = (css: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: (m[1] ?? '').trim(),
    body: m[2] ?? '',
  }));
const styleOf = (html: string) =>
  [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
/** A @keyframes block's text, by name. */
const keyframes = (css: string, name: string) => {
  const start = css.indexOf(`@keyframes ${name}{`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  return '';
};

describe('the front page’s motion', () => {
  const css = styleOf(homePage(APP));
  const motion = rules(css).filter((r) => r.selector.includes('motion-on'));

  it('never changes opacity or filter: neither its rules nor the animations they run', () => {
    expect(motion.length).toBeGreaterThanOrEqual(4);
    for (const r of motion) {
      expect(r.body, r.selector).not.toMatch(/(^|;)\s*(-webkit-)?(opacity|filter)\s*:/);
      expect(r.body, r.selector).not.toMatch(/transition[^;]*\b(opacity|filter|all)\b/);
    }
    const names = motion.flatMap((r) =>
      [...r.body.matchAll(/animation(?:-name)?\s*:\s*([\w-]+)/g)].map((m) => m[1] ?? ''),
    );
    expect(names).toContain('rise-in');
    for (const name of names) {
      const block = keyframes(css, name);
      expect(block, name).not.toBe('');
      expect(block, name).not.toMatch(/opacity|filter/);
    }
  });

  it('reveals the elements its script watches, all of them, and the script stays small', () => {
    const script = readFileSync(SCRIPT, 'utf8');
    const watched = /querySelectorAll\('([^']+)'\)/.exec(script)?.[1] ?? '';
    const styled = /html\.motion-on :is\(([^)]+)\):not\(\.is-visible\)/.exec(css)?.[1] ?? '';
    expect(watched).not.toBe('');
    expect(styled).toBe(watched);
    expect(Buffer.byteLength(script)).toBeLessThan(2048);
  });
});
