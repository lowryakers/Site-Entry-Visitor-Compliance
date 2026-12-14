// A site's own paper sign-in sheet (decision 0070): one landscape page with the
// site's name and the audit packet's visit columns, headed in English and
// Spanish, for the front desk when the check-in page cannot load. The layout is
// the free tools' sheet (site/tools/files.ts); the words are the packet's
// (labels.ts), so a visit written on paper has the same fields as one in the
// packet. Screening answers are never on it (decision 0021).
import type { Language } from '@app/shared';
import PDFDocument from 'pdfkit';
import { FILE_TEXT, COLUMNS } from '../site/tools/text.ts';
import { finish, sheetTable } from '../site/tools/files.ts';
import { PDF_FONT } from './pdf.ts';
import { translator } from './labels.ts';

const INK = '#1a1a1a';
const MUTED = '#4d4d4d';
const RULE = '#808080';

type Heading = Record<Language, string>;

const en = translator('en');
const es = translator('es');
const packet = (key: Parameters<typeof en>[0]): Heading => ({ en: en(key), es: es(key) });

/**
 * The columns, in the packet's order for one visit: who, from where, as what,
 * to see whom, how to reach them, when in, the signature, when out. The packet
 * prints the name as each visit's heading; on paper it is a column.
 */
export const PAPER_COLUMNS: readonly (readonly [Heading, number])[] = [
  [packet('signedIn'), 10],
  [COLUMNS.name, 16],
  [packet('company'), 13],
  [packet('visitorType'), 10],
  [packet('host'), 11],
  [packet('contact'), 14],
  [COLUMNS.signature, 15],
  [packet('signedOut'), 9],
];

/** The site's sheet: its name, the instruction in both languages, the table. */
export async function paperSheetPdf(siteName: string): Promise<Uint8Array> {
  const title = `${FILE_TEXT.visitorSheet.en} / ${FILE_TEXT.visitorSheet.es}`;
  const doc = new PDFDocument({
    size: 'LETTER',
    layout: 'landscape',
    margin: 36,
    info: { Title: `${siteName} · ${title}`, Author: siteName, Creator: 'Entrisa' },
    lang: 'en-US',
    displayTitle: true,
  });
  // DejaVu prints a site's name in any Latin, Greek or Cyrillic script.
  doc.registerFont('regular', PDF_FONT.regular);
  doc.registerFont('bold', PDF_FONT.bold);
  const left = 36;
  const width = doc.page.width - 72;

  doc
    .font('bold')
    .fontSize(16)
    .fillColor(INK)
    .text(siteName, left, 24, { width: width - 140, lineBreak: false, ellipsis: true });
  doc
    .font('regular')
    .fontSize(9)
    .fillColor(MUTED)
    .text(title, left, 44, { width, lineBreak: false });
  doc.text(`${FILE_TEXT.sheetInstruction.en} ${FILE_TEXT.sheetInstruction.es}`, left, 56, {
    width,
    lineBreak: false,
    ellipsis: true,
  });
  // The sheet's number, written by hand.
  const page = `${FILE_TEXT.pageLine.en} / ${FILE_TEXT.pageLine.es}`;
  doc.font('regular').fontSize(9).fillColor(INK);
  const pageX = left + width - 130;
  doc.text(page, pageX, 28, { lineBreak: false });
  doc
    .moveTo(pageX + doc.widthOfString(page) + 4, 39)
    .lineTo(left + width, 39)
    .strokeColor(RULE)
    .lineWidth(0.75)
    .stroke();

  // Each heading in English (bold) over Spanish.
  sheetTable(doc, {
    left,
    width,
    top: 74,
    widths: PAPER_COLUMNS.map(([, w]) => w),
    footY: doc.page.height - 36,
    heading: (i, x, w, top, headerHeight) => {
      const heading = PAPER_COLUMNS[i]?.[0];
      if (!heading) return;
      const opts = { width: w - 8 };
      const enH = doc.font('bold').fontSize(8.5).heightOfString(heading.en, opts);
      const esH = doc.font('regular').fontSize(8).heightOfString(heading.es, opts);
      const y = top + (headerHeight - enH - esH) / 2;
      doc
        .font('bold')
        .fontSize(8.5)
        .fillColor(INK)
        .text(heading.en, x + 4, y, opts);
      doc
        .font('regular')
        .fontSize(8)
        .fillColor(MUTED)
        .text(heading.es, x + 4, y + enH, opts);
    },
  });
  return finish(doc);
}
