// Builds "See how it works" (decision 0050) from the clips record.ts made, in
// two shapes for each cut: wide 1920x1080 for desktops, tall 1080x1350 (4:5)
// for phones. Version 4 of the look (decision 0116), in Entrisa's palette:
//
// - A warm white canvas (#F6F4EF) with a faint blueprint grid, three-dot corner
//   accents, and a header bar: the Entrisa logo left, HOW IT WORKS right.
// - A kinetic-type opener over the first seconds, the opening voiceover line
//   word for word, timed to it, so there is no dead air before the first clip.
// - Every recording in one floating card (24px corners, a soft shadow), cut
//   with quick 0.18 s fades, and each English line from scenes.ts as a Deep
//   Teal caption pill at its caption time, so the video reads with the sound
//   off on any screen. `floatingCard` draws one clip in the card from a clip and
//   its timing, so a ready-made clip (a customer testimonial) is one entry in
//   scenes.ts (README, "A clip in the floating card").
// - An end card: a right-to-left warm wipe into the Entrisa mark, a Deep Teal
//   headline with one Sunset Orange phrase, and an entrisa.com pill.
//
// Blank and "Loading..." frames are left out of the recordings (CLEAN), so every
// clip opens on its screen. Everything drawn is drawn here in Chromium with the
// site's own font, logo and colors; ffmpeg stacks it. H.264 High, yuv420p, CRF
// 28, +faststart. Then the sound (audio.ts), added without re-encoding.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { cues, fileOf, MP4_VERSION, scenesOf, type Cut, type Scene, type Shape } from './scenes.ts';
import { durationOf, loudnessOf, mux, soundtrack } from './audio.ts';

const OUT = fileURLToPath(new URL('./.out/', import.meta.url));
const MEDIA = fileURLToPath(new URL('../public/media/', import.meta.url));
const CLIPS = fileURLToPath(new URL('./clips/', import.meta.url));
const brand = (name: string) => fileURLToPath(new URL(`../public/brand/${name}`, import.meta.url));
const FONT = brand('fonts/bricolage-grotesque-display-v1.woff2');

// The brand (apps/api/src/site/pages.ts): Deep Teal ink, Soft Warm White canvas,
// Sunset Orange accents: #C84314 on light (large display text only: 4.48:1 on
// the canvas), #FF6B35 on dark and as decoration.
const TEAL = '#0B3B3C';
const TEAL_LIGHT = '#135557';
const CANVAS = '#F6F4EF';
const GRID = 'rgba(11,59,60,0.05)';
const SUNSET = '#C84314';
const SUNSET_ON_DARK = '#FF6B35';

const FPS = 30;
/** Seconds of the kinetic opener, over the first scene's first seconds. */
const OPENER = 4.5;
/** Seconds of each cut between clips: quick, not a slow crossfade. */
const CUT_FADE = 0.18;
/** Seconds for a caption pill to fade in or out. */
const PILL_FADE = 0.15;
/** The end card: the last seconds of every cut, after the last spoken line
 * (it ends by 54.3 s of the 60 s core cut and by 71.0 s of the 75 s full one). */
const END_CARD = 3.5;
const WIPE = 0.4;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Where a caption pill sits: beside the card (`left`, centred top to bottom
 * between it and the right margin), under it (`bottom`) or over it (`top`). */
interface Pill {
  font: number;
  maxWidth: number;
  at: { top: number } | { bottom: number } | { left: number };
}
/** The two families of card: portrait (a phone) and landscape (a desk). */
type Family = 'portrait' | 'landscape';
interface Layout {
  width: number;
  height: number;
  /** The header bar's height, and its logo and label sizes. */
  header: { h: number; logo: number; label: number };
  /** The largest card area for each family (landscape: under the browser bar). */
  area: Record<Family, Box>;
  /** The browser bar over a staff recording. */
  chrome: number;
  pill: Record<Family, Pill>;
  /** Font sizes of the opener and the end card's headline. */
  opener: number;
  headline: number;
  /** Which corners carry the three dots. */
  dots: ('tl' | 'tr' | 'bl' | 'br')[];
}

