// Records the scenes of one cut of "See how it works" (decision 0050), VIDEO_CUT
// full or core, into video/.out/<cut>/<scene>.webm, with each shot's mark (when
// it opens and where its ring and crop are) in marks.json, then writes every
// caption track and the front page's transcript from scenes.ts. record.sh runs it once
// per cut; assemble.sh turns the clips into the cuts. Sample data only: a
// made-up site, signed up here, on the local test servers.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Browser, type Locator, test } from '@playwright/test';
import { signUpSite } from '../e2e/accounts.ts';
import { generate } from './generate.ts';
import { isRecorded, scenesOf, type Part, type SceneContext } from './scenes.ts';

const CUT = process.env.VIDEO_CUT === 'core' ? 'core' : 'full';
const OUT = fileURLToPath(new URL(`./.out/${CUT}/`, import.meta.url));
// The recording's clock (record.sh): the browser runs at the same faked time as
// the database and the API, in the site's zone (America/Denver, the project's
// timezoneId).
const OFFSET_MS = Number(process.env.VIDEO_FAKETIME_OFFSET ?? 0) * 1000;
const fakeNow = () => new Date(Date.now() + OFFSET_MS);

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** A shot's mark (scenes.ts): when, in seconds into the recording, and where. */
export interface Mark {
  t: number;
  focus: Box;
  frame: Box;
  /** The ring goes round the whole phone. */
  screen: boolean;
  /** The page's size at the mark (a scene may narrow its window): no crop goes past it. */
  view: { w: number; h: number };
}

const SIZE = {
  phone: { width: 390, height: 844 },
  staff: { width: 1280, height: 800 },
} as const;

/**
 * A made-up company's logo, "Sample Foods", in the site's own plain style: a
 * flat rounded square (the corners of Entrisa's mark) in the green the set-up
 * scene picks as the brand color, a simple white leaf, and the name in the
 * site's heading face (Bricolage Grotesque) and ink, stacked to suit the
 * 40-pixel logo slot. Drawn in the browser from the app's own font file.
 */
