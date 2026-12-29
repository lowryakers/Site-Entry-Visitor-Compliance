// Builds the Entrisa logo v2 files (approved December 29, 2026; docs/brand/BRAND-GUIDE.md)
// from the approved path data below, then renders every PNG and ICO from them.
//
//   node apps/web/scripts/make-logo-v2.ts
//
// Every SVG holds only <path d fill> elements (plain <g> wrappers in the
// lockups): each scale is baked into the coordinates here, never a transform.
// The no-tile mark is the tile's four glyph paths scaled 1.3x around (50,50);
// a lockup's mark is scaled 1.06x from (0,0). Arc radii scale with them.
//
// The PNGs are drawn by Chromium (Playwright) at their exact pixel size,
// deviceScaleFactor 1. Files with a version in their name are never changed
// in place: a new picture gets a new version.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PUBLIC = new URL('../public/', import.meta.url);
const BRAND = new URL('brand/', PUBLIC);
const STRIPE = new URL('../../../docs/brand/stripe/', import.meta.url);

const TEAL = '#0B3B3C';
const WHITE = '#FFFFFF';
const SUNSET = '#FF6B35';
const SUNSET_DARK = '#C84314';

// The approved teal mark, exactly as given.
const TILE =
  'M22 0L78 0A22 22 0 0 1 100 22L100 78A22 22 0 0 1 78 100L22 100A22 22 0 0 1 0 78L0 22A22 22 0 0 1 22 0Z';
const GLYPH = {
  top: 'M20 17.25L80 17.25A4 4 0 0 1 84 21.25L84 30.75A4 4 0 0 1 80 34.75L20 34.75A4 4 0 0 1 16 30.75L16 21.25A4 4 0 0 1 20 17.25Z',
  middle:
    'M20 41.25L53.45 41.25Q54.25 41.25 54.85 41.85L62.2 49.2Q63 50 62.2 50.8L54.85 58.15Q54.25 58.75 53.45 58.75L20 58.75A4 4 0 0 1 16 54.75L16 45.25A4 4 0 0 1 20 41.25Z',
  arrow:
    'M59.169 40.669Q58.25 39.75 59.55 39.75L72.45 39.75Q73.75 39.75 74.669 40.669L83.081 49.081Q84 50 83.081 50.919L74.669 59.331Q73.75 60.25 72.45 60.25L59.55 60.25Q58.25 60.25 59.169 59.331L67.581 50.919Q68.5 50 67.581 49.081Z',
  bottom:
    'M20 65.25L80 65.25A4 4 0 0 1 84 69.25L84 78.75A4 4 0 0 1 80 82.75L20 82.75A4 4 0 0 1 16 78.75L16 69.25A4 4 0 0 1 20 65.25Z',
};
const TEAL_MARK =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><path d="M22 0L78 0A22 22 0 0 1 100 22L100 78A22 22 0 0 1 78 100L22 100A22 22 0 0 1 0 78L0 22A22 22 0 0 1 22 0Z" fill="#0B3B3C"/><path d="M20 17.25L80 17.25A4 4 0 0 1 84 21.25L84 30.75A4 4 0 0 1 80 34.75L20 34.75A4 4 0 0 1 16 30.75L16 21.25A4 4 0 0 1 20 17.25Z" fill="#FFFFFF"/><path d="M20 41.25L53.45 41.25Q54.25 41.25 54.85 41.85L62.2 49.2Q63 50 62.2 50.8L54.85 58.15Q54.25 58.75 53.45 58.75L20 58.75A4 4 0 0 1 16 54.75L16 45.25A4 4 0 0 1 20 41.25Z" fill="#FFFFFF"/><path d="M59.169 40.669Q58.25 39.75 59.55 39.75L72.45 39.75Q73.75 39.75 74.669 40.669L83.081 49.081Q84 50 83.081 50.919L74.669 59.331Q73.75 60.25 72.45 60.25L59.55 60.25Q58.25 60.25 59.169 59.331L67.581 50.919Q68.5 50 67.581 49.081Z" fill="#FF6B35"/><path d="M20 65.25L80 65.25A4 4 0 0 1 84 69.25L84 78.75A4 4 0 0 1 80 82.75L20 82.75A4 4 0 0 1 16 78.75L16 69.25A4 4 0 0 1 20 65.25Z" fill="#FFFFFF"/></svg>';
const FAVICON_16 =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="M3 0H13A3 3 0 0 1 16 3V13A3 3 0 0 1 13 16H3A3 3 0 0 1 0 13V3A3 3 0 0 1 3 0Z" fill="#0B3B3C"/><path d="M2 2H14V5H2Z" fill="#FFFFFF"/><path d="M2 6H8V9H2Z" fill="#FFFFFF"/><path d="M8 5H10L13 7L10 9H8L11 7Z" fill="#FF6B35"/><path d="M2 10H14V13H2Z" fill="#FFFFFF"/></svg>';