// Phone recordings are 390x844, staff 1280x800. Safe margins of at least 5%.
const LAYOUT: Record<Shape, Layout> = {
  wide: {
    width: 1920,
    height: 1080,
    header: { h: 80, logo: 34, label: 18 },
    area: {
      // The card fills the height, so a phone's screen reads on a phone held
      // sideways (844px wide): the pill goes beside it, clear of the controls.
      portrait: { x: 292, y: 120, w: 425, h: 920 },
      // Above where a desktop player's own controls appear: the pill under it.
      landscape: { x: 416, y: 160, w: 1088, h: 680 },
    },
    chrome: 44,
    pill: {
      portrait: { font: 66, maxWidth: 820, at: { left: 807 } },
      landscape: { font: 54, maxWidth: 1600, at: { bottom: 100 } },
    },
    opener: 116,
    headline: 92,
    dots: ['tr', 'bl'],
  },
  tall: {
    width: 1080,
    height: 1350,
    header: { h: 76, logo: 32, label: 18 },
    area: {
      portrait: { x: 332, y: 304, w: 416, h: 900 },
      // As wide as the frame allows, centred in the space under the pill.
      landscape: { x: 32, y: 504, w: 1016, h: 635 },
    },
    chrome: 40,
    // At the top: on a phone the player's own controls cover the bottom
    // quarter whenever it is paused or tapped. Every pill at the same place,
    // so the words never jump between scenes.
    pill: {
      portrait: { font: 54, maxWidth: 980, at: { top: 104 } },
      landscape: { font: 54, maxWidth: 980, at: { top: 104 } },
    },
    opener: 104,
    headline: 84,
    dots: ['bl', 'br'],
  },
};
const RADIUS = 24;

/**
 * What each recording leaves out: the blank or "Loading..." frames before its
 * first painted screen (`start`), and any later blank or loading screen
 * (`skip`, from and up to, in the recording's own seconds). `from`: where the
 * first scene's clip starts, after `start`, when the opener covers its first
 * seconds. Measured frame by frame from the recordings of 2026-12-27 (README:
 * "After a new recording"). `seconds` is each recording's length then: a new
 * recording stops the build until it is measured.
 */
export interface Clean {
  seconds: number;
  start: number;
  skip?: [number, number][];
  from?: number;
}
const CLEAN: Record<Cut, Record<string, Clean>> = {
  full: {
    setup: { seconds: 13.08, start: 0.4, from: 2.7 },
    'check-in': { seconds: 15.56, start: 0, skip: [[8.44, 8.48]] },
    'on-site': { seconds: 10.8, start: 0.44 },
    export: { seconds: 13.36, start: 0.32 },
    booking: { seconds: 5.36, start: 0.32, skip: [[1.04, 1.28]] },
    schedule: { seconds: 5.76, start: 0.36 },
  },
  core: {
    setup: { seconds: 13.0, start: 0.36, from: 2.7 },
    'check-in': { seconds: 15.44, start: 0.04, skip: [[11.44, 11.48]] },
    'on-site': { seconds: 10.32, start: 0.36 },
    export: { seconds: 13.32, start: 0.28 },
  },
};

function cleanOf(cut: Cut, id: string, file: string): Clean {
  const clean = CLEAN[cut][id];
  if (!clean) throw new Error(`No CLEAN entry for ${cut}/${id}: measure it (README).`);
  const seconds = durationOf(file);
  if (Math.abs(seconds - clean.seconds) > 0.02)
    throw new Error(
      `${cut}/${id} is ${String(seconds)} s, not the ${String(clean.seconds)} s measured: a new recording. Measure its blank frames again (README).`,
    );
  return clean;
}

/** The filter that drops a recording's blank start and loading screens. */
function cleanFilter(clean: Clean | undefined, from: number): string {
  if (!clean) return from > 0 ? `trim=start=${from.toFixed(3)},setpts=PTS-STARTPTS` : 'null';
  const drop = (clean.skip ?? [])
    .map(([a, b]) => `between(t,${a.toFixed(3)},${(b - 0.001).toFixed(3)})`)
    .join('+');
  return (
    `trim=start=${clean.start.toFixed(3)},` +
    (drop ? `select='not(${drop})',` : '') +
    'setpts=N/FRAME_RATE/TB' +
    (from > 0 ? `,trim=start=${from.toFixed(3)},setpts=PTS-STARTPTS` : '')
  );
}

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const px = (n: number) => `${String(Math.round(n))}px`;

const fontFace = () =>
  `@font-face{font-family:'Bricolage Grotesque';font-weight:200 800;src:url(data:font/woff2;base64,${readFileSync(FONT).toString('base64')}) format('woff2')}`;
const svgData = (file: string) =>
  `data:image/svg+xml;base64,${readFileSync(brand(file)).toString('base64')}`;

