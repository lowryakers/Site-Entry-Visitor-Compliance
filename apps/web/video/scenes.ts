// "See how it works" (decision 0050): the single source of truth for the video.
// Each scene's steps, its length, its English and Spanish captions, and which
// cuts it is in. The captions (.vtt), the home page's transcript and the timing
// of every cut are generated from this file, never written by hand.
import type { Page } from '@playwright/test';

export type Cut = 'full' | 'core';
export type Viewport = 'phone' | 'staff';
/** wide: 1920x1080 for desktops. tall: 1080x1350 (4:5) for phones. */
export type Shape = 'wide' | 'tall';

export interface SceneContext {
  /** Signed in as the sample site's owner (staff scenes). */
  page: Page;
  /** The sample site's QR path, e.g. /e/abc… */
  qrPath: string;
  /** The sample site's booking page path, /book/… */
  bookingPath: string;
}

interface SceneBase {
  id: string;
  /** Seconds the scene lasts in the video. */
  seconds: number;
  /** In both cuts, or only the full one (booking: scheduling is off for customers). */
  cuts: readonly Cut[];
  /** The cards burned into the pictures, one per line, shown in turn across the scene. */
  captions: { en: readonly string[]; es: readonly string[] };
  /** What the voiceover says, one line after another across the scene. The
   * caption tracks (.vtt) and the page's transcript follow these, not the cards.
   * For a clip with its own sound, what is said in it (not read by the voice). */
  voice: { en: readonly string[]; es: readonly string[] };
}

/** A scene recorded from the product by record.ts. */
export interface RecordedScene extends SceneBase {
  viewport: Viewport;
  steps: (s: SceneContext) => Promise<void>;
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
    /** Its own sound (a person speaking) in place of the voiceover for the scene. */
    sound: boolean;
  };
  viewport?: never;
  steps?: never;
}

export type Scene = RecordedScene | ClipScene;

export const isRecorded = (scene: Scene): scene is RecordedScene => !scene.clip;

/** The current recording; bump it on every re-record (file names carry -vN).
 * The posters carry it. 4 is the Deep Teal and warm white look (the floating
 * card, the opener and the end card) and the recording after decision 0091. */
export const VERSION = 4;
/** The video files' own version: from 4 they carry sound (voiceover and music);
 * 5 is the Kokoro voiceover; 6 is the same files under new names, so no phone
 * keeps a bad cached copy (decision 0061); 7 is the new look (VERSION 4) over
 * version 6's sound, unchanged. Posters keep VERSION; each name changes only
 * with its file. */
export const MP4_VERSION = 7;
/** The caption tracks' own version. 7 is the same text as 6 under new names,
 * served like the videos (strong ETag, ranges) and attached by script after the
 * video's metadata loads, because a <track> in the HTML breaks playback on
 * iOS 18.7 (decision 0062). */
