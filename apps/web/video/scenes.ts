// "See how it works" (decision 0050): the single source of truth for the video.
// Each scene's steps, its spoken lines, the shot drawn for each line and which
// cuts it is in. The timing of every cut comes from the voice: each line lasts
// as long as its measured clip (spoken.gen.ts), with fixed short gaps between
// (TIMING). The captions (.vtt), the home page's transcript and the timing of
// every cut are generated from this file, never written by hand.
import type { Locator, Page } from '@playwright/test';
import { SPOKEN } from './spoken.gen.ts';

export type Cut = 'full' | 'core';
export type Viewport = 'phone' | 'staff';
/** wide: 1920x1080 for desktops. tall: 1080x1350 (4:5) for phones. */
export type Shape = 'wide' | 'tall';

/** A part of the screen: one element, or the box around several. */
export type Part = Locator | readonly Locator[];

export interface SceneContext {
  /** Signed in as the sample site's owner (staff scenes). */
  page: Page;
  /** The sample site's QR path, e.g. /e/abc… */
  qrPath: string;
  /** The sample site's booking page path, /book/… */
  bookingPath: string;
  /**
   * Marks the moment a shot opens on (record.ts writes when, and where its
   * parts are): `focus` gets the shot's Sunset Orange ring ('screen': the whole
   * phone), `frame` is the part of the screen the card is cropped to (default:
   * the focus). The screen must then hold still for HOLD milliseconds.
   */
  mark: (name: string, focus: Part | 'screen', frame?: Part) => Promise<void>;
}

/** How long a screen holds still after its mark: longer than any shot. */
export const HOLD = 5500;

/**
 * What the picture shows while a line is spoken. A headline is 3 to 6 words;
 * the phrase in **…** is Sunset Orange and names what the ring marks.
 * - opener: the kinetic-type opener's first beat (assemble.ts), as it was.
 * - screen: the recording from its `mark`, in the floating card, the ring on
 *   the mark's focus, the headline beside it (wide) or over it (tall);
 *   `wideMark`, a closer crop of the same thing for the wide shape.
 * - type: a type-only beat on the canvas, like the opener.
 * - clip: a ready-made clip's next stretch (ClipScene), in the card.
 */
export type Shot =
  | { kind: 'opener' }
  | {
      kind: 'screen';
      headline: string;
      mark: string;
      /** In the wide shape only, the shot opens on this mark instead: the same
       * ring on the same element, cropped closer, so its text reads at 1920. */
      wideMark?: string;
    }
  | { kind: 'type'; headline: string }
  | { kind: 'clip'; headline: string };

interface SceneBase {
  id: string;
  /** In both cuts, or only the full one (booking: scheduling is off for customers). */
  cuts: readonly Cut[];
  /** What the voiceover says, one line after another. The caption tracks (.vtt)
   * and the page's transcript are these lines; the pictures carry only the
   * shots' headlines. For a clip with its own sound, what is said in it. */
  voice: { en: readonly string[]; es: readonly string[] };
  /** One shot per spoken line, cut on the line's first word. */
  shots: readonly Shot[];
}

/** A scene recorded from the product by record.ts. */
export interface RecordedScene extends SceneBase {
  viewport: Viewport;
  steps: (s: SceneContext) => Promise<void>;
  /**
   * The wide shape's close-ups (a shot's `wideMark`): recorded on their own, in
   * a narrower window from the start, so the same part of the screen is
   * narrow enough to show larger in the wide card. `<id>-wide.webm`.
   */
  wide?: { width: number; steps: (s: SceneContext) => Promise<void> };
  clip?: never;
}

/**
 * A ready-made clip shown in the same floating card as the recordings, such as
 * a 15-second customer testimonial: one entry here, nothing recorded
 * (README, "A clip in the floating card"). The file is in video/clips/, git-ignored
 * like the recordings, and the clip plays from its start for `seconds`.
 */
