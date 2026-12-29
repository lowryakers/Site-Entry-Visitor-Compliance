// INVARIANT: every colour pair the product actually uses meets WCAG 2.2 AA.
// Text 4.5:1 (1.4.3; large display text 3:1), and field borders and focus
// rings 3:1 against everything they are drawn on (1.4.11, 2.4.7). The colours
// are read from the stylesheets themselves, so changing a token is checked
// here without anyone remembering to update this file.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { contrastRatio } from '@app/shared/brand-color';
import { afterAll, describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const PUBLIC = read('../../src/site/pages.ts');
const HOME = read('../../src/site/home.ts');
const APP = read('../../../web/src/styles/app.css');
const DAY = read('../../../web/src/entry/day-badge.ts');

/** The public site's :root tokens, by name: --ink → #0B1F2A. */
function publicTokens(): Map<string, string> {
  const root = /:root\{([^}]*)\}/.exec(PUBLIC)?.[1];
  if (!root) throw new Error('no :root in pages.ts');
  return new Map(
    [...root.matchAll(/--([a-z0-9-]+):(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1] ?? '', m[2] ?? '']),
  );
}

/** The app's colour tokens: the @theme values, then a scope's overrides (e.g. .staff-shell). */
function appTokens(scope?: string): Map<string, string> {
  const block = (re: RegExp) => re.exec(APP)?.[1] ?? '';
  const tokens = new Map<string, string>();
  const take = (css: string) => {
    for (const m of css.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)) {
      const value = (m[2] ?? '').trim();
      const ref = /^var\(--color-([a-z0-9-]+)\)$/.exec(value)?.[1];
      tokens.set(m[1] ?? '', ref ? (tokens.get(ref) ?? value) : value);
    }
  };
  take(block(/@theme\s*\{([^}]*)\}/));
  // The scope's own rule, alone or first in a list (".staff-shell, .brand-page {").
  if (scope) take(block(new RegExp(`\\n${scope.replace('.', '\\.')}[^{]*\\{([^}]*)\\}`)));
  return tokens;
}

/** A literal colour the stylesheet uses directly; fails if it is no longer there. */
function literal(css: string, hex: string): string {
  if (!css.toLowerCase().includes(hex.toLowerCase())) throw new Error(`${hex} is no longer used`);
  return hex;
}

const site = publicTokens();
const app = appTokens();
const staff = appTokens('.staff-shell');
const tok = (map: Map<string, string>, name: string, where: string) => {
  const v = map.get(name);
  if (!v) throw new Error(`no token ${name} in ${where}`);
  return v;
};
const s = (name: string) => tok(site, name, 'pages.ts');
const a = (name: string) => tok(app, name, 'app.css @theme');
const t = (name: string) => tok(staff, name, 'app.css .staff-shell');
const WHITE = '#FFFFFF';

