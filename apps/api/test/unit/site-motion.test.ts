// The public site's motion (decision 0114, addenda 2026-12-27 and 2026-12-29).
// Nothing it does may draw text at part opacity (axe measured text caught
// mid-fade below AA) or blur anything (WebKit draws a blurred element slowly
// enough to double the front page's browser tests). Checked for every rule,
// so a rule added later is checked without anyone listing it:
// - No blur and no backdrop-filter anywhere on the front page.
// - The motion system (any selector naming motion-on or a View Transition
//   pseudo-element), and every animation it runs, leaves opacity and filter
//   alone and transitions neither, with one exception: opacity is allowed only
//   inside View Transition snapshot pseudo-elements during navigation.
// - No other rule transitions opacity, and no other animation changes it, but
//   the two that predate this system and are listed below with their reasons.
// The script and the styles name the same elements, and the script stays small.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { homePage } from '../../src/site/home.ts';

const APP = 'https://app.entrisa.test';
const SCRIPT = new URL('../../../web/public/site/motion-v3.js', import.meta.url);
/** Every style rule in a page's <style>: its selector and its declarations, at rule depth. */
const rules = (css: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: (m[1] ?? '').trim(),
    body: m[2] ?? '',
  }));
const styleOf = (html: string) =>
  [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)]
    .map((m) => m[1])
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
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

/** A selector made only of View Transition pseudo-elements (each comma-part names one). */
const snapshotOnly = (selector: string) => {
  const parts: string[] = [];
  let depth = 0;
  let part = '';
  for (const c of selector) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (c === ',' && depth === 0) {
      parts.push(part);
      part = '';
    } else part += c;
  }
  parts.push(part);
  return parts.every((part) => /::view-transition-(old|new)\(/.test(part));
};
/** The opacity the page used before this system, each for a reason of its own. */
const OLDER_OPACITY = {
  // The phone menu fades as it closes (menu-v3.js, decision 0117): the panel,
  // never the page's text, and only while it leaves.
  transitions: ['details.menu.menu-closing .menu-panel'],
  // "Three steps" on wide screens (decision 0114): a picture swaps whole, at a
  // step, and a step not at the middle of the screen is dimmed (still 4.5:1).
  keyframes: ['viz-first', 'viz-mid', 'viz-last', 'step-on'],
};
const OPACITY = /(^|;|\{)\s*opacity\s*:/;

describe('the front page’s motion', () => {
  const css = styleOf(homePage(APP));
  const all = rules(css);
  const motion = all.filter(
    (r) => r.selector.includes('motion-on') || r.selector.includes('view-transition'),
  );
  const runs = (r: { body: string }) =>
    [...r.body.matchAll(/animation(?:-name)?\s*:\s*([\w-]+)/g)]
      .map((m) => m[1] ?? '')
      .filter((name) => name !== 'none');

  it('blurs nothing, anywhere on the page', () => {
    expect(css).not.toMatch(/backdrop-filter|blur\(/);
  });

  it('never fades or filters: neither its rules nor the animations they run, but the snapshots', () => {
    expect(motion.length).toBeGreaterThanOrEqual(20);
    for (const r of motion) {
      expect(r.body, r.selector).not.toMatch(/(^|;)\s*(-webkit-)?filter\s*:/);
      expect(r.body, r.selector).not.toMatch(/transition[^;]*\b(opacity|filter|all)\b/);
      if (!snapshotOnly(r.selector)) expect(r.body, r.selector).not.toMatch(/(^|;)\s*opacity\s*:/);
    }
    const names = motion.flatMap(runs);
    expect(names).toContain('rise-in');
    expect(names).toContain('vt-in');
    for (const name of names) {
      const block = keyframes(css, name);
      expect(block, name).not.toBe('');
      expect(block, name).not.toMatch(/filter/);
      // A fade only where every rule that runs it is a snapshot's.
      const users = motion.filter((r) => runs(r).includes(name));
      if (!users.every((r) => snapshotOnly(r.selector))) expect(block, name).not.toMatch(/opacity/);
    }
  });

  it('fades nothing else on the page but the two older cases', () => {
    const fading = all
      .filter((r) => /transition[^;]*\b(opacity|all)\b/.test(r.body))
      .map((r) => r.selector);
    expect(fading).toEqual(OLDER_OPACITY.transitions);
    const fadingKeyframes = [...css.matchAll(/@keyframes ([\w-]+)\{/g)]
      .map((m) => m[1] ?? '')
      .filter((name) => OPACITY.test(keyframes(css, name)))
      .filter((name) => !/^vt-/.test(name));
    expect(fadingKeyframes.sort()).toEqual([...OLDER_OPACITY.keyframes].sort());
    // The vt- keyframes are run by snapshots only (checked above): none elsewhere.
    for (const r of all.filter((x) => !snapshotOnly(x.selector)))
      for (const name of runs(r)) expect(name, r.selector).not.toMatch(/^vt-/);
  });

  it('reveals the elements its script watches, all of them, and the script stays small', () => {
    const script = readFileSync(SCRIPT, 'utf8');
    const watched = /\$\$\(\s*'([^']+)'/.exec(script)?.[1] ?? '';
    const styled = /html\.motion-on :is\(([^)]+)\):not\(\.is-visible\)/.exec(css)?.[1] ?? '';
    expect(watched).not.toBe('');
    expect(styled).toBe(watched);
    // Small and vanilla: under 4 KB on the wire, no library.
    expect(gzipSync(script).length).toBeLessThan(4096);
    expect(script).not.toMatch(/\bimport\b|require\(/);
  });
});