async function sampleLogo(
  browser: Browser,
  baseURL: string,
): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const page = await browser.newPage({ baseURL, deviceScaleFactor: 2 });
  // On the app's own origin, so the font file is same-origin.
  await page.goto('/');
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: 'Bricolage Grotesque'; font-weight: 200 800;
      src: url('${baseURL}/brand/fonts/bricolage-grotesque-display-v1.woff2') format('woff2'); }
    html, body { margin: 0; background: #fff; }
    .logo { display: inline-flex; align-items: center; gap: 22px; padding: 26px 34px 26px 26px;
      background: #fff; }
    .name { font: 700 60px/0.92 'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif;
      letter-spacing: -0.02em; color: #0b1f2a; }
  </style>
  <div class="logo">
    <svg width="132" height="132" viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="12" fill="#1f6f43"/>
      <path d="M27 73 C27 44 45 27 74 26 C74 55 57 73 27 73 Z" fill="#fff"/>
      <path d="M31 69 L55 45" stroke="#1f6f43" stroke-width="5" stroke-linecap="round"/>
    </svg>
    <div class="name">Sample<br>Foods</div>
  </div>`);
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(() => document.fonts.check("700 60px 'Bricolage Grotesque'"));
  if (!loaded) throw new Error('the logo font did not load');
  const buffer = await page.locator('.logo').screenshot();
  await page.close();
  return { name: 'sample-foods-logo.png', mimeType: 'image/png', buffer };
}

test('record every scene', async ({ browser, baseURL }) => {
  mkdirSync(OUT, { recursive: true });
  // Ready-made clips (a testimonial) are not recorded: assemble.ts reads their files.
  const scenes = scenesOf(CUT).filter(isRecorded);
  const booking = scenes.some((s) => s.id === 'booking');
  // Set-up, not recorded: a sample food site, its owner signed in, and, for the
  // full cut, booking on.
  const setupContext = await browser.newContext({ baseURL: baseURL ?? '' });
  await setupContext.clock.install({ time: fakeNow() });
  const setup = await setupContext.newPage();
  const site = await signUpSite(setup, 'video', 'food_plant', 'Sample Foods');
  const origin = new URL(setup.url()).origin;
  await setup.goto('/app/setup');
  // The file input is visually hidden behind its label, as for a visitor.
  await setup.getByLabel('Choose a logo').setInputFiles(await sampleLogo(browser, origin));
  await setup.getByRole('img', { name: /logo/i }).first().waitFor();
  // "Tell another plant manager" (decision 0100) would sit above On site's list
  // in the recording: answered "Not now" here, off camera, as the card's own
  // button does (it shows only once the site has had a visitor).
  const notNow = await setup.request.post('/api/staff/share-prompt', {
    headers: { origin },
    data: { action: 'dismissed' },
  });
  if (!notNow.ok()) throw new Error(`share-prompt: ${String(notNow.status())}`);
  let bookingPath = '';
  if (booking) {
    const settings = await setup.request.get('/api/staff/schedule/settings');
    const current = (await settings.json()) as Record<string, unknown>;
    const { bookingUrl, ...rest } = current;
    await setup.request.put('/api/staff/schedule/settings', {
      headers: { origin },
      data: {
        ...rest,
        enabled: true,
        minNoticeMinutes: 0,
        hours: Array.from({ length: 7 }, () => ({ open: '06:00', close: '18:00' })),
      },
    });
    bookingPath = new URL(String(bookingUrl)).pathname;
  }
  const state = await setupContext.storageState();
  await setupContext.close();

  const timings: Record<string, number> = {};
  /** Per scene, per mark: seconds into its recording, and the ring's and the crop's boxes. */
  const marks: Record<string, Record<string, Mark>> = {};
  /** Records one clip, `id`.webm, at its own size, running `steps`. */
  const record = async (
    id: string,
    viewport: (typeof scenes)[number]['viewport'],
    size: { width: number; height: number },
    steps: (s: SceneContext) => Promise<void>,
  ) => {
    const context = await browser.newContext({
      baseURL: origin,
      viewport: size,
      deviceScaleFactor: 1,
      isMobile: viewport === 'phone',
      hasTouch: viewport === 'phone',
      ...(viewport === 'staff' ? { storageState: state } : {}),
      recordVideo: { dir: OUT, size },
    });
    await context.clock.install({ time: fakeNow() });
    const page = await context.newPage();
    const started = Date.now();
    await page.goto('about:blank');
    // The clip starts once the scene's first page has drawn.
    page.once('load', () => {
      timings[id] = (Date.now() - started) / 1000;
    });
    const own: Record<string, Mark> = {};
    marks[id] = own;
    const boxOf = async (part: Part | 'screen'): Promise<Box> => {
      if (part === 'screen') return { x: 0, y: 0, w: size.width, h: size.height };
      const boxes: Box[] = [];
      const list: readonly Locator[] = Array.isArray(part) ? part : [part as Locator];
      for (const l of list) {
        const b = await l.boundingBox();
        if (!b) throw new Error(`${id}: a mark's part is not on screen`);
        boxes.push({ x: b.x, y: b.y, w: b.width, h: b.height });
      }
      const x = Math.min(...boxes.map((b) => b.x));
      const y = Math.min(...boxes.map((b) => b.y));
      const w = Math.max(...boxes.map((b) => b.x + b.w)) - x;
      const h = Math.max(...boxes.map((b) => b.y + b.h)) - y;
      return { x, y, w, h };
    };
    const mark: SceneContext['mark'] = async (name, focus, frame) => {
      const t = (Date.now() - started) / 1000;
      const ring = await boxOf(focus);
      own[name] = {
        t,
        focus: ring,
        frame: frame ? await boxOf(frame) : ring,
        screen: focus === 'screen',
        view: { w: size.width, h: size.height },
      };
    };
    await steps({ page, qrPath: site.qrPath, bookingPath, mark });
    await context.close();
    await page.video()?.saveAs(`${OUT}${id}.webm`);
    await page.video()?.delete();
  };
  for (const scene of scenes) {
    await record(scene.id, scene.viewport, SIZE[scene.viewport], scene.steps);
    // The wide shape's close-ups, in a narrower window from the start.
    if (scene.wide)
      await record(
        `${scene.id}-wide`,
        scene.viewport,
        { width: scene.wide.width, height: SIZE[scene.viewport].height },
        scene.wide.steps,
      );
  }
  writeFileSync(`${OUT}timings.json`, JSON.stringify(timings, null, 2));
  writeFileSync(`${OUT}marks.json`, JSON.stringify(marks, null, 2));

  // Captions and transcript, generated from scenes.ts.
  generate();
});
