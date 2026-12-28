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
  isRecorded,
  SCENES,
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
import { ANCHOR, headlineAnchor, shotSeconds, zoomCorners, type Box } from './frame.ts';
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
/** Where the opener's first beat is settled, before it slides away (1.95 s). */
const OPENER_BEAT = 1.9;
const CUT_FADE = 0.18;
/** The end card: the last seconds of every cut, after the last spoken line. */
const END_CARD = TIMING.endCard;
const WIPE = 0.4;
/** The headline's words rise this far apart (the site's hero, decision 0114). */
const STAGGER = 0.06;
/** Seconds of a headline's own motion, drawn frame by frame, then held. */
const HEADLINE_MOTION = 0.9;
/** When the ring appears in its shot: with the headline's first words. */
const RING_AT = 0.12;
const RING_MOTION = 0.8;
/** The push-in is drawn at this many times the card's size, then scaled down. */
const SUPERSAMPLE = 2;
/** Seconds after a mark before its shot's first frame: the screen is painted. */
const SETTLE = 0.3;

interface Layout {
  width: number;
  height: number;
  /** The header bar's height, and its logo and label sizes. */
  header: { h: number; logo: number; label: number };
  /** Where every headline but the opener's sits (frame.ts, ANCHOR), and its largest size. */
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
    title: ANCHOR.wide,
    card: { x: 916, y: 146, w: 900, h: 868, minAspect: 0.78, maxAspect: 2 },
    opener: 116,
    headline: 92,
    dots: ['tr', 'bl'],
  },
  tall: {
    width: 1080,
    height: 1350,
    header: { h: 76, logo: 32, label: 18 },
    title: ANCHOR.tall,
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

/** Every headline's text but the opener's: screen shots, type-only beats, clips. */
const HEADLINES = [
  ...new Set(
    SCENES.flatMap((scene) => scene.shots).flatMap((shot) =>
      shot.kind === 'opener' ? [] : [shot.headline],
    ),
  ),
];

/** A headline at the anchor (frame.ts), left-aligned, growing down. */
const titleCss = (l: Layout, font: number) =>
  `.title{position:absolute;left:${px(l.title.x)};top:${px(l.title.y)};width:${px(l.title.w)};margin:0;
     color:${TEAL};font-weight:700;font-size:${px(font)};line-height:1.02;letter-spacing:-.028em;
     text-align:left;text-wrap:balance}`;

/**
 * The one size every headline of a shape is set at (decision 0120): the
 * largest, up to the anchor's, at which each of them fits the anchor's box. One
 * size, so the first line's height, and with it where the words start, is the
 * same in every shot.
 */
async function headlineSize(page: Page, shape: Shape): Promise<number> {
  const l = LAYOUT[shape];
  await page.setViewportSize({ width: l.width, height: l.height });
  let size = l.title.font;
  for (const text of HEADLINES) {
    await page.setContent(
      doc(
        l,
        `<h1 class="title display">${words(text)}</h1>`,
        `${titleCss(l, size)}.w{display:inline-block}em{font-style:normal}`,
      ),
    );
    await page.evaluate(() => document.fonts.ready);
    size = await page.evaluate(
      ({ size, box }) => {
        const el = document.querySelector<HTMLElement>('.title');
        if (!el) return size;
        for (; size > 40; size -= 2) {
          el.style.fontSize = `${String(size)}px`;
          if (el.scrollHeight <= box.h && el.scrollWidth <= box.w) break;
        }
        return size;
      },
      { size, box: l.title },
    );
  }
  return size;
}

/** Where a drawn headline's first line starts (its box, untransformed), and
 * its words: for the anchor check (README, "Checks"). */
interface Anchored {
  font: number;
  x: number;
  y: number;
  first: string;
}
async function firstLine(page: Page, font: number): Promise<Anchored> {
  const at = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.title');
    if (!el) return { x: -1, y: -1, first: '' };
    const box = el.getBoundingClientRect();
    const words = [...el.querySelectorAll<HTMLElement>('.w')];
    const tops = words.map((w) => Math.round(w.getBoundingClientRect().top));
    const top = Math.min(...tops);
    const first = words
      .filter((_, i) => tops[i] === top)
      .map((w) => w.textContent)
      .join(' ');
    return { x: box.left, y: box.top, first };
  });
  return { font, ...at };
}

