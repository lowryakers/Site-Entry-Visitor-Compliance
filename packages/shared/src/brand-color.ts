// A site's own brand color and welcome line (customer branding): parsing,
// WCAG contrast, and plain-text checks. Pure functions with no zod, so the
// browser's live preview and the API's validation are the same code.
import { looksLikePhone } from './rules.ts';

/** #RRGGBB in any case, or RRGGBB without the #, returned upper-case; else null. */
export function normalizeBrandColor(input: string): string | null {
  const v = input.trim();
  const m = /^#?([0-9a-fA-F]{6})$/.exec(v);
  return m?.[1] ? `#${m[1].toUpperCase()}` : null;
}

const channels = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

/** WCAG 2.x relative luminance of #RRGGBB. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #RRGGBB colors, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

export const WHITE = '#FFFFFF';
/** The app's own text color (--color-ink). */
export const INK = '#0F172A';
/** WCAG AA for normal text. */
export const AA = 4.5;

export interface TextChoice {
  text: typeof WHITE | typeof INK;
  ratio: number;
  /** At least 4.5:1: readable as normal text. */
  ok: boolean;
}

/** White or the app's ink on this background: whichever contrasts more (white on a tie). */
export function pickTextColor(bg: string): TextChoice {
  const white = contrastRatio(bg, WHITE);
  const ink = contrastRatio(bg, INK);
  const text = white >= ink ? WHITE : INK;
  const ratio = Math.max(white, ink);
  return { text, ratio, ok: ratio >= AA };
}

const toHex = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase();

/**
 * For the refusal message only: the nearest shade of the same hue that
 * passes. Darker when white text is the closer to passing, lighter when dark
 * text is.
 */
export function suggestBrandColor(bg: string): string {
  if (pickTextColor(bg).ok) return bg;
  const towardWhiteText = contrastRatio(bg, WHITE) >= contrastRatio(bg, INK);
  const base = channels(bg);
  for (let step = 1; step <= 50; step++) {
    const t = step * 0.02;
    const candidate = toHex(
      towardWhiteText ? base.map((c) => c * (1 - t)) : base.map((c) => c + (255 - c) * t),
    );
    if (pickTextColor(candidate).ok) return candidate;
  }
  return towardWhiteText ? '#000000' : WHITE;
}

/** Rounded the way the screens show it: 4.54 → "4.5". */
export const formatRatio = (ratio: number): string => (Math.floor(ratio * 10) / 10).toFixed(1);

// ── The welcome line ─────────────────────────────────────────────────────────

export const WELCOME_MAX = 140;

export type WelcomeError = 'plain' | 'oneLine' | 'englishFirst' | 'tooLong';

const LINE_BREAK = /[\r\n\u0085\u2028\u2029]/;
// eslint-disable-next-line no-control-regex -- control characters are what is refused
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// A link of any kind: a scheme, www., or a domain followed by a path.
const LOOKS_LIKE_LINK = /https?:\/\/|\bwww\.|\b[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\//i;

/** One language's text: trimmed, spaces collapsed, checked. Empty → ''. */
export function cleanWelcome(
  raw: string,
  max = WELCOME_MAX,
): { ok: true; value: string } | { ok: false; error: WelcomeError } {
  if (LINE_BREAK.test(raw)) return { ok: false, error: 'oneLine' };
  const value = raw.replace(/[ \t\u00a0]+/g, ' ').trim();
  if (CONTROL.test(value)) return { ok: false, error: 'plain' };
  if (/[<>]/.test(value) || LOOKS_LIKE_LINK.test(value)) return { ok: false, error: 'plain' };
  if (value.length > max) return { ok: false, error: 'tooLong' };
  return { ok: true, value };
}

/**
 * The welcome line as stored: English required once anything is written,
 * Spanish optional (an empty Spanish is no Spanish), or null for none.
 */
export function normalizeWelcome(
  input: { en?: string | undefined; es?: string | undefined } | null,
  max = WELCOME_MAX,
):
  | { ok: true; value: { en: string; es?: string } | null }
  | { ok: false; error: WelcomeError; language: 'en' | 'es' } {
  if (!input) return { ok: true, value: null };
  const en = cleanWelcome(input.en ?? '', max);
  if (!en.ok) return { ok: false, error: en.error, language: 'en' };
  const es = cleanWelcome(input.es ?? '', max);
  if (!es.ok) return { ok: false, error: es.error, language: 'es' };
  if (!en.value && es.value) return { ok: false, error: 'englishFirst', language: 'en' };
  if (!en.value) return { ok: true, value: null };
  return { ok: true, value: es.value ? { en: en.value, es: es.value } : { en: en.value } };
}

// ── When the check-in page cannot load or send (decision 0072) ───────────────

/** The site's own sentence: the welcome line's rules, a little longer. */
export const FALLBACK_MAX = 200;

/** The sentence as stored, or null for the default. Same rules as the welcome line. */
export const normalizeFallback = (
  input: { en?: string | undefined; es?: string | undefined } | null,
) => normalizeWelcome(input, FALLBACK_MAX);

/**
 * The phone a visitor can call, as stored: trimmed, or null when empty. Not
 * ok when it cannot be a phone number (7 to 15 digits, decision 0044).
 */
export function normalizeFallbackPhone(
  input: string | null,
): { ok: true; value: string | null } | { ok: false } {
  const value = (input ?? '').trim();
  if (!value) return { ok: true, value: null };
  return value.length <= 40 && looksLikePhone(value) ? { ok: true, value } : { ok: false };
}