// The lowercase "entrisa" wordmark, in the lockup's coordinate space.
const WORDMARK = [
  'M174 81.25Q165.9 81.25 159.65 77.5Q153.4 73.75 149.9 67.3Q146.4 60.85 146.4 52.85Q146.4 44.65 149.95 38.35Q153.5 32.05 159.5 28.4Q165.5 24.75 173.1 24.75Q179.2 24.75 184 26.85Q188.8 28.95 192.1 32.6Q195.4 36.25 197.15 40.95Q198.9 45.65 198.9 50.95Q198.9 52.25 198.8 53.65Q198.7 55.05 198.4 56.25L155.3 56.25L155.3 47.25L192 47.25L186.6 51.35Q187.6 46.45 185.95 42.6Q184.3 38.75 180.95 36.5Q177.6 34.25 173.1 34.25Q168.6 34.25 165.1 36.5Q161.6 38.75 159.7 42.9Q157.8 47.05 158.2 52.95Q157.7 58.45 159.75 62.55Q161.8 66.65 165.55 68.95Q169.3 71.25 174.1 71.25Q179 71.25 182.45 69.05Q185.9 66.85 187.9 63.35L197.1 67.85Q195.5 71.65 192.15 74.7Q188.8 77.75 184.15 79.5Q179.5 81.25 174 81.25Z',
  'M207.4 80.05L207.4 25.95L218.2 25.95L218.2 36.55L216.9 35.15Q218.9 30.05 223.3 27.4Q227.7 24.75 233.5 24.75Q239.5 24.75 244.1 27.35Q248.7 29.95 251.3 34.55Q253.9 39.15 253.9 45.15L253.9 80.05L242.7 80.05L242.7 48.15Q242.7 44.05 241.2 41.2Q239.7 38.35 236.95 36.8Q234.2 35.25 230.7 35.25Q227.2 35.25 224.45 36.8Q221.7 38.35 220.2 41.25Q218.7 44.15 218.7 48.15L218.7 80.05Z',
  'M286.9 80.65Q278.4 80.65 273.7 75.85Q269 71.05 269 62.35L269 36.15L259.5 36.15L259.5 25.95L261 25.95Q264.8 25.95 266.9 23.75Q269 21.55 269 17.75L269 13.55L280.3 13.55L280.3 25.95L292.6 25.95L292.6 36.15L280.3 36.15L280.3 61.85Q280.3 64.65 281.2 66.6Q282.1 68.55 284.1 69.6Q286.1 70.65 289.3 70.65Q290.1 70.65 291.1 70.55Q292.1 70.45 293 70.35L293 80.05Q291.6 80.25 289.9 80.45Q288.2 80.65 286.9 80.65Z',
  'M301.5 80.05L301.5 25.95L312.3 25.95L312.3 36.85L311.3 35.25Q313.1 29.95 317.1 27.6Q321.1 25.25 326.7 25.25L330 25.25L330 35.55L325.3 35.55Q319.7 35.55 316.25 39Q312.8 42.45 312.8 48.85L312.8 80.05Z',
  'M335.2 80.05L335.2 25.95L346.5 25.95L346.5 80.05ZM335.2 18.55L335.2 5.55L346.5 5.55L346.5 18.55Z',
  'M377.2 81.25Q368.9 81.25 362.65 77.15Q356.4 73.05 353.9 66.15L362.6 62.05Q364.8 66.65 368.65 69.35Q372.5 72.05 377.2 72.05Q381.2 72.05 383.7 70.25Q386.2 68.45 386.2 65.35Q386.2 63.35 385.1 62.1Q384 60.85 382.35 60.05Q380.7 59.25 379 58.85L370.5 56.45Q363.5 54.45 360.05 50.4Q356.6 46.35 356.6 40.95Q356.6 36.05 359.1 32.4Q361.6 28.75 366 26.75Q370.4 24.75 375.9 24.75Q383.3 24.75 389.1 28.4Q394.9 32.05 397.3 38.55L388.6 42.65Q387 38.75 383.55 36.45Q380.1 34.15 375.8 34.15Q372.1 34.15 369.9 35.9Q367.7 37.65 367.7 40.45Q367.7 42.35 368.7 43.6Q369.7 44.85 371.3 45.6Q372.9 46.35 374.6 46.85L383.4 49.45Q390.1 51.35 393.7 55.4Q397.3 59.45 397.3 65.05Q397.3 69.85 394.75 73.5Q392.2 77.15 387.7 79.2Q383.2 81.25 377.2 81.25Z',
  'M422.1 81.25Q416.6 81.25 412.45 79.3Q408.3 77.35 406 73.9Q403.7 70.45 403.7 65.75Q403.7 61.35 405.65 57.85Q407.6 54.35 411.7 51.95Q415.8 49.55 422 48.55L440.8 45.45L440.8 54.35L424.2 57.25Q419.7 58.05 417.6 60.1Q415.5 62.15 415.5 65.35Q415.5 68.45 417.85 70.4Q420.2 72.35 423.9 72.35Q428.5 72.35 431.95 70.35Q435.4 68.35 437.3 65Q439.2 61.65 439.2 57.55L439.2 43.65Q439.2 39.65 436.25 37.1Q433.3 34.55 428.4 34.55Q423.9 34.55 420.55 36.9Q417.2 39.25 415.6 42.95L406.2 38.25Q407.7 34.25 411.1 31.2Q414.5 28.15 419.05 26.45Q423.6 24.75 428.7 24.75Q435.1 24.75 440.05 27.15Q445 29.55 447.75 33.8Q450.5 38.05 450.5 43.65L450.5 80.05L439.7 80.05L439.7 70.25L442 70.55Q440.1 73.85 437.15 76.25Q434.2 78.65 430.45 79.95Q426.7 81.25 422.1 81.25Z',
];