/** The colour a focus rule draws its ring in, read from the rule itself. */
function ringOf(css: string, rule: RegExp, tokens: (name: string) => string): string {
  const name = rule.exec(css)?.[1];
  if (!name) throw new Error(`no focus rule ${String(rule)}`);
  return tokens(name);
}
const PUBLIC_RING = ringOf(PUBLIC, /\n:focus-visible\{outline:3px solid var\(--([a-z0-9-]+)\)/, s);
const FOOTER_RING = ringOf(
  PUBLIC,
  /\.foot :focus-visible\{outline-color:var\(--([a-z0-9-]+)\)\}/,
  s,
);
/** The ring colour of a rule that sets outline-color, as a hex or a public token. */
function outlineColourOf(css: string, rule: RegExp): string {
  const value = rule.exec(css)?.[1];
  if (!value) throw new Error(`no focus rule ${String(rule)}`);
  const token = /^var\(--([a-z0-9-]+)\)$/.exec(value)?.[1];
  if (token) return s(token);
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  if (!hex) throw new Error(`focus rule colour ${value} is not a hex or a token`);
  const h = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex;
  return `#${h.toUpperCase()}`;
}
const TEAL_AREA_RING = outlineColourOf(
  HOME,
  /\.closer :focus-visible[^{]*\{outline-color:([^;}]+)\}/,
);
// The app's one focus ring (decision 0129), drawn with each scope's own tokens.
const APP_RING_RULE = /\n {2}:focus-visible \{[^}]*outline: 3px solid var\(--color-([a-z0-9-]+)\)/;
const APP_RING = ringOf(APP, APP_RING_RULE, a);
const STAFF_RING = ringOf(APP, APP_RING_RULE, t);

type Kind = 'text' | 'large text' | 'border' | 'focus ring';
const MIN: Record<Kind, number> = { text: 4.5, 'large text': 3, border: 3, 'focus ring': 3 };
interface Pair {
  kind: Kind;
  what: string;
  fg: string;
  bg: string;
}

const PAIRS: Pair[] = [
  // ── Public site: text ──
  { kind: 'text', what: 'public: ink on cream paper', fg: s('ink'), bg: s('paper') },
  { kind: 'text', what: 'public: ink on white', fg: s('ink'), bg: WHITE },
  { kind: 'text', what: 'public: muted on cream paper', fg: s('muted'), bg: s('paper') },
  { kind: 'text', what: 'public: muted on paper-2', fg: s('muted'), bg: s('paper-2') },
  { kind: 'text', what: 'public: muted on white', fg: s('muted'), bg: WHITE },
  { kind: 'text', what: 'public: teal on cream paper', fg: s('teal'), bg: s('paper') },
  {
    kind: 'text',
    what: 'public: teal-700 links on cream paper',
    fg: s('teal-700'),
    bg: s('paper'),
  },
  { kind: 'text', what: 'public: teal-700 links on white', fg: s('teal-700'), bg: WHITE },
  { kind: 'text', what: 'public: white on teal button', fg: WHITE, bg: s('teal') },
  { kind: 'text', what: 'public: white on teal-700 (hover)', fg: WHITE, bg: s('teal-700') },
  { kind: 'text', what: 'public: white on teal-900 (pressed)', fg: WHITE, bg: s('teal-900') },
  { kind: 'text', what: 'public: teal-900 on mint-100', fg: s('teal-900'), bg: s('mint-100') },
  {
    kind: 'text',
    what: 'public: footer #B7C7CE on ink',
    fg: literal(PUBLIC, '#B7C7CE'),
    bg: s('ink'),
  },
  {
    kind: 'text',
    what: 'public: footer links #E6EEF1 on ink',
    fg: literal(PUBLIC, '#E6EEF1'),
    bg: s('ink'),
  },
  { kind: 'text', what: 'public: footer white on ink', fg: WHITE, bg: s('ink') },
  // The Sunset Orange accents (decision 0114). Text on them is white; as text
  // themselves they are display sizes only (e2e/home-contrast.spec.ts measures
  // every use against the pixels behind it).
  { kind: 'text', what: 'public: white on accent button', fg: WHITE, bg: s('accent') },
  { kind: 'text', what: 'public: white on accent-700 (hover)', fg: WHITE, bg: s('accent-700') },
  {
    kind: 'text',
    what: 'public: teal-900 on the white button (dark areas)',
    fg: s('teal-900'),
    bg: WHITE,
  },
  {
    kind: 'text',
    what: 'public: white on the gradient’s light end',
    fg: WHITE,
    bg: s('stage-light'),
  },
  {
    kind: 'text',
    what: 'public: accent-700 icons on accent-tint',
    fg: s('accent-700'),
    bg: s('accent-tint'),
  },
  {
    kind: 'large text',
    what: 'public: accent display text on paper',
    fg: s('accent'),
    bg: s('paper'),
  },
  { kind: 'large text', what: 'public: accent display text on white', fg: s('accent'), bg: WHITE },
  {
    kind: 'large text',
    what: 'public: accent-on-dark display text on teal (dark chapters)',
    fg: s('accent-on-dark'),
    bg: s('teal'),
  },
  {
    kind: 'text',
    what: 'public: accent-on-dark on teal-900 (gradient’s dark end)',
    fg: s('accent-on-dark'),
    bg: s('teal-900'),
  },
  {
    kind: 'large text',
    what: 'public: accent-on-dark display text on the gradient’s light end',
    fg: s('accent-on-dark'),
    bg: s('stage-light'),
  },
  {
    kind: 'border',
    what: 'public: the story’s orange bar on the gradient’s light end',
    fg: s('accent-on-dark'),
    bg: s('stage-light'),
  },
  // ── Public site: focus rings (wherever each is drawn) ──
  { kind: 'focus ring', what: 'public: ring on cream paper', fg: PUBLIC_RING, bg: s('paper') },
  { kind: 'focus ring', what: 'public: ring on white', fg: PUBLIC_RING, bg: WHITE },
  { kind: 'focus ring', what: 'public: ring on paper-2', fg: PUBLIC_RING, bg: s('paper-2') },
  {
    kind: 'focus ring',
    what: 'public: teal button, white gap against the button',
    fg: WHITE,
    bg: s('teal'),
  },
  {
    kind: 'focus ring',
    what: 'public: teal button, ring against its white gap',
    fg: PUBLIC_RING,
    bg: WHITE,
  },
  {
    kind: 'focus ring',
    what: 'public: white ring inside teal areas',
    fg: TEAL_AREA_RING,
    bg: s('teal'),
  },
  {
    kind: 'focus ring',
    what: 'public: white ring on the gradient’s light end',
    fg: TEAL_AREA_RING,
    bg: s('stage-light'),
  },
  {
    kind: 'focus ring',
    what: 'public: accent button, white gap against the button',
    fg: WHITE,
    bg: s('accent'),
  },
  {
    kind: 'focus ring',
    what: 'public: footer ring on the dark footer',
    fg: FOOTER_RING,
    bg: s('ink'),
  },
  // ── App (visitor screens): text ──
  { kind: 'text', what: 'app: ink on white', fg: a('ink'), bg: a('paper') },
  { kind: 'text', what: 'app: muted on white', fg: a('ink-muted'), bg: a('paper') },
  { kind: 'text', what: 'app: muted on surface', fg: a('ink-muted'), bg: a('surface') },
  { kind: 'text', what: 'app: accent links on white', fg: a('accent'), bg: a('paper') },
  { kind: 'text', what: 'app: danger on white', fg: a('danger'), bg: a('paper') },
  { kind: 'text', what: 'app: white on accent button', fg: a('accent-ink'), bg: a('accent') },
  {
    kind: 'text',
    what: 'app: white on accent-strong (hover)',
    fg: a('accent-ink'),
    bg: a('accent-strong'),
  },
  { kind: 'text', what: 'app: ink on notice', fg: a('ink'), bg: a('notice') },
  { kind: 'text', what: 'app: white on accent-press (pressed)', fg: WHITE, bg: a('accent-press') },
  // The one "start or upgrade" button (decision 0129): white on Sunset Orange.
  { kind: 'text', what: 'app: white on the orange button', fg: WHITE, bg: a('cta') },
  { kind: 'text', what: 'app: white on the orange button (hover)', fg: WHITE, bg: a('cta-strong') },
  { kind: 'text', what: 'app: disabled button words', fg: a('ink-muted'), bg: a('line') },
  { kind: 'focus ring', what: 'app: ring on white', fg: APP_RING, bg: a('paper') },
  { kind: 'focus ring', what: 'app: ring on surface', fg: APP_RING, bg: a('surface') },
  // ── App (visitor screens): borders ──
  { kind: 'border', what: 'app: field edge on white', fg: a('field'), bg: a('paper') },
  { kind: 'border', what: 'app: field edge on surface', fg: a('field'), bg: a('surface') },
  // ── Staff app: text ──
  { kind: 'text', what: 'staff: ink on warm page', fg: t('ink'), bg: t('surface') },
  { kind: 'text', what: 'staff: ink on white cards', fg: t('ink'), bg: t('paper') },
  { kind: 'text', what: 'staff: muted on warm page', fg: t('ink-muted'), bg: t('surface') },
  { kind: 'text', what: 'staff: muted on white cards', fg: t('ink-muted'), bg: t('paper') },
  { kind: 'text', what: 'staff: accent links on warm page', fg: t('accent'), bg: t('surface') },
  { kind: 'text', what: 'staff: accent links on white cards', fg: t('accent'), bg: t('paper') },
  { kind: 'text', what: 'staff: danger on white cards', fg: t('danger'), bg: t('paper') },
  { kind: 'text', what: 'staff: muted on page-2', fg: t('ink-muted'), bg: t('page-2') },
  { kind: 'text', what: 'staff: ink on notice', fg: t('ink'), bg: t('notice') },
  { kind: 'text', what: 'staff: badge on mint', fg: t('accent-strong'), bg: t('mint-100') },
  { kind: 'text', what: 'staff: disabled button words', fg: t('ink-muted'), bg: t('line') },
  { kind: 'text', what: 'staff: menu row on Deep Teal', fg: t('accent-ink'), bg: t('accent') },
  // ── Staff app: borders and focus rings ──
  { kind: 'border', what: 'staff: field edge on white cards', fg: t('field'), bg: t('paper') },
  { kind: 'border', what: 'staff: field edge on warm page', fg: t('field'), bg: t('surface') },
  { kind: 'border', what: 'staff: field edge on page-2', fg: t('field'), bg: t('page-2') },
  { kind: 'focus ring', what: 'staff: ring on page-2', fg: STAFF_RING, bg: t('page-2') },
  { kind: 'focus ring', what: 'staff: ring on warm page', fg: STAFF_RING, bg: t('surface') },
  { kind: 'focus ring', what: 'staff: ring on white cards', fg: STAFF_RING, bg: t('paper') },
];

// ── The pass's colors of the day (decision 0081): white text, every one ──
// Read from day-badge.ts, so a color added there is checked here.
const dayColors = [...DAY.matchAll(/key: '([a-z]+)', background: '(#[0-9a-fA-F]{6})'/g)];
if (dayColors.length < 2) throw new Error('no day colors found in day-badge.ts');
for (const m of dayColors)
  PAIRS.push({
    kind: 'text',
    what: `pass: white on the day's ${m[1] ?? ''}`,
    fg: WHITE,
    bg: m[2] ?? '',
  });

// ── The dark footer's logo (decision 0115, logo v2): it has no tile, so every
// colour in the file is drawn straight on the footer and is checked against
// the footer's background, as a graphic (1.4.11, 3:1). Read from the file the
// footer points at and from the footer's own rule, so a new logo or background
// is checked here. The print logo, shown in its place on paper, is checked
// against white the same way.
{
  const fileOf = (name: string | undefined) =>
    name
      ? new RegExp(`export const ${name} = '(/brand/[\\w.-]+\\.svg)'`).exec(PUBLIC)?.[1]
      : undefined;
  const fills = (file: string) => [
    ...new Set(
      [...read(`../../../web/public${file}`).matchAll(/fill="(#[0-9A-Fa-f]{6})"/g)].map(
        (m) => m[1] ?? '',
      ),
    ),
  ];
  const file = fileOf(/<div class="footlogo"><img src="\$\{([A-Z_]+)\}"/.exec(PUBLIC)?.[1]);
  if (!file) throw new Error('no footer logo in pages.ts');
  const footBg = /\n\.foot\{background:var\(--([a-z0-9-]+)\)/.exec(PUBLIC)?.[1];
  if (!footBg) throw new Error('no .foot background in pages.ts');
  const onFooter = fills(file);
  if (onFooter.length < 2) throw new Error(`cannot read the colours of ${file}`);
  for (const fg of onFooter)
    PAIRS.push({
      kind: 'border',
      what: `public: footer logo ${fg} on the footer (${file})`,
      fg,
      bg: s(footBg),
    });
  const print = fileOf(/<img class="foot-logo-print" src="\$\{([A-Z_]+)\}"/.exec(PUBLIC)?.[1]);
  if (!print) throw new Error('no print footer logo in pages.ts');
  for (const fg of fills(print))
    PAIRS.push({
      kind: 'border',
      what: `public: print footer logo ${fg} on paper (${print})`,
      fg,
      bg: WHITE,
    });
}

const rows: string[] = [];
afterAll(() => {
  // One line a pair, to paste back: the ratio, the minimum and the verdict.
  process.stdout.write(`\nContrast (WCAG 2.2 AA)\n${rows.join('\n')}\n\n`);
});

describe('every colour pair in use', () => {
  it.each(PAIRS.map((p) => [p.what, p] as const))('%s', (_what, p) => {
    const ratio = contrastRatio(p.fg, p.bg);
    const min = MIN[p.kind];
    rows.push(
      `${ratio >= min ? 'pass' : 'FAIL'}  ${ratio.toFixed(2).padStart(5)}:1  (min ${String(min)}:1, ${p.kind})  ${p.what}  ${p.fg} on ${p.bg}`,
    );
    expect(ratio, `${p.what}: ${p.fg} on ${p.bg}`).toBeGreaterThanOrEqual(min);
  });
});
