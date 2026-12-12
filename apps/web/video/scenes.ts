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

export interface Scene {
  id: string;
  viewport: Viewport;
  /** Seconds the scene lasts in the video. */
  seconds: number;
  /** In both cuts, or only the full one (booking: scheduling is off for customers). */
  cuts: readonly Cut[];
  /** One caption per line, shown in turn across the scene. */
  captions: { en: readonly string[]; es: readonly string[] };
  steps: (s: SceneContext) => Promise<void>;
}

/** The current recording; bump it on every re-record (file names carry -vN). */
export const VERSION = 3;
/** The video files' own version: from 4 they carry sound (voiceover and music).
 * Posters and captions keep VERSION; each name changes only with its file. */
export const MP4_VERSION = 4;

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
    steps: async ({ page, qrPath }) => {
      await page.goto(qrPath);
      await pause(page, 1200);
      await page.getByRole('button', { name: 'Visitor', exact: true }).click();
      await page.getByLabel('First name').fill('Ana');
      await page.getByLabel('Last name').fill('Ruiz');
      await page.getByLabel('Mobile phone').fill('435 851 0275');
      // Every question answered No, then the health question Yes: it stops entry.
      await answerAllNo(page);
      await health(page).getByRole('radio', { name: 'Yes' }).check();
      await pause(page, 800);
      await page.getByRole('button', { name: 'Continue' }).click();
      await signAll(page);
      await page.getByRole('heading', { name: 'Please don’t enter yet' }).waitFor();
      await pause(page, 2500);
      await page.getByRole('button', { name: 'Go back and change my answer' }).click();
      await health(page).getByRole('radio', { name: 'No' }).check();
      await pause(page, 600);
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
  return `${base}-captions-${kind}-v${String(VERSION)}.vtt`;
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
}

/** A cut's lines and their times: each scene's lines share its time equally.
 * The caption tracks and the text burned into the video both come from here. */
export function cues(cut: Cut, language: 'en' | 'es'): Cue[] {
  const out: Cue[] = [];
  let at = 0;
  for (const scene of scenesOf(cut)) {
    const lines = scene.captions[language];
    const each = scene.seconds / lines.length;
    lines.forEach((text, i) => {
      out.push({ start: at + i * each, end: at + (i + 1) * each, text });
    });
    at += scene.seconds;
  }
  return out;
}

/** WebVTT for a cut. */
export function captions(cut: Cut, language: 'en' | 'es'): string {
  const lines: string[] = ['WEBVTT', ''];
  for (const cue of cues(cut, language))
    lines.push(`${stamp(cue.start)} --> ${stamp(cue.end)}`, cue.text, '');
  return lines.join('\n');
}

/** The transcript: every caption, in order (English, the front page's language). */
export const transcript = (cut: Cut): string[] => scenesOf(cut).flatMap((s) => [...s.captions.en]);

export const lengthOf = (cut: Cut) => scenesOf(cut).reduce((n, s) => n + s.seconds, 0);