export interface ClipScene extends SceneBase {
  clip: {
    /** Under apps/web/video/clips/. */
    file: string;
    /** The clip's own size, for its shape in the card. */
    width: number;
    height: number;
    /** How long it plays: with its own sound, its lines share this time. */
    seconds: number;
    /** Its own sound (a person speaking) in place of the voiceover for the scene. */
    sound: boolean;
  };
  viewport?: never;
  steps?: never;
}

/** A scene of type-only beats on the canvas (the hook, the wrap): nothing recorded. */
export interface TypeScene extends SceneBase {
  shots: readonly Extract<Shot, { kind: 'type' }>[];
  clip?: never;
  viewport?: never;
  steps?: never;
}

export type Scene = RecordedScene | ClipScene | TypeScene;

export const isRecorded = (scene: Scene): scene is RecordedScene =>
  typeof scene.steps === 'function';

/** The current recording; bump it on every re-record (file names carry -vN).
 * The posters carry it. 4 was the Deep Teal and warm white look (the floating
 * card, the opener and the end card); 5 is one style throughout (decision
 * 0118): a headline per shot instead of the caption pills, tight crops, rings;
 * 6 pins every headline to one anchor (decision 0119), so the pass poster moves. */
export const VERSION = 6;
/** The video files' own version: from 4 they carry sound (voiceover and music);
 * 5 is the Kokoro voiceover; 6 is the same files under new names, so no phone
 * keeps a bad cached copy (decision 0061); 7 is the new look (VERSION 4) over
 * version 6's sound, unchanged; 8 is VERSION 5, timed to the voice, with the
 * sound made again; 9 adds the hook and the wrap, holds each scene's last
 * headline, pins the headlines and smooths the push-in (decision 0119). Posters
 * keep VERSION; each name changes only with its file. */
export const MP4_VERSION = 9;
/** The caption tracks' own version. 7 was the same text as 6 under new names,
 * served like the videos (strong ETag, ranges) and attached by script after the
 * video's metadata loads, because a <track> in the HTML breaks playback on
 * iOS 18.7 (decision 0062). 8 is the same words at the new timing; 9 adds the
 * hook and the wrap, at the v9 timing. */
export const CAPTIONS_VERSION = 9;

const pause = (page: Page, ms: number) => page.waitForTimeout(ms);

/** The food pack's health question, the one that can stop entry. */
const health = (page: Page) => page.getByRole('group', { name: /last 48 hours/ });

/** Answers No to every yes/no question on the screen, including ones that appear. */
async function answerAllNo(page: Page) {
  const questions = page.getByRole('group').filter({ has: page.getByRole('radio') });
  for (let i = 0; i < (await questions.count()); i++)
    await questions.nth(i).getByRole('radio', { name: 'No' }).check();
}

/** Signs each agreement with the typed name only. */
async function signAll(page: Page) {
  const typed = page.getByLabel('I can’t draw a signature. Sign with my typed name only.');
  await pause(page, 800);
  for (let i = 0; i < 4; i++) {
    if (!(await typed.isVisible().catch(() => false))) break;
    await typed.check();
    await pause(page, 500);
    await page.getByRole('button', { name: 'I agree and sign' }).click();
    await pause(page, 300);
  }
}