/** A shot's headline at the anchor, rising in word by word: transparent but
 * for the words. */
async function headline(
  page: Page,
  shape: Shape,
  text: string,
  font: number,
  dir: string,
): Promise<Anchored> {
  const l = LAYOUT[shape];
  const html = doc(
    l,
    `<h1 class="title display">${words(text)}</h1>`,
    `${RISE}${titleCss(l, font)}`,
  );
  await animate(page, l, html, HEADLINE_MOTION, dir);
  return firstLine(page, font);
}

/**
 * A type-only beat (the hook, the wrap and the punchlines), in the opener's
 * look and motion: the canvas, its three lead dots popping in, and the words in
 * lines that slide up one after another, but at the headline anchor and size,
 * so it sits exactly where the shots' headlines do (decision 0120).
 */
async function typeBeat(
  page: Page,
  shape: Shape,
  text: string,
  font: number,
  dir: string,
): Promise<Anchored> {
  const l = LAYOUT[shape];
  const bg = canvas(l);
  const plain = `${titleCss(l, font)}.w{display:inline-block}em{font-style:normal;color:${SUNSET}}`;
  // The lines a headline of these words breaks into at the anchor.
  await page.setViewportSize({ width: l.width, height: l.height });
  await page.setContent(doc(l, `<h1 class="title display">${words(text)}</h1>`, plain));
  await page.evaluate(() => document.fonts.ready);
  const lines = await page.evaluate(() => {
    const rows = new Map<number, string[]>();
    for (const w of document.querySelectorAll<HTMLElement>('.title .w')) {
      w.removeAttribute('style');
      rows.set(w.offsetTop, [...(rows.get(w.offsetTop) ?? []), w.outerHTML]);
    }
    return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row.join(' '));
  });
  const dot = Math.round(l.opener * 0.16);
  const html = doc(
    l,
    `${bg.html}<div class="lead" style="left:${px(l.title.x)};top:${px(l.title.y - dot - Math.round(dot * 1.2))}"><i></i><i></i><i></i></div>
     <h1 class="title display">${slide(lines.map((html, i) => ({ html, at: 0.1 + 0.3 * i })))}</h1>`,
    `${bg.css}${KEYFRAMES}${plain}
     .mask{display:block;overflow:hidden;padding:.04em .06em .12em;margin:-.04em -.06em -.12em}
     .line{display:block;white-space:nowrap}
     .lead{position:absolute;display:flex;gap:${px(dot * 0.7)}}
     .lead i{display:block;width:${px(dot)};height:${px(dot)};border-radius:50%;animation:pop .3s cubic-bezier(.2,.8,.2,1) both}
     .lead i:nth-child(1){background:${TEAL}}.lead i:nth-child(2){background:${TEAL_LIGHT};animation-delay:.06s}.lead i:nth-child(3){background:${SUNSET_ON_DARK};animation-delay:.12s}`,
  );
  // Held once its last line has slid up.
  await animate(page, l, html, Math.max(HEADLINE_MOTION, 0.6 + 0.3 * lines.length), dir);
  return firstLine(page, font);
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
  font: number,
  seconds: number,
  out: string,
): Promise<{ framing: Framing; anchored: Anchored }> {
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
  const anchored = await headline(page, shape, title, font, `${name}-title/`);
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
  // The push-in (frame.ts, zoomCorners): the crop scaled once to twice the
  // card's size, then a window of it, 1/scale wide and centred, with sub-pixel
  // corners that `perspective` interpolates (cubic), eased from 1.00 to 1.04
  // over the shot, then halved to the card. Nothing in it is rounded to a whole
  // pixel, so the screen and its ring glide instead of stepping (decision 0120).
  const big = { w: card.w * SUPERSAMPLE, h: card.h * SUPERSAMPLE };
  const corners = Object.entries(zoomCorners(seconds, FPS, big.w, big.h))
    .map(([k, v]) => `${k}='${v}'`)
    .join(':');
  graph.push(
    `${screen}crop=${String(crop.w)}:${String(crop.h)}:${String(crop.x)}:${String(crop.y)},` +
      `scale=${String(big.w)}:${String(big.h)}:flags=lanczos,` +
      `perspective=${corners}:interpolation=cubic:sense=source:eval=frame,` +
      `scale=${String(card.w)}:${String(card.h)}:flags=lanczos,setsar=1[card]`,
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
  return { framing, anchored };
}

/** A sequence of frames held on its last one, as a video `seconds` long. */
function still(dir: string, seconds: number, out: string, from = 0, upTo?: number) {
  ffmpeg([
    ...sequence(dir),
    '-vf',
    `trim=start=${from.toFixed(3)}${upTo === undefined ? '' : `:end=${upTo.toFixed(3)}`},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${seconds.toFixed(3)},format=yuv420p`,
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
  if (shot.kind !== 'screen' || !isRecorded(scene))
    throw new Error(`${scene.id}: not a screen shot`);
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
  shots: {
    label: string;
    at: number;
    /** When the shot starts and how long it is. */
    start?: number;
    seconds?: number;
    kind?: string;
    font?: number;
    crop?: Box;
    card?: Box;
    /** Its headline's first line: where its box starts, and its words. */
    anchor?: { x: number; y: number; first: string };
  }[];
}

async function build(page: Page, cut: Cut, shape: Shape, font: number): Promise<Drawn> {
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
    const seconds = shotSeconds(lines, i, END_CARD);
    const part = `${dir}${String(i).padStart(2, '0')}-${line.scene}.mp4`;
    const shot = line.shot;
    const timing = { start: i === 0 ? 0 : line.cut, seconds, kind: shot.kind };
    if (headlineAnchor(shape, shot) === null && line.scene !== 'setup')
      throw new Error('the opener opens the setup scene');
    if (shot.kind === 'opener') {
      // Its first beat, settled, held: never its second, whose words are the
      // next shot's.
      still(`${OUT}opener-${shape}/`, seconds, part, 0, OPENER_BEAT);
      drawn.shots.push({ label: 'Opener', at: line.cut + 1.2, ...timing });
    } else if (shot.kind === 'type') {
      const beat = `${dir}${String(i).padStart(2, '0')}-beat/`;
      const { font: size, ...anchor } = await typeBeat(page, shape, shot.headline, font, beat);
      still(beat, seconds, part);
      drawn.shots.push({
        label: shot.headline,
        at: line.cut + Math.min(1.4, seconds - 0.2),
        font: size,
        anchor,
        ...timing,
      });
    } else {
      const source = sourceOf(cut, shape, scene, line, lines);
      if (source.still !== undefined && i < lines.length - 1 && seconds > source.still)
        throw new Error(
          `${cut}/${scene.id}: the shot is ${seconds.toFixed(2)} s, its screen holds still ${source.still.toFixed(2)} s: lengthen HOLD`,
        );
      const { framing, anchored } = await screenShot(
        page,
        shape,
        source,
        shot.headline,
        font,
        seconds,
        part,
      );
      const { font: size, ...anchor } = anchored;
      drawn.shots.push({
        label: shot.headline,
        at: line.cut + Math.min(1.3, seconds - 0.2),
        font: size,
        crop: framing.crop,
        card: framing.card,
        anchor,
        ...timing,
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

async function main() {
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
    const sizes = {
      wide: await headlineSize(page, 'wide'),
      tall: await headlineSize(page, 'tall'),
    };
    built.headlineSize = sizes;
    for (const cut of ['full', 'core'] as const)
      for (const shape of shapes) {
        const drawn = await build(page, cut, shape, sizes[shape]);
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
