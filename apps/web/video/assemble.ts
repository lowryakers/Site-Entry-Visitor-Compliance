// Builds "See how it works" (decision 0050) from the clips record.ts made, in
// two shapes for each cut: wide 1920x1080 for desktops, tall 1080x1350 (4:5)
// for phones. Version 5 of the look (decision 0118): the opener's style from
// start to finish, in Entrisa's palette:
//
// - A warm white canvas (#F6F4EF) with a faint blueprint grid, three-dot corner
//   accents, and a header bar: the Entrisa logo left, HOW IT WORKS right.
// - The kinetic-type opener's first beat, as it was (decision 0116), timed to
//   the first spoken line.
// - Then one shot per spoken line, cut on its first word (scenes.ts,
//   `timeline`): a short headline in Bricolage Grotesque, Deep Teal with its key
//   phrase in Sunset Orange, its words rising 60 ms apart; beside it (wide) or
//   under it (tall) the screen, cropped tight to the part that matters in a
//   floating card (24px corners, a soft shadow), phone screens in a plain phone
//   frame, pushed in slowly (1.00 to 1.04 over the shot), with a Sunset Orange
//   ring on the thing the key phrase names. Headline, card and ring change on
//   the same cut. A few lines are type-only beats on the canvas instead.
// - No words of the voiceover are drawn: they are in the caption tracks.
// - The end card, as it was: a right-to-left warm wipe into the Entrisa mark, a
//   Deep Teal headline with one Sunset Orange phrase, and an entrisa.com pill.
//
// Each shot opens on its recording's mark (record.ts: when the screen is ready
// and where the ring and the crop are), so no blank or loading frame is shown.
// Everything drawn is drawn here in Chromium with the site's own font, logo and
// colors; ffmpeg stacks it. H.264 High, yuv420p, CRF 28, +faststart. Then the
// sound (audio.ts), added without re-encoding.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import {
  fileOf,
  HOLD,
  MP4_VERSION,
  scenesOf,
  timeline,
  TIMING,
  type Cut,
  type Line,
  type Scene,
  type Shape,
} from './scenes.ts';
import { durationOf, loudnessOf, mux, soundtrack } from './audio.ts';
import type { Mark } from './record.ts';

const OUT = fileURLToPath(new URL('./.out/', import.meta.url));
const MEDIA = fileURLToPath(new URL('../public/media/', import.meta.url));
const CLIPS = fileURLToPath(new URL('./clips/', import.meta.url));
const brand = (name: string) => fileURLToPath(new URL(`../public/brand/${name}`, import.meta.url));
const FONT = brand('fonts/bricolage-grotesque-display-v1.woff2');

// The brand (apps/api/src/site/pages.ts): Deep Teal ink, Soft Warm White canvas,
// Sunset Orange accents: #C84314 on light (large display text only: 4.48:1 on
// the canvas; the rings, 5.0:1 on the app's white), #FF6B35 on dark and as
// decoration.
const TEAL = '#0B3B3C';
const TEAL_LIGHT = '#135557';
const CANVAS = '#F6F4EF';
const GRID = 'rgba(11,59,60,0.05)';
const SUNSET = '#C84314';
const SUNSET_ON_DARK = '#FF6B35';
/** Around a phone in its card, and the phone's own frame. */
const PHONE_TINT = '#E6EEEC';
const PHONE_BODY = '#13292A';

const FPS = TIMING.fps;
/** The opener as drawn in version 4 (decision 0116): rendered whole, unchanged;
 * its first beat is shown, up to the second line's first word. */
const OPENER = 4.5;
const CUT_FADE = 0.18;
/** The end card: the last seconds of every cut, after the last spoken line. */
const END_CARD = TIMING.endCard;
const WIPE = 0.4;
/** The slow push-in on every screen: this much larger by the end of its shot. */
const PUSH = 0.04;
/** The headline's words rise this far apart (the site's hero, decision 0114). */
const STAGGER = 0.06;
/** Seconds of a headline's own motion, drawn frame by frame, then held. */
const HEADLINE_MOTION = 0.9;
/** When the ring appears in its shot: with the headline's first words. */
const RING_AT = 0.12;
const RING_MOTION = 0.8;
/** Seconds after a mark before its shot's first frame: the screen is painted. */
const SETTLE = 0.3;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Layout {
  width: number;
  height: number;
  /** The header bar's height, and its logo and label sizes. */
  header: { h: number; logo: number; label: number };
  /** Where a shot's headline sits, and its largest size. */
  title: Box & { font: number };
  /** The area the card is fitted into, centred, and the shapes it may take. */
  card: Box & { minAspect: number; maxAspect: number };
  /** Font sizes of the opener (and the type-only beats) and the end card's headline. */
  opener: number;
  headline: number;
  /** Which corners carry the three dots. */
  dots: ('tl' | 'tr' | 'bl' | 'br')[];
}

// Safe margins of at least 5%. The header, opener, end card and dots are as in
// version 4. Wide: headline left, card right. Tall: headline on top, card under
// it, clear of a phone player's controls at the bottom.
const LAYOUT: Record<Shape, Layout> = {
  wide: {
    width: 1920,
    height: 1080,
    header: { h: 80, logo: 34, label: 18 },
    title: { x: 112, y: 80, w: 740, h: 1000, font: 104 },
    card: { x: 916, y: 146, w: 900, h: 868, minAspect: 0.78, maxAspect: 2 },
    opener: 116,
    headline: 92,
    dots: ['tr', 'bl'],
  },
  tall: {
    width: 1080,
    height: 1350,
    header: { h: 76, logo: 32, label: 18 },
    title: { x: 64, y: 112, w: 952, h: 312, font: 96 },
    card: { x: 56, y: 452, w: 968, h: 818, minAspect: 0.9, maxAspect: 2 },
    opener: 104,
    headline: 84,
    dots: ['bl', 'br'],
  },
};
const RADIUS = 24;