export const SCENES: readonly Scene[] = [
  {
    // The hook (decision 0119): one type-only beat before the opener.
    id: 'hook',
    cuts: ['full', 'core'],
    voice: {
      en: ['Still signing visitors in on a clipboard?'],
      es: ['¿Todavía registra a sus visitantes en una tabla sujetapapeles?'],
    },
    shots: [{ kind: 'type', headline: 'Still signing visitors in on a **clipboard**?' }],
  },
  {
    id: 'setup',
    viewport: 'staff',
    cuts: ['full', 'core'],
    voice: {
      en: [
        'Getting set up takes a few minutes.',
        'Add your logo and pick your brand color.',
        'Your visitor types are already there, ready to go for your industry.',
      ],
      es: [
        'Configurar todo toma unos minutos.',
        'Agregue su logotipo y elija el color de su marca.',
        'Sus tipos de visitante ya están listos para su industria.',
      ],
    },
    shots: [
      { kind: 'opener' },
      { kind: 'screen', headline: 'Your logo. Your **color**.', mark: 'color' },
      { kind: 'screen', headline: 'Visitor types, **already set up**.', mark: 'types' },
    ],
    steps: async ({ page, mark }) => {
      await page.goto('/app/setup');
      await page.locator('#look h2').waitFor();
      await page.locator('#look').scrollIntoViewIfNeeded();
      await pause(page, 800);
      // A sample brand color, typed and saved: the check-in scene then wears it.
      // Filled at once: typed letter by letter, the field shows its error mid-way.
      await page.getByLabel('Hex code').fill('#1F6F43');
      await pause(page, 400);
      await page.getByRole('button', { name: 'Save brand color' }).click();
      await pause(page, 1200);
      const brand = page
        .locator('#look section')
        .filter({ has: page.getByRole('heading', { name: 'Brand color' }) });
      // The brand color part: the picker, the bar it colors (with the logo) and Save.
      await mark('color', brand.locator('input[type=color]').locator('..'), brand);
      await pause(page, HOLD);
      await page.locator('#types').scrollIntoViewIfNeeded();
      await pause(page, 800);
      await mark('types', page.locator('#types ul').first(), [
        page.locator('#types h2'),
        page.locator('#types ul').first(),
      ]);
      await pause(page, HOLD);
    },
  },
  {
    id: 'check-in',
    viewport: 'phone',
    cuts: ['full', 'core'],
    voice: {
      en: [
        'Visitors just scan a QR code with their own phone.',
        'A health question can tell them not to come in yet.',
        'Otherwise, they sign, and their pass shows up right on their phone.',
      ],
      es: [
        'Los visitantes solo escanean un código QR con su propio teléfono.',
        'Una pregunta de salud puede indicarles que todavía no entren.',
        'Si no, firman y su pase aparece en su teléfono.',
      ],
    },
    shots: [
      { kind: 'screen', headline: 'Scan with **their own phone**.', mark: 'scan' },
      { kind: 'screen', headline: 'Sick? **Don’t come in yet**.', mark: 'stop' },
      { kind: 'screen', headline: 'Signed. A **pass** on their phone.', mark: 'pass' },
    ],
    steps: async ({ page, qrPath, mark }) => {
      await page.goto(qrPath);
      await page.getByRole('button', { name: 'Visitor', exact: true }).waitFor();
      await pause(page, 1200);
      await mark('scan', 'screen');
      await pause(page, HOLD);
      await page.getByRole('button', { name: 'Visitor', exact: true }).click();
      await page.getByLabel('First name').fill('Ana');
      await page.getByLabel('Last name').fill('Ruiz');
      await page.getByLabel('Mobile phone').fill('435 851 0275');
      // Every question answered No, then the health question Yes: it stops entry,
      // right at the questions, for good (decision 0091).
      await answerAllNo(page);
      await health(page).getByRole('radio', { name: 'Yes' }).check();
      await pause(page, 600);
      await page.getByRole('button', { name: 'Continue' }).click();
      const stop = page.getByRole('heading', { name: 'Please don’t enter yet' });
      await stop.waitFor();
      await pause(page, 1200);
      await mark(
        'stop',
        [stop, page.getByText(/Thank you for telling us/)],
        [
          stop,
          page.getByText(/Thank you for telling us/),
          page.getByText(/Please contact your host/),
        ],
      );
      await pause(page, HOLD);
      // Otherwise: the next visitor, on their own phone, answers No and signs.
      await page.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
      });
      await page.goto(qrPath);
      await page.getByRole('button', { name: 'Visitor', exact: true }).click();
      await page.getByLabel('First name').fill('Sam');
      await page.getByLabel('Last name').fill('Lee');
      await page.getByLabel('Mobile phone').fill('435 851 0276');
      await answerAllNo(page);
      await pause(page, 300);
      await page.getByRole('button', { name: 'Continue' }).click();
      await signAll(page);
      const pass = page.getByRole('heading', { name: 'Visitor pass' });
      await pass.waitFor();
      await pause(page, 1500);
      // The pass itself: the region named like the page's heading.
      const card = page.getByRole('region', { name: 'Visitor pass' });
      await mark('pass', card, [pass, card, page.getByText(/Keep this page/)]);
      await pause(page, HOLD);
    },
  },
  {
    id: 'on-site',
    viewport: 'staff',
    cuts: ['full', 'core'],
    voice: {
      en: [
        'Your team can see who’s on site right now, from any screen.',
        'No paper sign-in sheet to track down.',
      ],
      es: [
        'Su equipo puede ver quién está en el sitio ahora mismo, desde cualquier pantalla.',
        'Sin hojas de registro en papel que buscar.',
      ],
    },
    shots: [
      {
        kind: 'screen',
        headline: '**Who’s on site**, right now.',
        mark: 'list',
        wideMark: 'list-close',
      },
      { kind: 'type', headline: 'No **clipboard**.' },
    ],
    steps: async ({ page, mark }) => {
      await page.goto('/app');
      await page.getByRole('heading', { name: 'On site' }).waitFor();
      await pause(page, 2000);
      await mark('list', page.locator('main ul').first(), [
        page.getByRole('heading', { name: 'On site' }),
        page.locator('main ul').first(),
      ]);
      await pause(page, HOLD);
    },
    wide: {
      width: 600,
      steps: async ({ page, mark }) => {
        await page.goto('/app');
        await page.getByRole('heading', { name: 'On site' }).waitFor();
        await pause(page, 2000);
        // From the app's header down to the list, so no tab is cut at the top.
        await mark('list-close', page.locator('main ul').first(), [
          page.locator('header').first(),
          page.locator('main ul').first(),
        ]);
        await pause(page, HOLD);
      },
    },
  },
  {
    id: 'export',
    viewport: 'staff',
    cuts: ['full', 'core'],
    voice: {
      en: [
        'When an auditor asks, every visit and signature is in one PDF.',
        'Just download it and hand it over.',
      ],
      es: [
        'Cuando un auditor lo pida, cada visita y firma está en un solo PDF.',
        'Solo descárguelo y entréguelo.',
      ],
    },
    shots: [
      {
        kind: 'screen',
        headline: 'Every visit, in **one PDF**.',
        mark: 'pdf',
        wideMark: 'pdf-close',
      },
      { kind: 'type', headline: 'Download. **Hand it over.**' },
    ],
    steps: async ({ page, mark }) => {
      await page.goto('/app/visits');
      await page.getByRole('heading', { name: 'Visit log' }).waitFor();
      await pause(page, 800);
      await page.getByText('Records for an auditor').scrollIntoViewIfNeeded();
      const pdf = page.getByRole('link', { name: 'Download audit packet (PDF)' });
      await pdf.hover();
      await pause(page, 1200);
      await mark('pdf', pdf, [
        page.locator('#export-title'),
        page.getByRole('link', { name: 'Download roll calls (CSV)' }),
      ]);
      await pause(page, HOLD);
    },
    wide: {
      width: 600,
      steps: async ({ page, mark }) => {
        await page.goto('/app/visits');
        await page.getByRole('heading', { name: 'Visit log' }).waitFor();
        await page.getByText('Records for an auditor').scrollIntoViewIfNeeded();
        const pdf = page.getByRole('link', { name: 'Download audit packet (PDF)' });
        await pdf.hover();
        await pause(page, 1500);
        // Its buttons stack at this width: the part shows larger, nothing cut.
        await mark('pdf-close', pdf, [
          page.locator('#export-title'),
          page.getByRole('link', { name: 'Download roll calls (CSV)' }),
        ]);
        await pause(page, HOLD);
      },
    },
  },
  {
    id: 'booking',
    viewport: 'phone',
    cuts: ['full'],
    voice: {
      en: ['Carriers can book a delivery from their phone in a few taps.'],
      es: ['Los transportistas pueden reservar una entrega desde su teléfono en unos toques.'],
    },
    shots: [{ kind: 'screen', headline: 'Carriers **book the dock**.', mark: 'booked' }],
    steps: async ({ page, bookingPath, mark }) => {
      await page.goto(bookingPath);
      await pause(page, 600);
      await page.getByRole('button', { name: 'Delivery' }).click();
      await pause(page, 600);
      await page.getByRole('region', { name: 'Today' }).getByRole('button').first().click();
      await page.getByLabel('Name').fill('Kim Ortega');
      await page.getByLabel('Company').fill('Sample Freight Co.');
      await page.getByLabel('Email').fill('kim@example.com');
      await pause(page, 300);
      await page.getByRole('button', { name: 'Book' }).click();
      const booked = page.getByRole('heading', { name: 'You’re booked' });
      await booked.waitFor();
      await pause(page, 1200);
      await mark(
        'booked',
        [booked, page.getByText(/Delivery · /)],
        [booked, page.getByText(/We emailed the details/)],
      );
      await pause(page, HOLD);
    },
  },
  {
    id: 'schedule',
    viewport: 'staff',
    cuts: ['full'],
    voice: {
      en: ['And your dock sees the whole day’s schedule.'],
      es: ['Y su andén ve el programa de todo el día.'],
    },
    shots: [{ kind: 'screen', headline: 'The dock sees **the whole day**.', mark: 'day' }],
    steps: async ({ page, mark }) => {
      await page.goto('/app/schedule');
      await page.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
      await pause(page, 1500);
      await mark('day', page.locator('main ol > li').first(), [
        page.getByRole('heading', { name: 'Schedule', level: 1 }),
        page.locator('main ol').first(),
      ]);
      await pause(page, HOLD);
    },
  },
  {
    // The wrap (decision 0119): one type-only beat, then the end card.
    id: 'wrap',
    cuts: ['full', 'core'],
    voice: {
      en: ['Every visit, signed and in one place.'],
      es: ['Cada visita, firmada y en un solo lugar.'],
    },
    shots: [{ kind: 'type', headline: 'Every visit, **signed** and in one place.' }],
  },
];

