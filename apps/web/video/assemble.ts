// Builds "See how it works" (decision 0050) from the clips record.ts made, in
// two shapes for each cut: wide 1920x1080 for desktops, tall 1080x1350 (4:5)
// for phones. Each scene sits in a device frame on a soft brand background:
// phone scenes in a plain phone (no maker's shapes or marks), staff scenes in a
// browser window showing app.entrisa.com. Scenes crossfade; each English line
// from scenes.ts is burned in as a lower-third card at its caption time, so the
// video reads with the sound off and on any screen. The frames and cards are
// drawn here in Chromium with the site's own font and colors; ffmpeg stacks
// them. H.264 High, yuv420p, CRF 28, +faststart, no audio track.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { cues, fileOf, scenesOf, type Cut, type Shape, type Viewport } from './scenes.ts';

const OUT = fileURLToPath(new URL('./.out/', import.meta.url));
const MEDIA = fileURLToPath(new URL('../public/media/', import.meta.url));
const FONT = fileURLToPath(
  new URL('../public/brand/fonts/bricolage-grotesque-display-v1.woff2', import.meta.url),
);

const INK = '#0B1F2A';
const FADE = 0.5; // seconds of crossfade between scenes
const CARD_FADE = 0.25; // seconds for a caption card to fade in or out

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Layout {
  width: number;
  height: number;
  /** Where the recording shows, per viewport. */
  screen: Record<Viewport, Box>;
  /** The caption card: its font size, widest line, and its edge per viewport. */
  card: {
    font: number;
    maxWidth: number;
    anchor: Record<Viewport, { top?: number; bottom?: number }>;
  };
}

// Phone recordings are 390x844, staff 1280x800. Safe margins of at least 5%.
const LAYOUT: Record<Shape, Layout> = {
  wide: {
    width: 1920,
    height: 1080,
    screen: {
      phone: { x: Math.round((1920 - 323) / 2), y: 60, w: 323, h: 700 },
      staff: { x: 384, y: 92, w: 1152, h: 720 },
    },
    // Above where a player's own controls appear (paused, on tap, at the start).
    card: { font: 48, maxWidth: 1560, anchor: { phone: { bottom: 130 }, staff: { bottom: 130 } } },
  },
  tall: {
    width: 1080,
    height: 1350,
    screen: {
      phone: { x: Math.round((1080 - 397) / 2), y: 262, w: 397, h: 860 },
      staff: { x: 48, y: 330, w: 984, h: 615 },
    },
    card: {
      font: 56,
      maxWidth: 960,
      // At the top: on a phone the player's own controls cover the bottom
      // quarter whenever it is paused or tapped. Every card at the same place,
      // so the words never jump between scenes.
      anchor: { phone: { top: 40 }, staff: { top: 40 } },
    },
  },
};

const BEZEL: Record<Shape, number> = { wide: 16, tall: 18 };
const CHROME: Record<Shape, number> = { wide: 56, tall: 52 };

const fontFace = () =>
  `@font-face{font-family:'Bricolage Grotesque';font-weight:200 800;src:url(data:font/woff2;base64,${readFileSync(FONT).toString('base64')}) format('woff2')}`;

const page0 = (l: Layout, body: string, css: string) => `<!doctype html><html><head><style>
${fontFace()}
html,body{margin:0;width:${String(l.width)}px;height:${String(l.height)}px;background:transparent;overflow:hidden}
*{box-sizing:border-box}
${css}
</style></head><body>${body}</body></html>`;

async function shot(page: Page, html: string, file: string) {
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file, omitBackground: true });
}

