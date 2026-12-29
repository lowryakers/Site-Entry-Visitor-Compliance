// Entrisa's mark for the PDFs we make, drawn from the brand file itself: the
// no-tile mark for light backgrounds (apps/web/public/brand/entrisa-mark-none-v2.svg,
// logo v2, docs/brand/BRAND-GUIDE.md). Its path data and colours are read,
// never copied, so the file stays the single source.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MARK_FILE = fileURLToPath(
  new URL('../../../web/public/brand/entrisa-mark-none-v2.svg', import.meta.url),
);

export interface Mark {
  /** The artwork's square viewBox side, in its own units. */
  size: number;
  /** The group's translation, applied before every path. */
  translate: [number, number];
  paths: { d: string; fill: string }[];
}

export function parseMark(svg: string): Mark {
  const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const shift = /<g transform="translate\(([-\d.]+),([-\d.]+)\)">/.exec(svg);
  const paths = [...svg.matchAll(/<path d="([^"]+)" fill="(#[0-9A-Fa-f]{6})"\/>/g)].map(
    ([, d = '', fill = '']) => ({ d, fill }),
  );
  if (!box || box[1] !== box[2] || paths.length === 0)
    throw new Error('the Entrisa mark file is not the square, path-only SVG expected');
  return {
    size: Number(box[1]),
    translate: shift ? [Number(shift[1]), Number(shift[2])] : [0, 0],
    paths,
  };
}

let cached: Mark | undefined;
export const entrisaMark = (): Mark => (cached ??= parseMark(readFileSync(MARK_FILE, 'utf8')));

/** Draws the mark with its top-left corner at (x, y), `size` points square. */
export function drawEntrisaMark(doc: PDFKit.PDFDocument, x: number, y: number, size: number) {
  const mark = entrisaMark();
  doc
    .save()
    .translate(x, y)
    .scale(size / mark.size)
    .translate(...mark.translate);
  for (const p of mark.paths) doc.path(p.d).fill(p.fill);
  doc.restore();
}