/** A phone recording sits in this frame (in its own pixels): the screen inside
 * a plain body, on a tint wide enough for any crop. */
const PHONE = {
  width: 938,
  height: 992,
  body: { x: 260, y: 60, w: 418, h: 872, r: 56 },
  bezel: 14,
  screenRadius: 42,
};
const SCREEN = { phone: { width: 390, height: 844 }, staff: { width: 1280, height: 800 } };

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

function ffmpeg(args: string[]) {
  const r = spawnSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.slice(-1).join(' ')}`);
}

/** Renders an animated page frame by frame (its CSS animations, paused and
 * stepped), as numbered PNGs in `dir`. */
async function animate(
  page: Page,
  l: { width: number; height: number },
  html: string,
  seconds: number,
  dir: string,
) {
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

/** A rounded rectangle as an SVG path. */
const rounded = (b: Box, r: number) =>
  `M${String(b.x + r)} ${String(b.y)}H${String(b.x + b.w - r)}A${String(r)} ${String(r)} 0 0 1 ${String(b.x + b.w)} ${String(b.y + r)}V${String(b.y + b.h - r)}A${String(r)} ${String(r)} 0 0 1 ${String(b.x + b.w - r)} ${String(b.y + b.h)}H${String(b.x + r)}A${String(r)} ${String(r)} 0 0 1 ${String(b.x)} ${String(b.y + b.h - r)}V${String(b.y + r)}A${String(r)} ${String(r)} 0 0 1 ${String(b.x + r)} ${String(b.y)}Z`;

/** The canvas with the card cut out of it, its shadow and its edge. */
async function cardFrame(page: Page, shape: Shape, card: Box, file: string) {
  const l = LAYOUT[shape];
  const hole = `M0 0H${String(l.width)}V${String(l.height)}H0Z ${rounded(card, RADIUS)}`;
  const mask = `url("data:image/svg+xml;base64,${Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(l.width)}" height="${String(l.height)}"><path fill-rule="evenodd" fill="#fff" d="${hole}"/></svg>`,
  ).toString('base64')}")`;
  const bg = canvas(l);
  const pos = (b: Box) => `left:${px(b.x)};top:${px(b.y)};width:${px(b.w)};height:${px(b.h)}`;
  await page.setViewportSize({ width: l.width, height: l.height });
  await shot(
    page,
    doc(
      l,
      `<div class="world">${bg.html}<div class="shadow" style="${pos(card)}"></div></div>
       <div class="edge" style="${pos(card)}"></div>`,
      `${bg.css}
      .world{position:absolute;inset:0;-webkit-mask-image:${mask};mask-image:${mask}}
      .shadow{position:absolute;border-radius:${px(RADIUS)};background:#fff;
        box-shadow:0 30px 60px -24px rgba(11,59,60,.32),0 8px 20px -10px rgba(11,59,60,.18)}
      .edge{position:absolute;border-radius:${px(RADIUS)};box-shadow:0 0 0 1px rgba(11,59,60,.12)}`,
    ),
    file,
  );
}