const doc = (l: Layout, body: string, css: string) => `<!doctype html><html><head><style>
${fontFace()}
html,body{margin:0;width:${px(l.width)};height:${px(l.height)};background:transparent;overflow:hidden}
*{box-sizing:border-box}
.display{font-family:'Bricolage Grotesque',ui-sans-serif,system-ui,sans-serif}
${css}
</style></head><body>${body}</body></html>`;

/** The canvas: warm white, the grid, the three-dot corners and the header bar. */
function canvas(l: Layout): { html: string; css: string } {
  const grid = 40;
  const dot = Math.round(l.width * 0.0055);
  const inset = Math.round(l.width * 0.028);
  const corner = (c: Layout['dots'][number]) =>
    `<div class="dots" style="${c[0] === 't' ? `top:${px(l.header.h + inset)}` : `bottom:${px(inset)}`};${c[1] === 'l' ? `left:${px(inset)}` : `right:${px(inset)}`}"><i></i><i></i><i></i></div>`;
  return {
    html: `<div class="canvas"></div>${l.dots.map(corner).join('')}
      <header class="head"><img src="${svgData('entrisa-logo-horizontal-deep-teal.svg')}" alt=""><span class="display">How it works</span></header>`,
    css: `.canvas{position:absolute;inset:0;background-color:${CANVAS};
        background-image:linear-gradient(${GRID} 1px,transparent 1px),linear-gradient(90deg,${GRID} 1px,transparent 1px);
        background-size:${px(grid)} ${px(grid)};background-position:-1px ${px(l.header.h - 1)}}
      .dots{position:absolute;display:flex;gap:${px(dot * 0.8)}}
      .dots i{display:block;width:${px(dot)};height:${px(dot)};border-radius:50%}
      .dots i:nth-child(1){background:${TEAL}}.dots i:nth-child(2){background:${TEAL_LIGHT}}.dots i:nth-child(3){background:${SUNSET_ON_DARK}}
      .head{position:absolute;left:0;right:0;top:0;height:${px(l.header.h)};background:${CANVAS};border-bottom:1px solid rgba(11,59,60,.12);
        display:flex;align-items:center;justify-content:space-between;padding:0 ${px(l.width * 0.05)}}
      .head img{height:${px(l.header.logo)};display:block}
      .head span{color:${TEAL};font-weight:700;font-size:${px(l.header.label)};letter-spacing:.2em;text-transform:uppercase}`,
  };
}

async function shot(page: Page, html: string, file: string) {
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file, omitBackground: true });
}

/** A clip for the floating card: a recording (with its CLEAN entry) or a
 * ready-made clip, its own size, and whether it shows in a browser window. */
export interface FloatingClip {
  file: string;
  width: number;
  height: number;
  browser: boolean;
  clean?: Clean;
}
/** How long the clip shows (`seconds`, held on its last frame if it is shorter)
 * and from which of its own seconds it starts, after CLEAN (`from`). */
export interface CardTiming {
  seconds: number;
  from?: number;
}

const familyOf = (clip: { width: number; height: number }): Family =>
  clip.width < clip.height ? 'portrait' : 'landscape';

/** Where a clip shows: as large as its family's area allows, at its own
 * shape, centred in it. A landscape clip without a browser bar may use the
 * bar's height too. */
function boxOf(l: Layout, clip: FloatingClip): Box {
  const area = l.area[familyOf(clip)];
  const extra = familyOf(clip) === 'landscape' && !clip.browser ? l.chrome : 0;
  const room = { x: area.x, y: area.y - extra, w: area.w, h: area.h + extra };
  const scale = Math.min(room.w / clip.width, room.h / clip.height);
  const w = Math.round(clip.width * scale);
  const h = Math.round(clip.height * scale);
  return {
    x: room.x + Math.round((room.w - w) / 2),
    y: room.y + Math.round((room.h - h) / 2),
    w,
    h,
  };
}

/** The canvas with the card cut out of it: its shadow, its edge and, for a
 * staff recording, a plain browser bar showing app.entrisa.com. */
