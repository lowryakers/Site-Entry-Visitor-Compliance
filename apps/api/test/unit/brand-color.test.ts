// A site's brand color and welcome line: parsing, WCAG contrast, and the
// plain-text rules. The browser's preview and the API run this same code.
import {
  AA,
  contrastRatio,
  formatRatio,
  INK,
  normalizeBrandColor,
  normalizeWelcome,
  pickTextColor,
  suggestBrandColor,
  WHITE,
} from '@app/shared/brand-color';
import { describe, expect, it } from 'vitest';

describe('parsing a color', () => {
  it.each([
    ['#1a73e8', '#1A73E8'],
    ['1A73E8', '#1A73E8'],
    [' #1A73E8 ', '#1A73E8'],
  ])('accepts %j as %s', (input, stored) => {
    expect(normalizeBrandColor(input)).toBe(stored);
  });
  it.each(['#abc', 'red', 'rgb(0,0,0)', '#1A73E8FF', '', '#GGGGGG', '#1A 73E8', '##1A73E8'])(
    'refuses %j',
    (input) => {
      expect(normalizeBrandColor(input)).toBeNull();
    },
  );
});

describe('contrast, WCAG 2.x', () => {
  it('matches known values', () => {
    expect(contrastRatio('#000000', WHITE)).toBeCloseTo(21, 5);
    expect(contrastRatio('#0F766E', WHITE)).toBeCloseTo(5.47, 2);
    expect(contrastRatio('#767676', WHITE)).toBeCloseTo(4.54, 2);
    expect(contrastRatio(WHITE, '#767676')).toBe(contrastRatio('#767676', WHITE));
  });

  it('chooses white on dark backgrounds and the app’s ink on light ones', () => {
    expect(pickTextColor('#0F766E')).toMatchObject({ text: WHITE, ok: true });
    expect(pickTextColor('#FFD400')).toMatchObject({ text: INK, ok: true });
    expect(pickTextColor('#000000').text).toBe(WHITE);
    expect(pickTextColor(WHITE).text).toBe(INK);
  });

  it('passes at exactly 4.5:1 and not below', () => {
    // #767676 is the classic just-passing grey on white (4.54).
    expect(pickTextColor('#767676')).toMatchObject({ text: WHITE, ok: true });
    expect(pickTextColor('#777777').ok).toBe(pickTextColor('#777777').ratio >= AA);
    expect(AA).toBe(4.5);
  });

  it('refuses mid tones that fail with both white and dark text', () => {
    // Pure red: white 4.00, ink 4.46. Grey #7F7F7F: white 4.00, ink 4.46.
    for (const c of ['#FF0000', '#7F7F7F']) {
      const choice = pickTextColor(c);
      expect(choice.ok, c).toBe(false);
      expect(contrastRatio(c, WHITE)).toBeLessThan(AA);
      expect(contrastRatio(c, INK)).toBeLessThan(AA);
    }
    // #808080 is not one of them: ink reaches 4.52, which passes.
    expect(pickTextColor('#808080')).toMatchObject({ text: INK, ok: true });
  });

  it('suggests a nearby shade of the same hue that passes', () => {
    for (const c of ['#FF0000', '#7F7F7F', '#E8A317', '#3D9BE9']) {
      const suggested = suggestBrandColor(c);
      expect(normalizeBrandColor(suggested), c).toBe(suggested);
      expect(pickTextColor(suggested).ok, `${c} → ${suggested}`).toBe(true);
    }
    // Red stays red: dark text is the closer to passing, so it gets lighter,
    // keeping red the strongest channel and green equal to blue.
    const red = suggestBrandColor('#FF0000');
    expect(red).toBe('#FF0A0A');
    // Blue is closer with white text, so it gets darker, keeping its hue.
    const blue = suggestBrandColor('#3D9BE9');
    expect(parseInt(blue.slice(5, 7), 16)).toBeGreaterThan(parseInt(blue.slice(1, 3), 16));
    expect(suggestBrandColor('#0F766E')).toBe('#0F766E');
  });

  it('shows ratios without rounding a fail up to a pass', () => {
    expect(formatRatio(4.4999)).toBe('4.4');
    expect(formatRatio(5.473)).toBe('5.4');
  });
});

describe('the welcome line', () => {
  const ok = (en: string, es?: string) => normalizeWelcome(es === undefined ? { en } : { en, es });

  it('takes 140 characters and not 141', () => {
    expect(ok('a'.repeat(140))).toEqual({ ok: true, value: { en: 'a'.repeat(140) } });
    expect(ok('a'.repeat(141))).toMatchObject({ ok: false, error: 'tooLong' });
  });

  it.each([
    '<b>Hi</b>',
    '<script>alert(1)</script>',
    'a > b',
    'Visit https://x.com',
    'www.x.com',
    'See example.com/safety',
  ])('refuses %j: plain text only, no links', (text) => {
    expect(ok(text)).toMatchObject({ ok: false, error: 'plain' });
  });

  it('keeps one line, collapses spaces, refuses control characters', () => {
    expect(ok('Welcome\nto the plant')).toMatchObject({ ok: false, error: 'oneLine' });
    expect(ok('Welcome\r\n')).toMatchObject({ ok: false, error: 'oneLine' });
    expect(ok('Welcome \u0007')).toMatchObject({ ok: false, error: 'plain' });
    expect(ok('  Welcome   to\tRuiz  ')).toEqual({ ok: true, value: { en: 'Welcome to Ruiz' } });
  });

  it('wants English first; Spanish is optional, and an empty Spanish is none', () => {
    expect(normalizeWelcome({ en: '', es: 'Bienvenido' })).toMatchObject({
      ok: false,
      error: 'englishFirst',
    });
    expect(ok('Welcome')).toEqual({ ok: true, value: { en: 'Welcome' } });
    expect(ok('Welcome', '   ')).toEqual({ ok: true, value: { en: 'Welcome' } });
    expect(ok('Welcome', 'Bienvenido')).toEqual({
      ok: true,
      value: { en: 'Welcome', es: 'Bienvenido' },
    });
    expect(normalizeWelcome({ en: ' ', es: '' })).toEqual({ ok: true, value: null });
    expect(normalizeWelcome(null)).toEqual({ ok: true, value: null });
  });

  it('does not mistake ordinary sentences for links', () => {
    for (const text of [
      'Welcome to Ruiz Cold Storage. Please check in at the dock office.',
      'Bienvenido. Use casco y chaleco en la planta.',
      'Hard hats required past the yellow line, 24/7.',
    ])
      expect(ok(text).ok, text).toBe(true);
  });
});