/** A uniform scale by `k` around (cx, cy), written into the path's numbers. */
type Scale = { k: number; cx: number; cy: number };
const compose = (outer: Scale, inner: Scale): Scale => ({
  // outer(inner(p)) = outer.c + outer.k * (inner.c + inner.k * (p - inner.c) - outer.c)
  k: outer.k * inner.k,
  cx: (outer.cx * (1 - outer.k) + outer.k * inner.cx * (1 - inner.k)) / (1 - outer.k * inner.k),
  cy: (outer.cy * (1 - outer.k) + outer.k * inner.cy * (1 - inner.k)) / (1 - outer.k * inner.k),
});

const num = (n: number) => {
  const s = (Math.round(n * 10_000) / 10_000).toFixed(4).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};

/** Scales absolute M, L, H, V, Q and A commands; Z passes through. */
export function scalePath(d: string, { k, cx, cy }: Scale): string {
  const x = (v: number) => num(cx + (v - cx) * k);
  const y = (v: number) => num(cy + (v - cy) * k);
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let out = '';
  let i = 0;
  const next = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++] ?? '';
    if (!/^[MLHVQAZ]$/.test(cmd)) throw new Error(`unsupported path command ${cmd}`);
    out += cmd;
    const args: string[] = [];
    if (cmd === 'M' || cmd === 'L') args.push(x(next()), y(next()));
    else if (cmd === 'H') args.push(x(next()));
    else if (cmd === 'V') args.push(y(next()));
    else if (cmd === 'Q') args.push(x(next()), y(next()), x(next()), y(next()));
    else if (cmd === 'A') {
      const rx = next(),
        ry = next(),
        rot = next(),
        large = next(),
        sweep = next();
      args.push(
        num(rx * k),
        num(ry * k),
        num(rot),
        String(large),
        String(sweep),
        x(next()),
        y(next()),
      );
    }
    out += args.join(' ');
  }
  return out;
}