/** The plain phone: its body and the tint around it, with the screen left clear. */
async function phoneFrame(page: Page, file: string) {
  const b = PHONE.body;
  const screen = {
    x: b.x + PHONE.bezel,
    y: b.y + PHONE.bezel,
    w: b.w - 2 * PHONE.bezel,
    h: b.h - 2 * PHONE.bezel,
  };
  const all = { x: 0, y: 0, w: PHONE.width, h: PHONE.height };
  await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}</style>
    <svg xmlns="http://www.w3.org/2000/svg" width="${String(PHONE.width)}" height="${String(PHONE.height)}">
      <path fill-rule="evenodd" fill="${PHONE_TINT}" d="M0 0H${String(all.w)}V${String(all.h)}H0Z ${rounded(b, b.r)}"/>
      <path fill-rule="evenodd" fill="${PHONE_BODY}" d="${rounded(b, b.r)} ${rounded(screen, PHONE.screenRadius)}"/>
    </svg>`);
  await page.screenshot({ path: file, omitBackground: true });
}

/** A screen's own pixels and where they sit in its frame: a staff screen is its
 * own frame; a phone's sits in the plain phone. */
interface Device {
  width: number;
  height: number;
  /** Where the screen's top left corner is in the frame. */
  at: { x: number; y: number };
  phone: boolean;
}
const deviceOf = (phone: boolean, size = SCREEN.staff): Device =>
  phone
    ? {
        width: PHONE.width,
        height: PHONE.height,
        at: { x: PHONE.body.x + PHONE.bezel, y: PHONE.body.y + PHONE.bezel },
        phone,
      }
    : { width: size.width, height: size.height, at: { x: 0, y: 0 }, phone };

/** What a shot crops to, in its frame's pixels, the card it fills, and the ring. */
interface Framing {
  crop: Box;
  card: Box;
  ring?: { box: Box; radius: number; stroke: number };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * The crop for a mark: its frame box with a margin, widened to a card shape the
 * layout allows, never zoomed past 1.6x (the recordings are 1x), kept inside
 * the screen's frame; the card is that shape, centred in the card area.
 */
function framingOf(shape: Shape, device: Device, mark: Mark | undefined): Framing {
  const l = LAYOUT[shape];
  const shift = (b: Box): Box => ({ ...b, x: b.x + device.at.x, y: b.y + device.at.y });
  const body = PHONE.body;
  const whole = device.phone
    ? { x: body.x, y: body.y, w: body.w, h: body.h }
    : { x: 0, y: 0, w: device.width, h: device.height };
  const marked = mark && !mark.screen ? shift(mark.frame) : whole;
  // A phone is always shown from the top of its body down.
  const top = device.phone ? Math.min(marked.y, body.y) : marked.y;
  const frame = { ...marked, y: top, h: marked.y + marked.h - top };
  const pad = device.phone ? 32 : 28;
  let w = frame.w + 2 * pad;
  let h = frame.h + 2 * pad;
  const aspect = clamp(w / h, l.card.minAspect, l.card.maxAspect);
  if (w / h < aspect) w = h * aspect;
  else h = w / aspect;
  const card = { w: l.card.w, h: l.card.w / aspect };
  if (card.h > l.card.h) {
    card.h = l.card.h;
    card.w = l.card.h * aspect;
  }
  const MAX_ZOOM = 1.6;
  if (card.w / w > MAX_ZOOM) {
    w = card.w / MAX_ZOOM;
    h = w / aspect;
  }
  // Inside the frame, and inside the page where its window was narrowed: a
  // crop larger than that shrinks to fit, keeping its shape.
  const bound =
    mark && !device.phone
      ? { width: Math.min(device.width, mark.view.w), height: Math.min(device.height, mark.view.h) }
      : device;
  const fit = Math.min(1, bound.width / w, bound.height / h);
  w *= fit;
  h *= fit;
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  const crop = {
    x: Math.round(clamp(cx - w / 2, 0, bound.width - w)),
    y: Math.round(clamp(cy - h / 2, 0, bound.height - h)),
    w: Math.round(w),
    h: Math.round(h),
  };
  const cw = Math.round(card.w / 2) * 2;
  const ch = Math.round(card.h / 2) * 2;
  const placed = {
    x: l.card.x + Math.round((l.card.w - cw) / 2),
    y: l.card.y + Math.round((l.card.h - ch) / 2),
    w: cw,
    h: ch,
  };
  if (!mark) return { crop, card: placed };
  const scale = cw / crop.w;
  // About 7 px wide in the wide cut and 9 px in the tall one, after the zoom.
  const stroke = Math.max(3, Math.round((shape === 'wide' ? 7 : 9) / scale));
  const gap = mark.screen ? 10 : Math.round(8 / Math.min(scale, 1.2) + stroke / 2);
  const target = mark.screen ? { ...whole } : shift(mark.focus);
  const box = {
    x: target.x - gap,
    y: target.y - gap,
    w: target.w + 2 * gap,
    h: target.h + 2 * gap,
  };
  return { crop, card: placed, ring: { box, radius: mark.screen ? body.r + gap : 14, stroke } };
}

/** The ring, drawn frame by frame in its frame's pixels: it pops in, and a
 * softer halo pulses out from it once. Transparent around it. */
async function ring(page: Page, device: Device, r: NonNullable<Framing['ring']>, dir: string) {
  const html = `<!doctype html><html><head><style>
    html,body{margin:0;width:${px(device.width)};height:${px(device.height)};background:transparent;overflow:hidden}
    .r,.h{position:absolute;left:${px(r.box.x)};top:${px(r.box.y)};width:${px(r.box.w)};height:${px(r.box.h)};
      border-radius:${px(r.radius)};box-sizing:border-box}
    .r{border:${px(r.stroke)} solid ${SUNSET};animation:pop .28s cubic-bezier(.2,.8,.2,1) both}
    .h{border:${px(r.stroke)} solid ${SUNSET_ON_DARK};animation:halo .62s cubic-bezier(.2,.7,.3,1) .12s both}
    @keyframes pop{from{opacity:0;transform:scale(1.12)}to{opacity:1;transform:none}}
    @keyframes halo{from{opacity:.7;transform:scale(1)}to{opacity:0;transform:scale(1.18)}}
  </style></head><body><div class="h"></div><div class="r"></div></body></html>`;
  await animate(page, { width: device.width, height: device.height }, html, RING_MOTION, dir);
}

/** `**phrase**` in a headline is its key phrase, in Sunset Orange. Each word is
 * a span that rises in turn; punctuation stays with its word, in Deep Teal. */
function words(headline: string): string {
  const out: { text: string; key: boolean }[][] = [];
  let spaced = true;
  for (const part of headline.split(/(\*\*[^*]+\*\*)/)) {
    if (!part) continue;
    const key = part.startsWith('**');
    const text = key ? part.slice(2, -2) : part;
    const glue = !spaced && !/^\s/.test(text);
    text
      .split(/\s+/)
      .filter(Boolean)
      .forEach((word, i) => {
        const last = out[out.length - 1];
        if (i === 0 && glue && last) last.push({ text: word, key });
        else out.push([{ text: word, key }]);
      });
    spaced = /\s$/.test(text);
  }
  return out
    .map(
      (pieces, i) =>
        `<span class="w" style="animation-delay:${(i * STAGGER).toFixed(2)}s">${pieces
          .map((p) => (p.key ? `<em>${esc(p.text)}</em>` : esc(p.text)))
          .join('')}</span>`,
    )
    .join(' ');
}
const RISE = `@keyframes word{from{transform:translateY(.32em);opacity:0;filter:blur(6px)}to{transform:none;opacity:1;filter:none}}
  .w{display:inline-block;animation:word .35s cubic-bezier(.22,1,.36,1) both}
  em{font-style:normal;color:${SUNSET}}`;

/** The largest size, up to `font`, at which the text fits the box. */
async function fitText(page: Page, selector: string, box: Box, font: number): Promise<number> {
  return page.evaluate(
    ({ selector, box, font }) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return font;
      let size = font;
      for (; size > 40; size -= 2) {
        el.style.fontSize = `${String(size)}px`;
        if (el.scrollHeight <= box.h && el.scrollWidth <= box.w) break;
      }
      return size;
    },
    { selector, box, font },
  );
}

/** A shot's headline, rising in word by word: transparent but for the words.
 * Returns the size it was set at. */
async function headline(page: Page, shape: Shape, text: string, dir: string): Promise<number> {
  const l = LAYOUT[shape];
  const t = l.title;
  const wide = shape === 'wide';
  const html = doc(
    l,
    `<div class="title"><h1 class="display">${words(text)}</h1></div>`,
    `${RISE}
     .title{position:absolute;left:${px(t.x)};top:${px(t.y)};width:${px(t.w)};height:${px(t.h)};
       display:flex;align-items:center;justify-content:${wide ? 'flex-start' : 'center'}}
     h1{margin:0;color:${TEAL};font-weight:700;font-size:${px(t.font)};line-height:1.02;letter-spacing:-.028em;
       text-align:${wide ? 'left' : 'center'};text-wrap:balance;max-width:100%}`,
  );
  return renderFitted(page, l, html, '.title h1', t, t.font, HEADLINE_MOTION, dir);
}

/** Renders text animated in its box, at the largest size that fits. */
async function renderFitted(
  page: Page,
  l: Layout,
  html: string,
  selector: string,
  box: Box,
  font: number,
  seconds: number,
  dir: string,
): Promise<number> {
  await page.setViewportSize({ width: l.width, height: l.height });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const size = await fitText(page, selector, box, font);
  await animate(
    page,
    l,
    html.replace(`font-size:${px(font)}`, `font-size:${px(size)}`),
    seconds,
    dir,
  );
  return size;
}

/** A type-only beat on the canvas, like the opener: big words, centred, rising in. */
async function typeBeat(page: Page, shape: Shape, text: string, dir: string): Promise<number> {
  const l = LAYOUT[shape];
  const bg = canvas(l);
  const dot = Math.round(l.opener * 0.16);
  const box = { x: l.width * 0.06, y: l.header.h, w: l.width * 0.88, h: l.height - l.header.h };
  const html = doc(
    l,
    `${bg.html}<div class="stage"><div class="lead"><i></i><i></i><i></i></div><h1 class="beat display">${words(text)}</h1></div>`,
    `${bg.css}${RISE}
     @keyframes pop{from{transform:scale(.6);opacity:0}to{transform:none;opacity:1}}
     .stage{position:absolute;left:${px(box.x)};width:${px(box.w)};top:${px(box.y)};bottom:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${px(l.opener * 0.5)}}
     .beat{margin:0;text-align:center;color:${TEAL};font-weight:700;font-size:${px(l.opener)};line-height:1.04;letter-spacing:-.028em;text-wrap:balance}
     .lead{display:flex;gap:${px(dot * 0.7)}}
     .lead i{display:block;width:${px(dot)};height:${px(dot)};border-radius:50%;animation:pop .3s cubic-bezier(.2,.8,.2,1) both}
     .lead i:nth-child(1){background:${TEAL}}.lead i:nth-child(2){background:${TEAL_LIGHT};animation-delay:.06s}.lead i:nth-child(3){background:${SUNSET_ON_DARK};animation-delay:.12s}`,
  );
  return renderFitted(
    page,
    l,
    html,
    '.beat',
    { ...box, h: box.h * 0.7 },
    l.opener,
    HEADLINE_MOTION,
    dir,
  );
}

/** A shot's picture source: a recording (with its mark) or a ready-made clip. */
interface Source {
  file: string;
  device: Device;
  /** Its own seconds the shot starts from. */
  from: number;
  mark?: Mark;
  /** How long the screen holds still from `from`, if that matters. */
  still?: number;
}

/** Seconds of frames a sequence directory holds. */
const sequence = (dir: string) => ['-framerate', String(FPS), '-i', `${dir}%04d.png`];

/**
 * One screen shot as its own short video (`out`, `seconds` long): the canvas,
 * the card with the screen cropped and pushed in, the ring on it, and the
 * headline. Everything after `seconds - hold` holds its last frame.
 */
async function screenShot(
  page: Page,
  shape: Shape,
  source: Source,
  title: string,
  seconds: number,
  out: string,
): Promise<{ framing: Framing; font: number }> {
  const l = LAYOUT[shape];
  const { device } = source;
  const framing = framingOf(shape, device, source.mark);
  const { crop, card } = framing;
  const key = `${shape}-${String(card.x)}-${String(card.y)}-${String(card.w)}-${String(card.h)}`;
  const stage = `${OUT}stage-${key}.png`;
  if (!existsSync(stage)) await cardFrame(page, shape, card, stage);
  const phone = `${OUT}phone.png`;
  if (device.phone && !existsSync(phone)) await phoneFrame(page, phone);
  const name = out.replace(/\.mp4$/, '');
  const font = await headline(page, shape, title, `${name}-title/`);
  const inputs = [
    ...[
      '-f',
      'lavfi',
      '-i',
      `color=c=${TEAL}:s=${String(l.width)}x${String(l.height)}:r=${String(FPS)}`,
    ],
    ...['-ss', source.from.toFixed(3), '-i', source.file],
    ...['-loop', '1', '-i', stage],
    ...sequence(`${name}-title/`),
  ];
  const graph: string[] = [
    `[1:v]fps=${String(FPS)},setpts=PTS-STARTPTS,format=rgba,tpad=stop_mode=clone:stop_duration=${seconds.toFixed(3)}[rec]`,
  ];
  let screen = '[rec]';
  if (device.phone) {
    inputs.push('-loop', '1', '-i', phone);
    graph.push(
      `color=c=${PHONE_TINT}:s=${String(device.width)}x${String(device.height)}:r=${String(FPS)},format=rgba[tint]`,
      `[tint][rec]overlay=${String(device.at.x)}:${String(device.at.y)}:shortest=0[d0]`,
      `[d0][4:v]overlay=0:0[dev]`,
    );
    screen = '[dev]';
  }
  if (framing.ring) {
    const dir = `${name}-ring/`;
    await ring(page, device, framing.ring, dir);
    const input = inputs.filter((a) => a === '-i').length;
    inputs.push(...sequence(dir));
    graph.push(
      `[${String(input)}:v]format=rgba,tpad=start_duration=${String(RING_AT)}:color=0x00000000[ring]`,
      `${screen}[ring]overlay=0:0:eof_action=repeat[ringed]`,
    );
    screen = '[ringed]';
  }
  // The push-in: from the crop's own size to the card's, 1.00 to 1.04 over
  // the shot, one resampling a frame, centred.
  const grow = `(1+${String(PUSH)}*min(t/${seconds.toFixed(3)},1))`;
  graph.push(
    `${screen}crop=${String(crop.w)}:${String(crop.h)}:${String(crop.x)}:${String(crop.y)},` +
      `scale=w='trunc(${String(card.w)}*${grow})':h='trunc(${String(card.h)}*${grow})':eval=frame:flags=lanczos,` +
      `crop=${String(card.w)}:${String(card.h)},setsar=1[card]`,
    `[0:v][card]overlay=${String(card.x)}:${String(card.y)}:shortest=0[a]`,
    `[a][2:v]overlay=0:0[b]`,
    `[3:v]format=rgba[title]`,
    `[b][title]overlay=0:0:eof_action=repeat,format=yuv420p[v]`,
  );
  ffmpeg([
    ...inputs,
    '-filter_complex',
    graph.join(';'),
    ...['-map', '[v]', '-t', seconds.toFixed(3), '-an', '-r', String(FPS)],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', out],
  ]);
  return { framing, font };
}

/** A sequence of frames held on its last one, as a video `seconds` long. */
function still(dir: string, seconds: number, out: string, from = 0) {
  ffmpeg([
    ...sequence(dir),
    '-vf',
    `trim=start=${from.toFixed(3)},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${seconds.toFixed(3)},format=yuv420p`,
    ...['-t', seconds.toFixed(3), '-an', '-r', String(FPS)],
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', out],
  ]);
}

/** Marks from a cut's recording (record.ts). */
function marksOf(cut: Cut): Record<string, Record<string, Mark>> {
  const file = `${OUT}${cut}/marks.json`;
  if (!existsSync(file)) throw new Error(`${file} is missing: run pnpm video:record`);
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, Mark>>;
}

/** Where a line's shot gets its picture. */
function sourceOf(cut: Cut, shape: Shape, scene: Scene, line: Line, lines: Line[]): Source {
  if (scene.clip) {
    const file = `${CLIPS}${scene.clip.file}`;
    if (!existsSync(file))
      throw new Error(`${scene.id}: ${file} is missing (README, "A clip in the floating card")`);
    const first = lines.find((l) => l.scene === scene.id)?.start ?? line.start;
    return {
      file,
      device: deviceOf(false, { width: scene.clip.width, height: scene.clip.height }),
      from: line.start - first,
    };
  }
  const shot = line.shot;
  if (shot.kind !== 'screen') throw new Error(`${scene.id}: not a screen shot`);
  // The wide shape's close-up comes from the scene's own narrow recording.
  const close = shape === 'wide' && shot.wideMark && scene.wide;
  const clip = close ? `${scene.id}-wide` : scene.id;
  const name = close ? (shot.wideMark ?? shot.mark) : shot.mark;
  const mark = marksOf(cut)[clip]?.[name];
  if (!mark) throw new Error(`${cut}/${clip}: no mark "${name}" in marks.json: record again`);
  return {
    file: `${OUT}${cut}/${clip}.webm`,
    device: close
      ? deviceOf(false, { width: scene.wide?.width ?? 1280, height: SCREEN.staff.height })
      : deviceOf(scene.viewport === 'phone'),
    from: mark.t + SETTLE,
    mark,
    still: HOLD / 1000 - SETTLE,
  };
}

/** What each shot was drawn with, for the contact sheets and the PR. */
interface Drawn {
  cut: Cut;
  shape: Shape;
  shots: { label: string; at: number; font?: number; crop?: Box; card?: Box }[];
}

async function build(page: Page, cut: Cut, shape: Shape): Promise<Drawn> {
  const dir = `${OUT}${cut}/${shape}/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { lines, endCard, total } = timeline(cut);
  const scenes = new Map(scenesOf(cut).map((s) => [s.id, s]));
  const parts: string[] = [];
  const drawn: Drawn = { cut, shape, shots: [] };
  for (const [i, line] of lines.entries()) {
    const scene = scenes.get(line.scene);
    if (!scene) continue;
    // Every shot runs to the next line's first word; the last one on under the
    // end card's wipe.
    const seconds = line.until - line.start + (i === lines.length - 1 ? END_CARD : 0);
    const part = `${dir}${String(i).padStart(2, '0')}-${line.scene}.mp4`;
    const shot = line.shot;
    if (shot.kind === 'opener') {
      if (i !== 0) throw new Error('the opener is the first shot');
      still(`${OUT}opener-${shape}/`, seconds, part);
      drawn.shots.push({ label: 'Opener', at: 1.3 });
    } else if (shot.kind === 'type') {
      const beat = `${dir}${String(i).padStart(2, '0')}-beat/`;
      const font = await typeBeat(page, shape, shot.headline, beat);
      still(beat, seconds, part);
      drawn.shots.push({ label: shot.headline, at: line.start + 0.8, font });
    } else {
      const source = sourceOf(cut, shape, scene, line, lines);
      if (source.still !== undefined && i < lines.length - 1 && seconds > source.still)
        throw new Error(
          `${cut}/${scene.id}: the shot is ${seconds.toFixed(2)} s, its screen holds still ${source.still.toFixed(2)} s: lengthen HOLD`,
        );
      const { framing, font } = await screenShot(page, shape, source, shot.headline, seconds, part);
      drawn.shots.push({
        label: shot.headline,
        at: line.start + Math.min(1.0, seconds - 0.2),
        font,
        crop: framing.crop,
        card: framing.card,
      });
    }
    parts.push(part);
  }
  drawn.shots.push({ label: 'End card', at: total - 0.4 });

  // The shots cut together (no fades: quick cuts), then the end card wiped in
  // over the last seconds. Encoded once.
  const inputs = parts.flatMap((p) => ['-i', p]);
  inputs.push(...sequence(`${OUT}end-${shape}/`));
  const n = parts.length;
  const graph = [
    `${parts.map((_, i) => `[${String(i)}:v]`).join('')}concat=n=${String(n)}:v=1:a=0,fps=${String(FPS)},format=yuv420p,setsar=1[shots]`,
    `[${String(n)}:v]format=rgba,tpad=start_duration=${endCard.toFixed(3)}:color=0x00000000[e]`,
    `[shots][e]overlay=0:0:eof_action=repeat,format=yuv420p[out]`,
  ];
  // The silent video; the sound is added after (audio.ts), without re-encoding it.
  ffmpeg([
    ...inputs,
    '-filter_complex',
    graph.join(';'),
    ...['-map', '[out]', '-t', total.toFixed(3), '-an', '-r', String(FPS)],
    ...['-c:v', 'libx264', '-profile:v', 'high', '-level:v', '4.1', '-pix_fmt', 'yuv420p'],
    ...['-preset', 'veryslow'],
    ...['-crf', '28', '-movflags', '+faststart', silentOf(cut, shape)],
  ]);
  return drawn;
}