/** The soft brand background, the two frames and every caption card of one shape. */
async function stage(page: Page, shape: Shape, dir: string) {
  const l = LAYOUT[shape];
  await page.setViewportSize({ width: l.width, height: l.height });

  await shot(
    page,
    page0(
      l,
      '<div class="bg"></div>',
      `.bg{position:absolute;inset:0;background:
      radial-gradient(ellipse at 20% 10%,#F2FAF8 0%,rgba(242,250,248,0) 55%),
      linear-gradient(160deg,#E4F4F0 0%,#CDEAE3 100%)}`,
    ),
    `${dir}bg.png`,
  );

  // A plain phone: an even bezel, rounded corners, no notch, no marks.
  const p = l.screen.phone;
  const b = BEZEL[shape];
  const r = Math.round(p.w * 0.11);
  await shot(
    page,
    page0(
      l,
      '<div class="phone"></div>',
      // The border is the bezel; inside it the box is clear, with the screen's
      // rounded corners, and the recording shows through.
      `.phone{position:absolute;left:${String(p.x - b)}px;top:${String(p.y - b)}px;width:${String(p.w + 2 * b)}px;height:${String(p.h + 2 * b)}px;
        border:${String(b)}px solid ${INK};border-radius:${String(r + b)}px;background:transparent;
        box-shadow:0 40px 80px -30px rgba(11,31,42,.45)}`,
    ),
    `${dir}frame-phone.png`,
  );

  // A plain browser window: three dots and the address.
  const s = l.screen.staff;
  const c = CHROME[shape];
  await shot(
    page,
    page0(
      l,
      `<div class="win"><div class="bar"><span class="dots"><i></i><i></i><i></i></span><span class="addr">app.entrisa.com</span></div><div class="view"></div></div>`,
      `.win{position:absolute;left:${String(s.x)}px;top:${String(s.y - c)}px;width:${String(s.w)}px;height:${String(s.h + c)}px;border-radius:14px;overflow:hidden;
        box-shadow:0 40px 80px -30px rgba(11,31,42,.45),0 0 0 1px rgba(11,31,42,.12)}
      .bar{height:${String(c)}px;background:#FBFAF7;border-bottom:1px solid #E3DED3;display:flex;align-items:center;gap:${String(Math.round(c * 0.5))}px;padding:0 ${String(Math.round(c * 0.45))}px}
      .dots{display:flex;gap:${String(Math.round(c * 0.16))}px}
      .dots i{display:block;width:${String(Math.round(c * 0.22))}px;height:${String(Math.round(c * 0.22))}px;border-radius:50%;background:#C9D3D6}
      .addr{flex:1;max-width:60%;margin:0 auto;height:${String(Math.round(c * 0.6))}px;border-radius:999px;background:#EEF1F0;color:#44565F;
        font:500 ${String(Math.round(c * 0.36))}px/1 ui-sans-serif,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;letter-spacing:.01em}
      .view{height:${String(s.h)}px;background:transparent}`,
    ),
    `${dir}frame-staff.png`,
  );
}

async function card(page: Page, shape: Shape, viewport: Viewport, text: string, file: string) {
  const l = LAYOUT[shape];
  const a = l.card.anchor[viewport];
  const edge = a.bottom !== undefined ? `bottom:${String(a.bottom)}px` : `top:${String(a.top)}px`;
  const html = page0(
    l,
    `<div class="row"><p class="card">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p></div>`,
    `.row{position:absolute;left:0;right:0;${edge};display:flex;justify-content:center;padding:0 ${String(Math.round(l.width * 0.05))}px}
     .card{margin:0;max-width:${String(l.card.maxWidth)}px;background:${INK};color:#fff;border-radius:${String(Math.round(l.card.font * 0.42))}px;
       padding:${String(Math.round(l.card.font * 0.42))}px ${String(Math.round(l.card.font * 0.7))}px;text-align:center;
       font:600 ${String(l.card.font)}px/1.22 'Bricolage Grotesque',ui-sans-serif,system-ui,sans-serif;letter-spacing:-.005em;
       box-shadow:0 18px 40px -18px rgba(11,31,42,.55);border-left:${String(Math.round(l.card.font * 0.16))}px solid #5FCFBC;text-wrap:balance}`,
  );
  await page.setViewportSize({ width: l.width, height: l.height });
  await shot(page, html, file);
}