const path = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
const svg = (w: number | string, h: number | string, box: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${String(w)}" height="${String(h)}" viewBox="${box}">${body}</svg>`;

const NONE: Scale = { k: 1.3, cx: 50, cy: 50 };
const LOCKUP: Scale = { k: 1.06, cx: 0, cy: 0 };
const ID: Scale = { k: 1, cx: 0, cy: 0 };

type Glyph = { bars: string; arrow: string };
const glyph = (s: Scale, c: Glyph) =>
  [
    path(scalePath(GLYPH.top, s), c.bars),
    path(scalePath(GLYPH.middle, s), c.bars),
    path(scalePath(GLYPH.arrow, s), c.arrow),
    path(scalePath(GLYPH.bottom, s), c.bars),
  ].join('');
const tealMark = (s: Scale) =>
  path(scalePath(TILE, s), TEAL) + glyph(s, { bars: WHITE, arrow: SUNSET });
const wordmark = (fill: string) => WORDMARK.map((d) => path(d, fill)).join('');

const LIGHT: Glyph = { bars: TEAL, arrow: SUNSET_DARK };
const DARK: Glyph = { bars: WHITE, arrow: SUNSET };
const ONE: Glyph = { bars: TEAL, arrow: TEAL };
const NONE_BOX = '6.148 5.55 444.352 92.58';

export const FILES: Record<string, string> = {
  'entrisa-mark-teal-v2.svg': TEAL_MARK,
  'entrisa-mark-none-v2.svg': svg(100, 100, '0 0 100 100', glyph(NONE, LIGHT)),
  'entrisa-mark-none-dark-v2.svg': svg(100, 100, '0 0 100 100', glyph(NONE, DARK)),
  'entrisa-logo-horizontal-teal-v2.svg': svg(
    450.5,
    106,
    '0 0 450.5 106',
    `<g>${tealMark(LOCKUP)}</g><g>${wordmark(TEAL)}</g>`,
  ),
  'entrisa-logo-horizontal-none-v2.svg': svg(
    444.352,
    92.58,
    NONE_BOX,
    `<g>${glyph(compose(LOCKUP, NONE), LIGHT)}</g><g>${wordmark(TEAL)}</g>`,
  ),
  'entrisa-logo-horizontal-none-dark-v2.svg': svg(
    444.352,
    92.58,
    NONE_BOX,
    `<g>${glyph(compose(LOCKUP, NONE), DARK)}</g><g>${wordmark(WHITE)}</g>`,
  ),
  'entrisa-logo-horizontal-one-color-v2.svg': svg(
    444.352,
    92.58,
    NONE_BOX,
    `<g>${glyph(compose(LOCKUP, NONE), ONE)}</g><g>${wordmark(TEAL)}</g>`,
  ),
};

const brandFile = (name: string) => readFileSync(new URL(name, BRAND), 'utf8');
const dataUri = (svgText: string) =>
  `data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}`;

/** A 16, 32, 48 ICO with PNG entries (read by every current browser). */
function ico(pngs: { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt8(0, e + 2);
    head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.png)]);
}