/**
 * A contact sheet for review (never committed): one frame per shot, at the
 * moment its headline and ring are both in, plus the opener and the end card,
 * each labelled with its time. Written to .out/contact-<cut>-<shape>.png.
 */
async function contactSheet(page: Page, drawn: Drawn) {
  const l = LAYOUT[drawn.shape];
  const dir = `${OUT}contact-${drawn.cut}-${drawn.shape}/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const thumbs = drawn.shots.map((s, i) => {
    const file = `${dir}${String(i).padStart(2, '0')}.png`;
    ffmpeg([
      '-ss',
      s.at.toFixed(3),
      '-i',
      silentOf(drawn.cut, drawn.shape),
      '-frames:v',
      '1',
      file,
    ]);
    return { ...s, file };
  });
  const cols = drawn.shape === 'wide' ? 3 : 4;
  const w = drawn.shape === 'wide' ? 640 : 420;
  const h = Math.round((w * l.height) / l.width);
  const rows = Math.ceil(thumbs.length / cols);
  const sheet = { width: cols * (w + 24) + 24, height: rows * (h + 64) + 88 };
  await page.setViewportSize(sheet);
  await page.setContent(`<!doctype html><style>
    body{margin:0;background:#fff;font:15px/1.3 ui-sans-serif,system-ui,sans-serif;color:#0B3B3C}
    h1{font-size:20px;margin:24px 24px 12px}
    .g{display:grid;grid-template-columns:repeat(${String(cols)},${px(w)});gap:24px;padding:0 24px}
    img{width:${px(w)};height:${px(h)};display:block;border:1px solid #ccd}
    p{margin:6px 0 0}
  </style><h1>${esc(`${fileOf(drawn.cut, 'mp4', drawn.shape)}: one frame per shot`)}</h1><div class="g">${thumbs
    .map(
      (t) =>
        `<figure style="margin:0"><img src="data:image/png;base64,${readFileSync(t.file).toString('base64')}"><p>${t.at.toFixed(2)} s · ${esc(t.label.replace(/\*\*/g, ''))}${t.font ? ` · ${String(t.font)} px` : ''}</p></figure>`,
    )
    .join('')}</div>`);
  await page.screenshot({ path: `${OUT}contact-${drawn.cut}-${drawn.shape}.png`, fullPage: true });
}

/** Where a shape's silent video is kept between the picture and the sound. */
const silentOf = (cut: Cut, shape: Shape) => `${OUT}${cut}/${shape}/video.mp4`;
/** The previous video version's committed file. */
const previousOf = (cut: Cut, shape: Shape) =>
  `${MEDIA}${fileOf(cut, 'mp4', shape).replace(/-v\d+\.mp4$/, `-v${String(MP4_VERSION - 1)}.mp4`)}`;

/** The rendered cap height of a headline, in CSS pixels on a phone 390 px wide
 * showing the tall cut (the frame scaled to its width). */
async function capHeight(page: Page, font: number): Promise<number> {
  await page.setContent(doc(LAYOUT.tall, '<canvas></canvas>', ''));
  await page.evaluate(() => document.fonts.ready);
  const cap = await page.evaluate((size) => {
    const c = document.createElement('canvas').getContext('2d');
    if (!c) return 0;
    c.font = `700 ${String(size)}px 'Bricolage Grotesque'`;
    return c.measureText('H').actualBoundingBoxAscent;
  }, font);
  return (cap * 390) / LAYOUT.tall.width;
}

/** Each frame's time in a video, in display order, and whether it is a keyframe. */
function framesOf(file: string): { t: number; key: boolean }[] {
  const r = spawnSync(
    'ffprobe',
    [
      ...['-v', 'error', '-select_streams', 'v:0'],
      ...['-show_entries', 'frame=pts_time,key_frame', '-of', 'csv=p=0', file],
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`ffprobe failed on ${file}`);
  return r.stdout
    .trim()
    .split('\n')
    .map((row) => {
      const [key, t] = row.split(',');
      return { t: Number(t), key: key === '1' };
    });
}

/** A video track's codec setup (its avcC box), to check two files can be joined. */
function extradataOf(file: string): string {
  const out = `${OUT}extradata.bin`;
  ffmpeg(['-i', file, '-map', '0:v:0', '-c', 'copy', '-frames:v', '1', '-f', 'mp4', out]);
  const mp4 = readFileSync(out);
  const at = mp4.indexOf('avcC');
  if (at < 4) throw new Error(`${file}: no avcC`);
  return mp4.subarray(at - 4, at - 4 + mp4.readUInt32BE(at - 4)).toString('hex');
}

/** Each decoded frame's MD5, in display order. */
function frameHashes(file: string): string[] {
  const r = spawnSync(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-i', file, '-map', '0:v:0', '-f', 'framemd5', '-'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`ffmpeg framemd5 failed on ${file}`);
  return r.stdout
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(',').pop()?.trim() ?? '');
}

/**
 * --shot <mark>: one screen shot drawn again (its screen recorded again, the
 * same timing) and put into the previous version's files in its place, for a
 * change to the words on one screen. Only the frames from the keyframe before
 * the shot to the keyframe after it are encoded again (with the same settings
 * as `build`); every other frame is copied as it is, and so is the sound. A
 * check decodes both files and stops unless every frame outside that span is
 * identical. The posters and the caption tracks are not touched.
 */
async function reshoot(page: Page, name: string, built: Record<string, unknown>) {
  let found = false;
  for (const cut of ['full', 'core'] as const) {
    const { lines } = timeline(cut);
    const i = lines.findIndex((l) => l.shot.kind === 'screen' && l.shot.mark === name);
    const line = lines[i];
    const scene = scenesOf(cut).find((s) => s.id === line?.scene);
    if (!line || !scene || line.shot.kind !== 'screen') continue;
    found = true;
    if (i === lines.length - 1) throw new Error(`${cut}: the last shot runs under the end card`);
    for (const shape of ['wide', 'tall'] as const) {
      const dir = `${OUT}${cut}/${shape}/`;
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const previous = previousOf(cut, shape);
      const seconds = line.until - line.start;
      const part = `${dir}shot-${name}.mp4`;
      const source = sourceOf(cut, shape, scene, line, lines);
      if (source.still !== undefined && seconds > source.still)
        throw new Error(`${cut}/${scene.id}: the shot is longer than its screen holds still`);
      await screenShot(page, shape, source, line.shot.headline, seconds, part);

      // The span to encode again: from the last keyframe at or before the
      // shot's first frame to the first keyframe at or after its end.
      const frames = framesOf(previous);
      const first = Math.round(line.start * FPS);
      const after = Math.round(line.until * FPS);
      const keys = frames.flatMap((f, n) => (f.key ? [n] : []));
      const from = Math.max(...keys.filter((n) => n <= first));
      const to = Math.min(...keys.filter((n) => n >= after), frames.length);
      const span = `${dir}span.mp4`;
      ffmpeg([
        ...['-i', previous, '-i', part, '-i', previous],
        '-filter_complex',
        [
          `[0:v]trim=start_frame=${String(from)}:end_frame=${String(first)},setpts=PTS-STARTPTS[a]`,
          `[1:v]trim=end_frame=${String(after - first)},setpts=PTS-STARTPTS[b]`,
          `[2:v]trim=start_frame=${String(after)}:end_frame=${String(to)},setpts=PTS-STARTPTS[c]`,
          `[a][b][c]concat=n=3:v=1:a=0,fps=${String(FPS)},format=yuv420p,setsar=1[out]`,
        ].join(';'),
        ...['-map', '[out]', '-an', '-r', String(FPS)],
        ...['-c:v', 'libx264', '-profile:v', 'high', '-level:v', '4.1', '-pix_fmt', 'yuv420p'],
        ...['-preset', 'veryslow', '-crf', '28', span],
      ]);
      if (extradataOf(span) !== extradataOf(previous))
        throw new Error(`${cut}/${shape}: the new span's encoder setup differs from ${previous}`);
      // Joined without encoding: before the span, the span, after it.
      const before = `${dir}before.mp4`;
      const rest = `${dir}after.mp4`;
      const at = (n: number) => (frames[n]?.t ?? 0).toFixed(6);
      // The first `from` packets: in a closed GOP (x264's), every frame shown
      // before a keyframe is decoded before it.
      ffmpeg(['-i', previous, '-map', '0:v:0', '-c', 'copy', '-frames:v', String(from), before]);
      const list = [`file '${before}'`, `file '${span}'`];
      if (to < frames.length) {
        ffmpeg(['-ss', at(to), '-i', previous, '-map', '0:v:0', '-c', 'copy', rest]);
        list.push(`file '${rest}'`);
      }
      writeFileSync(`${dir}join.txt`, `${list.join('\n')}\n`);
      const silent = silentOf(cut, shape);
      ffmpeg([
        ...['-f', 'concat', '-safe', '0', '-i', `${dir}join.txt`],
        ...['-map', '0:v:0', '-c', 'copy', '-movflags', '+faststart', silent],
      ]);
      const file = `${MEDIA}${fileOf(cut, 'mp4', shape)}`;
      mux(silent, previous, file);

      // Every frame outside the span as it was; the span's own frames new.
      const was = frameHashes(previous);
      const now = frameHashes(file);
      if (now.length !== was.length)
        throw new Error(`${file}: ${String(now.length)} frames, ${String(was.length)} before`);
      const changed = now.flatMap((h, n) => (h === was[n] ? [] : [n]));
      if (changed.some((n) => n < from || n >= to))
        throw new Error(`${file}: a frame outside ${String(from)}..${String(to)} changed`);
      // Before and after, for review (never committed): the shot with its
      // headline and ring in.
      const look = (line.start + Math.min(1.0, seconds - 0.2)).toFixed(3);
      for (const [label, video] of [
        ['before', previous],
        ['after', file],
      ] as const)
        ffmpeg([
          '-ss',
          look,
          '-i',
          video,
          '-frames:v',
          '1',
          `${OUT}shot-${name}-${cut}-${shape}-${label}.png`,
        ]);
      built[file] = {
        seconds: durationOf(file),
        ...loudnessOf(file),
        soundFrom: previous,
        reencoded: { fromFrame: from, toFrame: to, frames: to - from, of: frames.length },
        framesChanged: changed.length,
      };
    }
  }
  if (!found) throw new Error(`--shot ${name}: no screen shot has that mark`);
}