export const scenesOf = (cut: Cut) => SCENES.filter((s) => s.cuts.includes(cut));

export const fileOf = (cut: Cut, kind: 'mp4' | 'poster' | 'en' | 'es', shape: Shape = 'wide') => {
  const base = cut === 'full' ? 'how-it-works' : 'how-it-works-core';
  const tall = shape === 'tall' ? '-tall' : '';
  if (kind === 'mp4') return `${base}${tall}-v${String(MP4_VERSION)}.mp4`;
  if (kind === 'poster') return `how-it-works-poster${tall}-v${String(VERSION)}.jpg`;
  // One set of caption tracks per cut: both shapes share its timing.
  // The tracks follow the voice; their names carry CAPTIONS_VERSION.
  return `${base}-captions-${kind}-v${String(CAPTIONS_VERSION)}.vtt`;
};

const stamp = (seconds: number) => {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
};

/**
 * The pacing, in seconds (decisions 0118, 0119): the first line starts `first`
 * in; lines in a scene are at most `between` apart; a scene's last headline
 * holds `after` past its last line before the cut, so it is read, and the wrap
 * holds `beforeEnd` before the end card, which lasts `endCard`. Every cut
 * falls on a frame (FPS), never later than these.
 */
export const TIMING = {
  fps: 30,
  first: 0.1,
  between: 0.3,
  after: 0.85,
  beforeEnd: 1.0,
  endCard: 3.5,
} as const;