async function main() {
  // The scaler, at scale 1, gives back the approved file byte for byte.
  if (svg(100, 100, '0 0 100 100', tealMark(ID)) !== TEAL_MARK)
    throw new Error('scalePath changed the teal mark');
  for (const [name, text] of Object.entries(FILES)) writeFileSync(new URL(name, BRAND), text);

  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });

  // Check every file's drawn box against its viewBox.
  for (const name of Object.keys(FILES)) {
    await page.setContent(FILES[name] ?? '');
    const [bbox, box] = await page.evaluate(() => {
      const s = document.querySelector('svg') as SVGSVGElement;
      const b = s.getBBox();
      return [[b.x, b.y, b.width, b.height], s.getAttribute('viewBox')] as const;
    });
    console.log(name, bbox.map((v) => v.toFixed(3)).join(' '), '| viewBox', box);
  }

  /** Draws `html` on a w×h transparent canvas and returns the PNG. */
  const shot = async (w: number, h: number, body: string, opaque = false) => {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;width:${String(w)}px;height:${String(h)}px;overflow:hidden;background:transparent}</style>${body}`,
    );
    return page.screenshot({ omitBackground: !opaque, clip: { x: 0, y: 0, width: w, height: h } });
  };
  const img = (src: string, css: string) =>
    `<img src="${dataUri(src)}" style="display:block;${css}">`;

  const teal = brandFile('entrisa-mark-teal-v2.svg');
  // The glyph alone in white with the Sunset Orange arrowhead (the dark no-tile mark),
  // for icons drawn on a full-bleed Deep Teal square.
  const glyphOnly = (sizeFraction: number) =>
    `<div style="width:100%;height:100%;background:${TEAL};display:grid;place-items:center">${img(
      brandFile('entrisa-mark-none-dark-v2.svg'),
      // The no-tile glyph spans 88.4% of its 100-unit box (x 5.8 to 94.2).
      `width:${String((sizeFraction / 0.884) * 100)}%;height:auto`,
    )}</div>`;
  const fill = (src: string) => img(src, 'width:100%;height:100%');

  const lockup = brandFile('entrisa-logo-horizontal-teal-v2.svg');
  const pngs: Record<string, Buffer> = {
    'brand/entrisa-logo-horizontal-teal-v2.png': await shot(
      2176,
      512,
      img(lockup, 'width:2176px;height:auto;margin-top:' + String((512 - 2176 / 4.25) / 2) + 'px'),
    ),
    'favicon-16x16-v2.png': await shot(16, 16, fill(FAVICON_16)),
    'favicon-32x32-v2.png': await shot(32, 32, fill(teal)),
    'favicon-48x48-v2.png': await shot(48, 48, fill(teal)),
    'apple-touch-icon-v2.png': await shot(180, 180, glyphOnly(0.6), true),
    'icon-192-v2.png': await shot(192, 192, fill(teal)),
    'icon-512-v2.png': await shot(512, 512, fill(teal)),
    'icon-maskable-192-v2.png': await shot(192, 192, glyphOnly(0.56), true),
    'icon-maskable-512-v2.png': await shot(512, 512, glyphOnly(0.56), true),
  };
  const stripe: Record<string, Buffer> = {
    // The teal mark on a full-bleed Deep Teal square: the tile's corners vanish into it.
    'entrisa-stripe-icon.png': await shot(
      512,
      512,
      `<div style="width:100%;height:100%;background:${TEAL}">${fill(teal)}</div>`,
      true,
    ),
    'entrisa-stripe-logo.png': pngs['brand/entrisa-logo-horizontal-teal-v2.png'] as Buffer,
  };
  await browser.close();

  for (const [name, png] of Object.entries(pngs)) writeFileSync(new URL(name, PUBLIC), png);
  mkdirSync(STRIPE, { recursive: true });
  for (const [name, png] of Object.entries(stripe)) writeFileSync(new URL(name, STRIPE), png);

  const favicon = ico([
    { size: 16, png: pngs['favicon-16x16-v2.png'] as Buffer },
    { size: 32, png: pngs['favicon-32x32-v2.png'] as Buffer },
    { size: 48, png: pngs['favicon-48x48-v2.png'] as Buffer },
  ]);
  writeFileSync(new URL('favicon-v2.ico', PUBLIC), favicon);
  // Browsers and crawlers ask for /favicon.ico by name, so it carries the new icon too.
  writeFileSync(new URL('favicon.ico', PUBLIC), favicon);
}

await main();