async function cardFrame(page: Page, shape: Shape, box: Box, browser: boolean, file: string) {
  const l = LAYOUT[shape];
  const c = browser ? l.chrome : 0;
  const card = { x: box.x, y: box.y - c, w: box.w, h: box.h + c };
  const r = RADIUS;
  // The canvas, with a rounded hole where the card is (even-odd path).
  const hole = `M0 0H${String(l.width)}V${String(l.height)}H0Z M${String(card.x + r)} ${String(card.y)}H${String(card.x + card.w - r)}A${String(r)} ${String(r)} 0 0 1 ${String(card.x + card.w)} ${String(card.y + r)}V${String(card.y + card.h - r)}A${String(r)} ${String(r)} 0 0 1 ${String(card.x + card.w - r)} ${String(card.y + card.h)}H${String(card.x + r)}A${String(r)} ${String(r)} 0 0 1 ${String(card.x)} ${String(card.y + card.h - r)}V${String(card.y + r)}A${String(r)} ${String(r)} 0 0 1 ${String(card.x + r)} ${String(card.y)}Z`;
  const mask = `url("data:image/svg+xml;base64,${Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(l.width)}" height="${String(l.height)}"><path fill-rule="evenodd" fill="#fff" d="${hole}"/></svg>`,
  ).toString('base64')}")`;
  const bg = canvas(l);
  const pos = (b: Box) => `left:${px(b.x)};top:${px(b.y)};width:${px(b.w)};height:${px(b.h)}`;
  await shot(
    page,
    doc(
      l,
      `<div class="world">${bg.html}<div class="shadow" style="${pos(card)}"></div></div>
       <div class="edge" style="${pos(card)}"></div>
       ${browser ? `<div class="bar" style="${pos({ x: card.x, y: card.y, w: card.w, h: c })}"><span class="dots3"><i></i><i></i><i></i></span><span class="addr">app.entrisa.com</span></div>` : ''}`,
      `${bg.css}
      .world{position:absolute;inset:0;-webkit-mask-image:${mask};mask-image:${mask}}
      .shadow{position:absolute;border-radius:${px(r)};background:#fff;
        box-shadow:0 30px 60px -24px rgba(11,59,60,.32),0 8px 20px -10px rgba(11,59,60,.18)}
      .edge{position:absolute;border-radius:${px(r)};box-shadow:0 0 0 1px rgba(11,59,60,.12)}
      .bar{position:absolute;border-radius:${px(r)} ${px(r)} 0 0;background:#FBFAF7;border-bottom:1px solid #E3DED3;
        display:flex;align-items:center;gap:${px(c * 0.5)};padding:0 ${px(c * 0.55)}}
      .dots3{display:flex;gap:${px(c * 0.16)}}
      .dots3 i{display:block;width:${px(c * 0.22)};height:${px(c * 0.22)};border-radius:50%;background:#C9D3D6}
      .addr{flex:1;max-width:56%;margin:0 auto;height:${px(c * 0.62)};border-radius:999px;background:#EEF0EC;color:#3D5758;
        font:500 ${px(c * 0.36)}/1 ui-sans-serif,system-ui,sans-serif;display:flex;align-items:center;justify-content:center}`,
    ),
    file,
  );
}