/** A spoken line in a cut: when its voice clip starts and ends, and its shot,
 * which starts with it (on its first word) and lasts until the next line's. */
export interface Line {
  scene: string;
  /** The line's place in its scene. */
  index: number;
  text: string;
  shot: Shot;
  start: number;
  /** The measured length of its voice clip (spoken.gen.ts). */
  spoken: number;
  end: number;
  /** When its shot ends: the next line's start, or the end card's. */
  until: number;
}

export interface Timeline {
  lines: Line[];
  /** When the end card starts. */
  endCard: number;
  total: number;
}

/** A line's measured length; a line not measured stops everything (README, "The voice"). */
export function spokenOf(text: string): number {
  const seconds = (SPOKEN.seconds as Record<string, number | undefined>)[text];
  if (seconds === undefined)
    throw new Error(`"${text}" has no measured length: run node video/measure.ts (README)`);
  return seconds;
}

/** The cut's lines and their times, from the measured voice (TIMING). A clip
 * with its own sound shares its own length between its lines. */
export function timeline(cut: Cut): Timeline {
  const frame = (t: number) => Math.floor(t * TIMING.fps + 1e-6) / TIMING.fps;
  const lines: Line[] = [];
  let end = 0;
  for (const [n, scene] of scenesOf(cut).entries()) {
    if (scene.shots.length !== scene.voice.en.length)
      throw new Error(`${scene.id}: one shot per spoken line`);
    // A clip with its own sound: its lines follow one another through it.
    const own = scene.clip?.sound === true ? scene.clip.seconds / scene.voice.en.length : 0;
    scene.voice.en.forEach((text, index) => {
      const gap = index === 0 ? TIMING.after : own ? 0 : TIMING.between;
      const start = n === 0 && index === 0 ? TIMING.first : frame(end + gap);
      const spoken = own || spokenOf(text);
      const shot = scene.shots[index] ?? { kind: 'opener' as const };
      lines.push({
        scene: scene.id,
        index,
        text,
        shot,
        start,
        spoken,
        end: start + spoken,
        until: 0,
      });
      end = start + spoken;
    });
  }
  const endCard = frame(end + TIMING.beforeEnd);
  lines.forEach((line, i) => {
    line.until = lines[i + 1]?.start ?? endCard;
  });
  return { lines, endCard, total: endCard + TIMING.endCard };
}