function ffmpeg(args: string[]) {
  const r = spawnSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.slice(-1).join(' ')}`);
}

async function build(page: Page, cut: Cut, shape: Shape) {
  const l = LAYOUT[shape];
  const dir = `${OUT}${cut}/${shape}/`;
  mkdirSync(dir, { recursive: true });
  const stageDir = `${OUT}stage-${shape}/`;
  const timings = JSON.parse(readFileSync(`${OUT}${cut}/timings.json`, 'utf8')) as Record<
    string,
    number
  >;
  const scenes = scenesOf(cut);

  // 1. Each scene: background, the recording, its frame. Every scene but the
  //    last runs FADE longer, held on its last frame, for the crossfade.
  const parts: string[] = [];
  scenes.forEach((scene, i) => {
    const box = l.screen[scene.viewport];
    const length = scene.seconds + (i < scenes.length - 1 ? FADE : 0);
    const part = `${dir}${scene.id}.mp4`;
    ffmpeg([
      ...['-loop', '1', '-i', `${stageDir}bg.png`],
      ...['-ss', String(timings[scene.id] ?? 0), '-i', `${OUT}${cut}/${scene.id}.webm`],
      ...['-loop', '1', '-i', `${stageDir}frame-${scene.viewport}.png`],
      '-filter_complex',
      `[1:v]scale=${String(box.w)}:${String(box.h)}:flags=lanczos,fps=30,tpad=stop_mode=clone:stop_duration=${String(length)},setsar=1[rec];` +
        `[0:v][rec]overlay=${String(box.x)}:${String(box.y)}[a];[a][2:v]overlay=0:0,fps=30,format=yuv420p[v]`,
      ...['-map', '[v]', '-t', String(length), '-an'],
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', part],
    ]);
    parts.push(part);
  });

  // 2. The cards, one per English line, drawn for the viewport of its scene.
  const lines = cues(cut, 'en');
  const sceneAt = (t: number) => {
    let at = 0;
    for (const scene of scenes) {
      if (t < at + scene.seconds - 1e-6) return scene;
      at += scene.seconds;
    }
    return scenes[scenes.length - 1];
  };
  const cards: string[] = [];
  for (const [i, cue] of lines.entries()) {
    const file = `${dir}card-${String(i)}.png`;
    await card(page, shape, sceneAt(cue.start)?.viewport ?? 'phone', cue.text, file);
    cards.push(file);
  }

  // 3. Crossfade the scenes at their boundaries (timing unchanged), lay each
  //    card over its cue with a short fade, encode once.
  const total = scenes.reduce((n, s) => n + s.seconds, 0);
  const inputs = [...parts.flatMap((p) => ['-i', p])];
  for (const c of cards) inputs.push('-loop', '1', '-t', String(total), '-i', c);
  const graph: string[] = [];
  let last = '[0:v]';
  let offset = 0;
  scenes.slice(0, -1).forEach((scene, i) => {
    offset += scene.seconds;
    graph.push(
      `${last}[${String(i + 1)}:v]xfade=transition=fade:duration=${String(FADE)}:offset=${offset.toFixed(3)}[x${String(i + 1)}]`,
    );
    last = `[x${String(i + 1)}]`;
  });
  lines.forEach((cue, i) => {
    const input = parts.length + i;
    const start = cue.start + 0.05;
    const end = cue.end - 0.05;
    graph.push(
      `[${String(input)}:v]format=rgba,fade=t=in:st=${start.toFixed(3)}:d=${String(CARD_FADE)}:alpha=1,fade=t=out:st=${(end - CARD_FADE).toFixed(3)}:d=${String(CARD_FADE)}:alpha=1[c${String(i)}]`,
      `${last}[c${String(i)}]overlay=0:0:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'[o${String(i)}]`,
    );
    last = `[o${String(i)}]`;
  });
  graph.push(`${last}format=yuv420p[out]`);
  const file = `${MEDIA}${fileOf(cut, 'mp4', shape)}`;
  ffmpeg([
    ...inputs,
    '-filter_complex',
    graph.join(';'),
    ...['-map', '[out]', '-t', String(total), '-an', '-r', '30'],
    ...['-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-preset', 'veryslow'],
    ...['-crf', '28', '-movflags', '+faststart', file],
  ]);
  return { file, total };
}

async function main() {
  mkdirSync(MEDIA, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const shape of ['wide', 'tall'] as const) {
    const dir = `${OUT}stage-${shape}/`;
    mkdirSync(dir, { recursive: true });
    await stage(page, shape, dir);
  }
  const built: Record<string, number> = {};
  for (const cut of ['full', 'core'] as const)
    for (const shape of ['wide', 'tall'] as const) {
      const { file, total } = await build(page, cut, shape);
      built[file] = total;
    }
  await browser.close();
  // A poster per shape: the pass, from the full cut's check-in scene.
  const passAt = (scenesOf('full')[0]?.seconds ?? 15) + 13;
  for (const shape of ['wide', 'tall'] as const)
    ffmpeg([
      ...['-ss', String(passAt), '-i', `${MEDIA}${fileOf('full', 'mp4', shape)}`],
      ...['-frames:v', '1', '-q:v', '4', `${MEDIA}${fileOf('full', 'poster', shape)}`],
    ]);
  writeFileSync(`${OUT}built.json`, JSON.stringify(built, null, 2));
}

await main();