function ffmpeg(args: string[]) {
  const r = spawnSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.slice(-1).join(' ')}`);
}

const frames = new Map<string, string>();

/**
 * One clip in the floating card, as its own short video (`out`): the canvas,
 * the card and the clip, `timing.seconds` long. The clip is any recording or
 * ready-made video; it is scaled to the card at its own shape, and a
 * recording's blank frames are left out first (`clip.clean`).
 */
export async function floatingCard(
  page: Page,
  shape: Shape,
  clip: FloatingClip,
  timing: CardTiming,
  out: string,
): Promise<void> {
  const l = LAYOUT[shape];
  const box = boxOf(l, clip);
  const key = `${shape}-${String(box.x)}-${String(box.y)}-${String(box.w)}-${String(box.h)}-${String(clip.browser)}`;
  let frame = frames.get(key);
  if (!frame) {
    frame = `${OUT}stage-${key}.png`;
    await cardFrame(page, shape, box, clip.browser, frame);
    frames.set(key, frame);
  }
  ffmpeg([
    ...[
      '-f',
      'lavfi',
      '-i',
      `color=c=${TEAL}:s=${String(l.width)}x${String(l.height)}:r=${String(FPS)}`,
    ],
    ...['-i', clip.file],
    ...['-loop', '1', '-i', frame],
    '-filter_complex',
    `[1:v]${cleanFilter(clip.clean, timing.from ?? 0)},scale=${String(box.w)}:${String(box.h)}:flags=lanczos,fps=${String(FPS)},tpad=stop_mode=clone:stop_duration=${String(timing.seconds)},setsar=1[rec];` +
      `[0:v][rec]overlay=${String(box.x)}:${String(box.y)}:shortest=0[a];[a][2:v]overlay=0:0,format=yuv420p[v]`,
    ...['-map', '[v]', '-t', timing.seconds.toFixed(3), '-an', '-r', String(FPS)],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', out],
  ]);
}

/** A scene's clip: its recording in this cut, or its ready-made file. */
function clipOf(cut: Cut, scene: Scene): FloatingClip {
  if (scene.clip) {
    const file = `${CLIPS}${scene.clip.file}`;
    if (!existsSync(file))
      throw new Error(`${scene.id}: ${file} is missing (README, "A clip in the floating card")`);
    return { file, width: scene.clip.width, height: scene.clip.height, browser: false };
  }
  const file = `${OUT}${cut}/${scene.id}.webm`;
  const size =
    scene.viewport === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  return {
    file,
    ...size,
    browser: scene.viewport === 'staff',
    clean: cleanOf(cut, scene.id, file),
  };
}

/** One caption pill: Deep Teal, white text (about 12:1), placed for its card. */
async function pill(page: Page, shape: Shape, family: Family, text: string, file: string) {
  const l = LAYOUT[shape];
  const c = l.pill[family];
  const margin = Math.round(l.width * 0.05);
  const edge =
    'left' in c.at
      ? `left:${px(c.at.left)};right:${px(l.width - c.at.left - c.maxWidth)};top:${px(l.header.h)};bottom:0;align-items:center`
      : 'top' in c.at
        ? `left:0;right:0;top:${px(c.at.top)};padding:0 ${px(margin)}`
        : `left:0;right:0;bottom:${px(c.at.bottom)};padding:0 ${px(margin)}`;
  await page.setViewportSize({ width: l.width, height: l.height });
  await page.setContent(
    doc(
      l,
      `<div class="row"><p class="pill display">${esc(text)}</p></div>`,
      `.row{position:absolute;${edge};display:flex;justify-content:center}
       .pill{margin:0;max-width:${px(c.maxWidth)};background:${TEAL};color:#fff;
         padding:${px(c.font * 0.36)} ${px(c.font * 0.72)};text-align:center;
         font-weight:600;font-size:${px(c.font)};line-height:1.2;letter-spacing:-.005em;text-wrap:balance;
         box-shadow:0 16px 36px -18px rgba(11,59,60,.6)}`,
    ),
  );
  await page.evaluate(() => document.fonts.ready);
  // A full pill on one line; on two, corners that keep the text clear of them.
  await page.evaluate((font) => {
    const p = document.querySelector<HTMLElement>('.pill');
    if (p) p.style.borderRadius = `${String(Math.min(p.offsetHeight / 2, font * 0.9))}px`;
  }, c.font);
  await page.screenshot({ path: file, omitBackground: true });
}

/** Renders an animated page frame by frame (its CSS animations, paused and
 * stepped), as numbered PNGs in `dir`. */
async function animate(page: Page, l: Layout, html: string, seconds: number, dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  await page.setViewportSize({ width: l.width, height: l.height });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const count = Math.round(seconds * FPS);
  for (let i = 0; i < count; i++) {
    await page.evaluate(
      (ms) => {
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = ms;
        }
      },
      (i * 1000) / FPS,
    );
    await page.screenshot({
      path: `${dir}${String(i).padStart(4, '0')}.png`,
      omitBackground: true,
    });
  }
}

/** Lines that slide up into view, each at its time; `out` slides them all away. */
const slide = (lines: { html: string; at: number }[], out?: number) =>
  lines
    .map(
      ({ html, at }) =>
        `<span class="mask"><span class="line" style="animation:up .45s cubic-bezier(.2,.8,.2,1) ${at.toFixed(2)}s both${out === undefined ? '' : `,away .25s cubic-bezier(.5,0,.75,0) ${out.toFixed(2)}s forwards`}">${html}</span></span>`,
    )
    .join('');
const KEYFRAMES = `@keyframes up{from{transform:translateY(105%);opacity:0}to{transform:none;opacity:1}}
  @keyframes away{to{transform:translateY(-110%);opacity:0}}
  @keyframes pop{from{transform:scale(.6);opacity:0}to{transform:none;opacity:1}}
  @keyframes rise{from{transform:translateY(24px);opacity:0}to{transform:none;opacity:1}}`;
const hl = (text: string) => `<em>${esc(text)}</em>`;

/**
 * The opener: the first spoken line, word for word, in two beats timed to the
 * voice ("Getting set up takes a few minutes." 0.15 to 1.55 s; "Add your logo
 * and pick your brand color." 2.2 to 4.15 s, measured from the sound), each
 * key phrase in Sunset Orange at display size. Then the first clip cuts in.
 */
async function opener(page: Page, shape: Shape, dir: string) {
  const l = LAYOUT[shape];
  const bg = canvas(l);
  const beat1 = slide(
    [
      { html: 'Getting set up', at: 0.1 },
      { html: `takes ${hl('a few minutes.')}`, at: 0.8 },
    ],
    1.95,
  );
  const beat2 = slide([
    { html: 'Add your logo', at: 2.15 },
    { html: `and pick your ${hl('brand color.')}`, at: 2.95 },
  ]);
  const dot = Math.round(l.opener * 0.16);
  const html = doc(
    l,
    `${bg.html}<div class="stage"><div class="lead"><i></i><i></i><i></i></div>
      <div class="beat display">${beat1}</div><div class="beat display">${beat2}</div></div>`,
    `${bg.css}${KEYFRAMES}
     .stage{position:absolute;left:${px(l.width * 0.06)};right:${px(l.width * 0.06)};top:${px(l.header.h)};bottom:0;display:grid;place-items:center}
     .beat{grid-area:1/1;display:flex;flex-direction:column;align-items:center;text-align:center;color:${TEAL};
       font-weight:700;font-size:${px(l.opener)};line-height:1.04;letter-spacing:-.028em}
     .lead{grid-area:1/1;align-self:center;transform:translateY(-${px(l.opener * 1.75)});display:flex;gap:${px(dot * 0.7)}}
     .lead i{display:block;width:${px(dot)};height:${px(dot)};border-radius:50%;animation:pop .3s cubic-bezier(.2,.8,.2,1) both}
     .lead i:nth-child(1){background:${TEAL}}.lead i:nth-child(2){background:${TEAL_LIGHT};animation-delay:.06s}.lead i:nth-child(3){background:${SUNSET_ON_DARK};animation-delay:.12s}
     .mask{display:block;overflow:hidden;padding:.04em .06em .12em}
     .line{display:block;text-wrap:balance}
     em{font-style:normal;color:${SUNSET}}`,
  );
  await animate(page, l, html, OPENER + CUT_FADE, dir);
}

/**
 * The end card, over the last seconds: a warm block wipes in from the right
 * (led by a Sunset Orange band), then the Entrisa mark, the headline (Deep
 * Teal, its last phrase in Sunset Orange at display size) and the entrisa.com
 * pill (white on #C84314, 4.92:1). Transparent where the wipe has not reached.
 */
async function endCard(page: Page, shape: Shape, dir: string) {
  const l = LAYOUT[shape];
  const bg = canvas(l);
  const band = Math.round(l.width * 0.07);
  const mark = Math.round(l.headline * 1.15);
  const html = doc(
    l,
    `<div class="panel">${bg.html}
      <div class="stage">
        <img class="mark" src="${svgData('entrisa-mark-deep-teal.svg')}" alt="">
        <h1 class="display">${slide([
          { html: 'Every visitor.', at: 0.55 },
          { html: `Screened, signed, ${hl('accounted for.')}`, at: 0.72 },
        ])}</h1>
        <p class="cta display">entrisa.com</p>
      </div></div><div class="band"></div>`,
    `${bg.css}${KEYFRAMES}
     @keyframes wipe{from{transform:translateX(100%)}to{transform:none}}
     @keyframes lead{from{transform:translateX(${px(l.width)})}to{transform:translateX(-${px(band)})}}
     .panel{position:absolute;inset:0;overflow:hidden;animation:wipe ${String(WIPE)}s cubic-bezier(.7,0,.25,1) both}
     .band{position:absolute;top:0;bottom:0;left:0;width:${px(band)};background:${SUNSET_ON_DARK};animation:lead ${String(WIPE)}s cubic-bezier(.7,0,.25,1) both}
     .stage{position:absolute;left:${px(l.width * 0.06)};right:${px(l.width * 0.06)};top:${px(l.header.h)};bottom:0;
       display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${px(l.headline * 0.42)}}
     .mark{width:${px(mark)};height:${px(mark)};animation:rise .35s cubic-bezier(.2,.8,.2,1) .42s both}
     h1{margin:0;display:flex;flex-direction:column;align-items:center;text-align:center;color:${TEAL};
       font-weight:700;font-size:${px(l.headline)};line-height:1.04;letter-spacing:-.028em}
     .mask{display:block;overflow:hidden;padding:.04em .06em .12em}
     .line{display:block;text-wrap:balance}
     em{font-style:normal;color:${SUNSET}}
     .cta{margin:${px(l.headline * 0.1)} 0 0;background:${SUNSET};color:#fff;border-radius:999px;
       font-weight:700;font-size:${px(l.headline * 0.46)};line-height:1;letter-spacing:.005em;
       padding:${px(l.headline * 0.26)} ${px(l.headline * 0.56)};box-shadow:0 16px 32px -16px rgba(200,67,20,.55);
       animation:pop .3s cubic-bezier(.2,.8,.2,1) 1.0s both}`,
  );
  await animate(page, l, html, END_CARD, dir);
}

async function build(page: Page, cut: Cut, shape: Shape) {
  const dir = `${OUT}${cut}/${shape}/`;
  mkdirSync(dir, { recursive: true });
  const scenes = scenesOf(cut);
  const total = scenes.reduce((n, s) => n + s.seconds, 0);
  const endAt = total - END_CARD;

  // 1. Each scene in the floating card. The first starts after the opener;
  //    every one but the last runs CUT_FADE longer, for the cut.
  const parts: string[] = [];
  const spans: { scene: Scene; from: number; to: number }[] = [];
  let at = 0;
  for (const [i, scene] of scenes.entries()) {
    const from = i === 0 ? OPENER : at;
    const to = at + scene.seconds;
    const clip = clipOf(cut, scene);
    const part = `${dir}${scene.id}.mp4`;
    await floatingCard(
      page,
      shape,
      clip,
      {
        seconds: to - from + (i < scenes.length - 1 ? CUT_FADE : 0),
        from: i === 0 ? (clip.clean?.from ?? 0) : 0,
      },
      part,
    );
    parts.push(part);
    spans.push({ scene, from, to });
    at = to;
  }

  // 2. A pill per English line, for its scene's card, shown while the card is.
  const lines = cues(cut, 'en', 'caption');
  const pills: { file: string; start: number; end: number }[] = [];
  for (const [i, cue] of lines.entries()) {
    const span = spans.find((s) => s.scene.id === cue.scene);
    if (!span) continue;
    const start = Math.max(cue.start, span.from) + 0.05;
    const end = Math.min(cue.end, endAt) - 0.05;
    if (end - start < 1) continue;
    const file = `${dir}pill-${String(i)}.png`;
    await pill(page, shape, familyOf(clipOf(cut, span.scene)), cue.text, file);
    pills.push({ file, start, end });
  }

  // 3. The opener, the cards cut together at the scenes' own times, the pills,
  //    then the end card wiped in over the last seconds. Encoded once.
  const openerDir = `${OUT}opener-${shape}/`;
  const endDir = `${OUT}end-${shape}/`;
  const inputs = ['-framerate', String(FPS), '-i', `${openerDir}%04d.png`];
  for (const p of parts) inputs.push('-i', p);
  for (const p of pills) inputs.push('-loop', '1', '-t', String(total), '-i', p.file);
  inputs.push('-framerate', String(FPS), '-i', `${endDir}%04d.png`);
  const graph: string[] = [];
  const norm = (i: number) =>
    `[${String(i)}:v]fps=${String(FPS)},format=yuv420p,setsar=1[n${String(i)}]`;
  for (let i = 0; i <= parts.length; i++) graph.push(norm(i));
  let last = '[n0]';
  spans.forEach((span, i) => {
    graph.push(
      `${last}[n${String(i + 1)}]xfade=transition=fade:duration=${String(CUT_FADE)}:offset=${span.from.toFixed(3)}[x${String(i)}]`,
    );
    last = `[x${String(i)}]`;
  });
  pills.forEach((p, i) => {
    const input = 1 + parts.length + i;
    graph.push(
      `[${String(input)}:v]format=rgba,fade=t=in:st=${p.start.toFixed(3)}:d=${String(PILL_FADE)}:alpha=1,fade=t=out:st=${(p.end - PILL_FADE).toFixed(3)}:d=${String(PILL_FADE)}:alpha=1[p${String(i)}]`,
      `${last}[p${String(i)}]overlay=0:0:enable='between(t,${p.start.toFixed(3)},${p.end.toFixed(3)})'[o${String(i)}]`,
    );
    last = `[o${String(i)}]`;
  });
  const end = 1 + parts.length + pills.length;
  graph.push(
    `[${String(end)}:v]format=rgba,tpad=start_duration=${endAt.toFixed(3)}:color=0x00000000[e]`,
    `${last}[e]overlay=0:0:eof_action=repeat,format=yuv420p[out]`,
  );
  // The silent video; the sound is added after (audio.ts), without re-encoding it.
  const file = silentOf(cut, shape);
  ffmpeg([
    ...inputs,
    '-filter_complex',
    graph.join(';'),
    ...['-map', '[out]', '-t', String(total), '-an', '-r', String(FPS)],
    ...['-c:v', 'libx264', '-profile:v', 'high', '-level:v', '4.1', '-pix_fmt', 'yuv420p'],
    ...['-preset', 'veryslow'],
    ...['-crf', '28', '-movflags', '+faststart', file],
  ]);
  return { file, total };
}

/** Where a shape's silent video is kept between the picture and the sound. */
const silentOf = (cut: Cut, shape: Shape) => `${OUT}${cut}/${shape}/video.mp4`;
/** The previous video version's committed file. */
const previousOf = (cut: Cut, shape: Shape) =>
  `${MEDIA}${fileOf(cut, 'mp4', shape).replace(/-v\d+\.mp4$/, `-v${String(MP4_VERSION - 1)}.mp4`)}`;

async function main() {
  // --audio-only: keep the pictures (.out/<cut>/<shape>/video.mp4) and only
  // make and add the sound. --audio-from-mp4: the same, taking the pictures
  // from the committed files of the previous video version in public/media.
  // --sound-from-mp4: new pictures, with the previous version's sound copied
  // as it is (its AAC track, not re-encoded): for a new look over the same voice.
  const fromMp4 = process.argv.includes('--audio-from-mp4');
  const soundFromMp4 = process.argv.includes('--sound-from-mp4');
  const audioOnly = fromMp4 || process.argv.includes('--audio-only');
  const picturesOf = (cut: Cut, shape: Shape) =>
    fromMp4 ? previousOf(cut, shape) : silentOf(cut, shape);
  mkdirSync(MEDIA, { recursive: true });
  const built: Record<string, unknown> = {};
  if (!audioOnly) {
    const browser = await chromium.launch();
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const shape of ['wide', 'tall'] as const) {
      await page.setViewportSize({ width: LAYOUT[shape].width, height: LAYOUT[shape].height });
      await opener(page, shape, `${OUT}opener-${shape}/`);
      await endCard(page, shape, `${OUT}end-${shape}/`);
    }
    for (const cut of ['full', 'core'] as const)
      for (const shape of ['wide', 'tall'] as const) {
        await page.setViewportSize({ width: LAYOUT[shape].width, height: LAYOUT[shape].height });
        await build(page, cut, shape);
      }
    await browser.close();
    // A poster per shape: the pass, from the full cut's check-in scene.
    const passAt = (scenesOf('full')[0]?.seconds ?? 15) + 13;
    for (const shape of ['wide', 'tall'] as const)
      ffmpeg([
        ...['-ss', String(passAt), '-i', silentOf('full', shape)],
        ...['-frames:v', '1', '-q:v', '4', `${MEDIA}${fileOf('full', 'poster', shape)}`],
      ]);
  }
  for (const cut of ['full', 'core'] as const) {
    const total = durationOf(picturesOf(cut, 'wide'));
    if (soundFromMp4) {
      for (const shape of ['wide', 'tall'] as const) {
        const previous = previousOf(cut, shape);
        const seconds = durationOf(previous);
        if (Math.abs(seconds - total) > 0.1)
          throw new Error(
            `${previous} is ${String(seconds)} s, the new pictures ${String(total)} s: the timing changed, so the sound must be made again`,
          );
        const file = `${MEDIA}${fileOf(cut, 'mp4', shape)}`;
        mux(silentOf(cut, shape), previous, file);
        built[file] = { seconds: total, ...loudnessOf(file), soundFrom: previous };
      }
      continue;
    }
    // The sound: one soundtrack per cut, the same for both shapes.
    const sound = soundtrack(cut, total, OUT);
    for (const shape of ['wide', 'tall'] as const) {
      const file = `${MEDIA}${fileOf(cut, 'mp4', shape)}`;
      mux(picturesOf(cut, shape), sound.file, file);
      built[file] = { seconds: total, ...loudnessOf(file), lines: sound.lines };
    }
  }
  writeFileSync(`${OUT}built.json`, JSON.stringify(built, null, 2));
}

// Run as a script (assemble.sh); importable for floatingCard alone.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