/** Every pause in the voice: between two lines of a scene, between scenes, and before the end card. */
export function voiceGaps(
  cut: Cut,
): { after: string; kind: 'line' | 'scene' | 'end'; gap: number }[] {
  const { lines, endCard } = timeline(cut);
  return lines.map((line, i) => {
    const next = lines[i + 1];
    if (!next) return { after: line.text, kind: 'end' as const, gap: endCard - line.end };
    return {
      after: line.text,
      kind: next.scene === line.scene ? ('line' as const) : ('scene' as const),
      gap: next.start - line.end,
    };
  });
}

export interface Cue {
  start: number;
  end: number;
  text: string;
  /** The scene the line belongs to. */
  scene: string;
}

/** A cut's spoken lines and their times (the voice, the caption tracks and the
 * transcript): each from its first word until the next line starts. Spanish
 * lines take their English line's place. */
export function cues(cut: Cut, language: 'en' | 'es'): Cue[] {
  const scenes = new Map(scenesOf(cut).map((s) => [s.id, s]));
  return timeline(cut).lines.map((line) => ({
    start: line.start,
    end: line.until,
    text: scenes.get(line.scene)?.voice[language][line.index] ?? line.text,
    scene: line.scene,
  }));
}

/** WebVTT for a cut. */
export function captions(cut: Cut, language: 'en' | 'es'): string {
  const lines: string[] = ['WEBVTT', ''];
  for (const cue of cues(cut, language))
    lines.push(`${stamp(cue.start)} --> ${stamp(cue.end)}`, cue.text, '');
  return lines.join('\n');
}

/** The transcript: every spoken line, in order (English, the front page's language). */
export const transcript = (cut: Cut): string[] => scenesOf(cut).flatMap((s) => [...s.voice.en]);

/** A cut's length in seconds, to the millisecond. */
export const lengthOf = (cut: Cut) => Math.round(timeline(cut).total * 1000) / 1000;
