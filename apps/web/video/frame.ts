// Where things sit in the pictures of "See how it works", and how the screens
// move (decision 0119). Pure functions and numbers only, so the API's video test
// can check them without a browser; assemble.ts draws with exactly these.
import type { Shape, Shot } from './scenes.ts';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The one anchor of every headline but the opener's and the end card's: its
 * first line's box starts at (x, y), whether it runs to one line or three, and
 * it grows down from there, never centred. The same in a screen shot, a
 * type-only beat, the hook and the wrap, so nothing jumps at a cut. `h` is the
 * room it may grow into; `font` its largest size (every headline of a shape is
 * set at one size, the largest at which all of them fit, so the first line's
 * height is the same too).
 */
export const ANCHOR: Record<Shape, Box & { font: number }> = {
  // Left of the card, about a quarter of the way down the frame.
  wide: { x: 112, y: 250, w: 740, h: 740, font: 104 },
  // On top, above the card (which starts at y 452), from the left margin.
  tall: { x: 64, y: 136, w: 952, h: 300, font: 96 },
};

/** Where a shot's headline sits: the anchor, or null for the opener, which
 * keeps version 4's centred layout (as the end card does). */
export function headlineAnchor(shape: Shape, shot: Shot): (Box & { font: number }) | null {
  if (shot.kind === 'opener') return null;
  return ANCHOR[shape];
}

/** The slow push-in on every screen: this much larger by the end of its shot. */
export const PUSH = 0.04;

/** How much of the push-in moves at a steady pace: the rest eases in and out
 * (a half cosine), so the screen never comes to rest, even through the 1.5 s
 * hold before a cut, and never overshoots. */
export const STEADY = 0.4;

/**
 * The push-in's scale at `t` seconds into a shot `seconds` long: from 1 to
 * 1 + PUSH, continuous and never rounded, so the screen, its text and its ring
 * move by fractions of a pixel, never in whole-pixel steps (v8's 1 to 2 px
 * wobble). Its speed eases from 0.4 times the shot's average up to 1.3 times
 * mid-shot and back to 0.4 at the cut: always moving, smoothly.
 */
export function zoomAt(t: number, seconds: number): number {
  const u = Math.min(Math.max(t / seconds, 0), 1);
  return 1 + PUSH * (STEADY * u + (1 - STEADY) * (0.5 - 0.5 * Math.cos(Math.PI * u)));
}

/**
 * The same push-in as ffmpeg `perspective` corners (sense=source, eval=frame):
 * the part of a `w`×`h` card picture shown at frame `in`, a window 1/scale of
 * it, centred, with sub-pixel corners that the filter interpolates. The
 * expressions are zoomAt written for ffmpeg, with no rounding anywhere.
 */
export function zoomCorners(seconds: number, fps: number, w: number, h: number) {
  const u = `min(max(in/${String(fps)}/${seconds.toFixed(6)},0),1)`;
  const z = `(1+${String(PUSH)}*(${String(STEADY)}*${u}+${String(1 - STEADY)}*(0.5-0.5*cos(PI*${u}))))`;
  // Each edge moves in by half of what the zoom leaves out.
  const dx = `(${String(w / 2)}*(1-1/${z}))`;
  const dy = `(${String(h / 2)}*(1-1/${z}))`;
  const right = `(${String(w)}-${dx})`;
  const bottom = `(${String(h)}-${dy})`;
  return {
    x0: dx,
    y0: dy,
    x1: right,
    y1: dy,
    x2: dx,
    y2: bottom,
    x3: right,
    y3: bottom,
  };
}

/** The window zoomCorners shows at `t`, in the card picture's own pixels, for
 * checking it against zoomAt (the API's video test). */
export function zoomWindow(t: number, seconds: number, w: number, h: number): Box {
  const z = zoomAt(t, seconds);
  const dx = (w / 2) * (1 - 1 / z);
  const dy = (h / 2) * (1 - 1 / z);
  return { x: dx, y: dy, w: w - 2 * dx, h: h - 2 * dy };
}

/**
 * How long shot `i` runs in the picture: from when it opens (its line's first
 * word, or a screen shot's lead before it; the first from the video's very
 * start) to when the next one opens (the last one on under the end card).
 * v8 measured the first shot from its line's start, so every later cut came
 * 0.15 s early.
 */
export function shotSeconds(
  lines: readonly { cut: number; until: number }[],
  i: number,
  endCard: number,
): number {
  const line = lines[i];
  if (!line) throw new Error(`no line ${String(i)}`);
  const from = i === 0 ? 0 : line.cut;
  return line.until - from + (i === lines.length - 1 ? endCard : 0);
}
