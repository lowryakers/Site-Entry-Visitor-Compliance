// The public site's palette (decision 0114), read from the :root block every
// public page sends: the approved values, the same on every page, and none of
// the old palette left in the front page's rules. Its colour pairs are checked
// in test/invariants/contrast.test.ts; each accent's real uses, against what is
// really behind them, in apps/web/e2e/home-contrast.spec.ts.
import { describe, expect, it } from 'vitest';
import { homePage } from '../../src/site/home.ts';
import { legalPage } from '../../src/site/pages.ts';

const APP = 'https://app.entrisa.test';
const root = (html: string) => {
  const block = /:root\{([\s\S]*?)\}/.exec(html)?.[1] ?? '';
  return new Map(
    [...block.matchAll(/(--[\w-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2]]),
  );
};

describe('the public site palette', () => {
  it('is the approved Deep Teal, Soft Warm White and Sunset Orange, on every public page', () => {
    const tokens = root(homePage(APP));
    expect(Object.fromEntries(tokens)).toMatchObject({
      '--teal': '#0B3B3C',
      '--teal-700': '#082D2E',
      '--teal-900': '#062122',
      '--stage-light': '#135557',
      '--paper': '#F6F4EF',
      '--paper-2': '#ECE9E0',
      '--line': '#DAD5C9',
      '--ink': '#0B3B3C',
      '--text': '#0B3B3C',
      '--ink-2': '#134A4C',
      '--muted': '#3D5758',
      '--accent': '#C84314',
      '--accent-700': '#A8370F',
      '--accent-on-dark': '#FF6B35',
      '--accent-tint': '#F9ECE4',
      '--accent-border': '#EED5C7',
    });
    expect(homePage(APP)).toContain('--glass:rgba(246,244,239,.94)');
    expect(root(legalPage('terms', APP))).toEqual(tokens);
  });

  it('leaves no colour of the old palette in the public site’s rules', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(homePage(APP))?.[1]?.toUpperCase() ?? '';
    expect(style).toContain(':ROOT{');
    for (const old of [
      '#036E7E',
      '#02586A',
      '#0A8396',
      '#5FCFBC',
      'RGBA(3,110,126',
      'RGBA(95,207,188',
    ])
      expect(style, old).not.toContain(old);
    // Nor in the front page's markup (the sample avatars' inline colours).
    const body = homePage(APP).slice(homePage(APP).indexOf('<body>')).toUpperCase();
    expect(body).not.toContain('#036E7E');
  });
});