export const CAPTIONS_VERSION = 7;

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
    id: 'setup',
    viewport: 'staff',
    seconds: 15,
    cuts: ['full', 'core'],
    captions: {
      en: [
        'Set up takes minutes: your logo and brand color.',
        'Visitor types come ready from your industry’s pack.',
      ],
      es: [
        'La configuración toma minutos: su logotipo y su color.',
        'Los tipos de visitante vienen listos del paquete de su industria.',
      ],
    },
    voice: {
      en: [
        'Getting set up takes a few minutes. Add your logo and pick your brand color.',
        'Your visitor types are already there, ready to go for your industry.',
      ],
      es: [
        'Configurar todo toma unos minutos. Agregue su logotipo y elija el color de su marca.',
        'Sus tipos de visitante ya están listos para su industria.',
      ],
    },
    steps: async ({ page }) => {
      await page.goto('/app/setup');
      await page.locator('#look h2').waitFor();
      await pause(page, 2500);
      await page.locator('#look').scrollIntoViewIfNeeded();
      await pause(page, 1000);
      // A sample brand color, typed and saved: the check-in scene then wears it.
      // Filled at once: typed letter by letter, the field shows its error mid-way.
      await page.getByLabel('Hex code').fill('#1F6F43');
      await pause(page, 600);
      await page.getByRole('button', { name: 'Save brand color' }).click();
      await pause(page, 2000);
      await page.locator('#types').scrollIntoViewIfNeeded();
      await pause(page, 4000);
    },
  },
  {
    id: 'check-in',
    viewport: 'phone',
    seconds: 15,
    cuts: ['full', 'core'],
    captions: {
      en: [
        'Visitors scan the QR code on their own phone.',
        'A health question can stop entry.',
        'Otherwise: sign, and the pass is on their phone.',
      ],
      es: [
        'Los visitantes escanean el código QR con su propio teléfono.',
        'Una pregunta de salud puede detener la entrada.',
        'Si no: firman, y el pase queda en su teléfono.',
      ],
    },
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
    steps: async ({ page, qrPath }) => {
      // Timed to the voice: the stop shows during its line (5 to 10 s), the
      // pass during the last one (10 to 15 s).
      await page.goto(qrPath);
      await pause(page, 2500);
      await page.getByRole('button', { name: 'Visitor', exact: true }).click();
      await page.getByLabel('First name').fill('Ana');
      await page.getByLabel('Last name').fill('Ruiz');
      await page.getByLabel('Mobile phone').fill('435 851 0275');
      // Every question answered No, then the health question Yes: it stops entry,
      // right at the questions, for good (decision 0091).
      await answerAllNo(page);
      await health(page).getByRole('radio', { name: 'Yes' }).check();
      await pause(page, 2300);
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByRole('heading', { name: 'Please don’t enter yet' }).waitFor();
      await pause(page, 3300);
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
      await pause(page, 500);
      await page.getByRole('button', { name: 'Continue' }).click();
      await signAll(page);
      await page.getByRole('heading', { name: 'Visitor pass' }).waitFor();
      await pause(page, 2500);
    },
  },
  {
    id: 'on-site',
    viewport: 'staff',
    seconds: 15,
    cuts: ['full', 'core'],
    captions: {
      en: ['Staff see who is on site right now, on any screen.'],
      es: ['El personal ve quién está en el sitio ahora, en cualquier pantalla.'],
    },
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
    steps: async ({ page }) => {
      await page.goto('/app');
      await page.getByRole('heading', { name: 'On site' }).waitFor();
      await pause(page, 10000);
    },
  },
  {
    id: 'export',
    viewport: 'staff',
    seconds: 15,
    cuts: ['full', 'core'],
    captions: {
      en: ['For an audit: every visit and signature, in one PDF.'],
      es: ['Para una auditoría: cada visita y firma, en un solo PDF.'],
    },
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
    steps: async ({ page }) => {
      await page.goto('/app/visits');
      await page.getByRole('heading', { name: 'Visit log' }).waitFor();
      await pause(page, 3000);
      await page.getByText('Records for an auditor').scrollIntoViewIfNeeded();
      await pause(page, 2000);
      await page.getByRole('link', { name: 'Download audit packet (PDF)' }).hover();
      await pause(page, 4000);
    },
  },
  {
    id: 'booking',
    viewport: 'phone',
    seconds: 9,
    cuts: ['full'],
    captions: {
      en: ['Carriers book a delivery in three taps.'],
      es: ['Los transportistas reservan una entrega en tres toques.'],
    },
    voice: {
      en: ['Carriers can book a delivery from their phone in a few taps.'],
      es: ['Los transportistas pueden reservar una entrega desde su teléfono en unos toques.'],
    },
    steps: async ({ page, bookingPath }) => {
      await page.goto(bookingPath);
      await pause(page, 1000);
      await page.getByRole('button', { name: 'Delivery' }).click();
      await pause(page, 1000);
      await page.getByRole('region', { name: 'Today' }).getByRole('button').first().click();
      await page.getByLabel('Name').fill('Kim Ortega');
      await page.getByLabel('Company').fill('Sample Freight Co.');
      await page.getByLabel('Email').fill('kim@example.com');
      await pause(page, 600);
      await page.getByRole('button', { name: 'Book' }).click();
      await page.getByRole('heading', { name: 'You’re booked' }).waitFor();
      await pause(page, 2500);
    },
  },
  {
    id: 'schedule',
    viewport: 'staff',
    seconds: 6,
    cuts: ['full'],
    captions: {
      en: ['The dock sees the day’s schedule.'],
      es: ['El andén ve el programa del día.'],
    },
    voice: {
      en: ['And your dock sees the whole day’s schedule.'],
      es: ['Y su andén ve el programa de todo el día.'],
    },
    steps: async ({ page }) => {
      await page.goto('/app/schedule');
      await page.getByRole('heading', { name: 'Schedule', level: 1 }).waitFor();
      await pause(page, 5000);
    },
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

export interface Cue {
  start: number;
  end: number;
  text: string;
  /** The scene the line belongs to. */
  scene: string;
}

/** A cut's lines and their times: each scene's lines share its time equally.
 * 'caption': the cards burned into the pictures (assemble.ts). 'voice': what
 * the voiceover says (audio.ts), and so the caption tracks and the transcript. */
export function cues(cut: Cut, language: 'en' | 'es', kind: 'voice' | 'caption'): Cue[] {
  const out: Cue[] = [];
  let at = 0;
  for (const scene of scenesOf(cut)) {
    const lines = kind === 'voice' ? scene.voice[language] : scene.captions[language];
    const each = scene.seconds / lines.length;
    lines.forEach((text, i) => {
      out.push({ start: at + i * each, end: at + (i + 1) * each, text, scene: scene.id });
    });
    at += scene.seconds;
  }
  return out;
}

/** WebVTT for a cut. */
export function captions(cut: Cut, language: 'en' | 'es'): string {
  const lines: string[] = ['WEBVTT', ''];
  for (const cue of cues(cut, language, 'voice'))
    lines.push(`${stamp(cue.start)} --> ${stamp(cue.end)}`, cue.text, '');
  return lines.join('\n');
}

/** The transcript: every spoken line, in order (English, the front page's language). */
export const transcript = (cut: Cut): string[] => scenesOf(cut).flatMap((s) => [...s.voice.en]);

export const lengthOf = (cut: Cut) => scenesOf(cut).reduce((n, s) => n + s.seconds, 0);