async function main() {
  const only = process.argv.indexOf('--shot');
  if (only !== -1) {
    const name = process.argv[only + 1];
    if (!name) throw new Error('--shot needs a mark, as in scenes.ts');
    const browser = await chromium.launch();
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const built: Record<string, unknown> = {};
    await reshoot(page, name, built);
    await browser.close();
    writeFileSync(`${OUT}built.json`, JSON.stringify(built, null, 2));
    return;
  }
  // --audio-only: keep the pictures (.out/<cut>/<shape>/video.mp4) and only
  // make and add the sound. --audio-from-mp4: the same, taking the pictures
  // from the committed files of the previous video version in public/media.
  // --sound-from-mp4: new pictures, with the previous version's sound copied
  // as it is (its AAC track, not re-encoded): for a new look over the same voice.
  const fromMp4 = process.argv.includes('--audio-from-mp4');
  const soundFromMp4 = process.argv.includes('--sound-from-mp4');
  const audioOnly = fromMp4 || process.argv.includes('--audio-only');
  // --wide-only: new wide pictures only, each muxed with the sound of its own
  // committed file, copied as it is; the tall files and the posters are left
  // untouched. For a change to the wide shots alone, at the same timing.
  const wideOnly = process.argv.includes('--wide-only');
  const shapes: Shape[] = wideOnly ? ['wide'] : ['wide', 'tall'];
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
    const fonts: Record<string, unknown> = {};
    for (const cut of ['full', 'core'] as const)
      for (const shape of shapes) {
        const drawn = await build(page, cut, shape);
        await contactSheet(page, drawn);
        fonts[`${cut}-${shape}`] = drawn.shots;
      }
    const tallFonts = ((fonts['full-tall'] ?? []) as Drawn['shots']).flatMap((s) =>
      s.font ? [s.font] : [],
    );
    if (tallFonts.length)
      built.headlineCapHeightAt390 = {
        smallest: await capHeight(page, Math.min(...tallFonts)),
        largest: await capHeight(page, Math.max(...tallFonts)),
      };
    built.shots = fonts;
    await browser.close();
    // A poster per shape: the pass, from the full cut's check-in scene, with
    // its headline and ring in.
    const pass = timeline('full').lines.find(
      (l) => l.shot.kind === 'screen' && l.shot.mark === 'pass',
    );
    const passAt = (pass?.start ?? 14) + 1.2;
    for (const shape of wideOnly ? [] : (['wide', 'tall'] as const))
      ffmpeg([
        ...['-ss', passAt.toFixed(3), '-i', silentOf('full', shape)],
        ...['-frames:v', '1', '-q:v', '4', `${MEDIA}${fileOf('full', 'poster', shape)}`],
      ]);
  }
  for (const cut of ['full', 'core'] as const) {
    const total = durationOf(picturesOf(cut, 'wide'));
    if (wideOnly) {
      const file = `${MEDIA}${fileOf(cut, 'mp4', 'wide')}`;
      const seconds = durationOf(file);
      if (Math.abs(seconds - total) > 0.05)
        throw new Error(`${file} is ${String(seconds)} s, the new pictures ${String(total)} s`);
      const kept = `${OUT}${cut}/wide/kept-sound.mp4`;
      renameSync(file, kept);
      mux(silentOf(cut, 'wide'), kept, file);
      built[file] = { seconds: total, ...loudnessOf(file), soundFrom: 'its own previous file' };
      continue;
    }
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

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
