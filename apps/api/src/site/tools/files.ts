// The free tools' files (decision 0053): three sign-in sheets, the visitor
// health questionnaire and the entry procedure template. Made here, written by
// apps/api/scripts/make-tool-pdfs.ts into apps/web/public/tools/ and committed.
// A test makes them again and compares the bytes, so a committed file can never
// drift from its source: the questions come from packs/food_plant.json, the
// procedure from the shared TEMPLATE, the words from text.ts.
//
// Every build is deterministic: a fixed creation date in the PDF and a fixed
// time in the .docx zip. Names carry a version (-v1) and are served with a
// year's cache; a change of content is a new version, never the same name.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { anySiteProcedure, procedureBlocks, type Block } from '@app/shared/procedure';
import { Pack } from '@app/shared';
import PDFDocument from 'pdfkit';
import { PACKS_DIR } from '../../packs/catalog.ts';
import { procedureDocx } from '../../procedure/docx.ts';
import { COLUMNS, FILE_TEXT, NOTE } from './text.ts';

/** The date every file says it was made: the day version 1 was written. */
export const FILES_DATE = new Date('2026-12-12T00:00:00Z');

const INK = '#1a1a1a';
const MUTED = '#4d4d4d';
const RULE = '#808080';
const NOTE_FILL = '#f5f5f5';

type ColumnKey = keyof typeof COLUMNS;

/** A sign-in sheet: its title and its columns, each with a relative width. */
export interface SheetSpec {
  title: keyof typeof FILE_TEXT;
  columns: readonly (readonly [ColumnKey, number])[];
}

export const SHEETS = {
  visitor: {
    title: 'visitorSheet',
    columns: [
      ['date', 7],
      ['name', 17],
      ['company', 15],
      ['visiting', 13],
      ['timeIn', 7],
      ['signature', 19],
      ['timeOut', 7],
    ],
  },
  food: {
    title: 'foodSheet',
    columns: [
      ['date', 7],
      ['name', 15],
      ['company', 13],
      ['visiting', 11],
      ['timeIn', 6.5],
      ['health', 10],
      ['signature', 15],
      ['timeOut', 6.5],
      ['staffInitials', 7.5],
    ],
  },
  contractor: {
    title: 'contractorSheet',
    columns: [
      ['date', 7],
      ['name', 14],
      ['company', 13],
      ['workArea', 13],
      ['insuranceExpiry', 10],
      ['rulesSigned', 8],
      ['timeIn', 6.5],
      ['timeOut', 6.5],
      ['signature', 15],
    ],
  },
} as const satisfies Record<string, SheetSpec>;

/** The rows a printed sheet has room for. */
export const SHEET_ROWS = 12;

/** A finished file's bytes. */
export async function finish(doc: PDFKit.PDFDocument): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on('end', resolve));
  doc.end();
  await done;
  return new Uint8Array(Buffer.concat(chunks));
}

function newDoc(title: string, layout: 'portrait' | 'landscape'): PDFKit.PDFDocument {
  return new PDFDocument({
    size: 'LETTER',
    layout,
    margin: 36,
    // Nothing that changes between builds: the same source gives the same bytes.
    info: {
      Title: title,
      Author: 'Entrisa',
      Producer: 'Entrisa',
      Creator: 'Entrisa',
      CreationDate: FILES_DATE,
    },
    lang: 'en-US',
    displayTitle: true,
  });
}

/** "Free template from Entrisa. entrisa.com", small, at the foot of the page. */
function footer(doc: PDFKit.PDFDocument): void {
  const y = doc.page.height - 30;
  // Below the bottom margin: without this pdfkit would start a new page for it.
  const margin = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor(MUTED)
    .text(FILE_TEXT.footer.en, 36, y, {
      width: doc.page.width - 72,
      align: 'center',
      lineBreak: false,
    });
  doc.page.margins.bottom = margin;
}

/**
 * A sign-in sheet's table: a shaded header row, each heading drawn by
 * `heading`, then SHEET_ROWS writing rows to `footY`. Widths are relative.
 * Shared by the free tools' sheets and a site's own (exports/paper-sheet.ts).
 */
export function sheetTable(
  doc: PDFKit.PDFDocument,
  {
    left,
    width,
    widths: relative,
    footY,
    top = 72,
    headerHeight = 40,
    heading,
  }: {
    left: number;
    width: number;
    widths: readonly number[];
    footY: number;
    top?: number;
    headerHeight?: number;
    heading: (i: number, x: number, w: number, top: number, headerHeight: number) => void;
  },
): void {
  const total = relative.reduce((sum, w) => sum + w, 0);
  const widths = relative.map((w) => (w / total) * width);
  const rowHeight = (footY - top - headerHeight) / SHEET_ROWS;
  doc.rect(left, top, width, headerHeight).fill('#e6e6e6');
  doc.font('Helvetica-Bold').fontSize(9).fillColor(INK);
  let x = left;
  widths.forEach((w, i) => {
    heading(i, x, w, top, headerHeight);
    x += w;
  });
  doc.strokeColor(RULE).lineWidth(0.75);
  const bottom = top + headerHeight + rowHeight * SHEET_ROWS;
  for (let r = 0; r <= SHEET_ROWS; r++) {
    const y = top + headerHeight + r * rowHeight;
    doc
      .moveTo(left, y)
      .lineTo(left + width, y)
      .stroke();
  }
  doc
    .moveTo(left, top)
    .lineTo(left + width, top)
    .stroke();
  x = left;
  for (let i = 0; i <= widths.length; i++) {
    doc.moveTo(x, top).lineTo(x, bottom).stroke();
    x += widths[i] ?? 0;
  }
}

/** One sign-in sheet: title, a line for the site, the table, the footer. */
export async function sheetPdf(spec: SheetSpec): Promise<Uint8Array> {
  const doc = newDoc(FILE_TEXT[spec.title].en, 'landscape');
  const left = 36;
  const width = doc.page.width - 72;
  doc.font('Helvetica-Bold').fontSize(18).fillColor(INK).text(FILE_TEXT[spec.title].en, left, 28);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(MUTED)
    .text(FILE_TEXT.sheetInstruction.en, left, 52, { width, lineBreak: false });
  // The site's name and the sheet's number, written by hand.
  const lineY = 32;
  doc.font('Helvetica').fontSize(10);
  const site = FILE_TEXT.siteLine.en;
  const page = FILE_TEXT.pageLine.en;
  const siteX = left + width - 400;
  doc.text(site, siteX, lineY, { lineBreak: false });
  doc
    .moveTo(siteX + doc.widthOfString(site) + 4, lineY + 11)
    .lineTo(siteX + 250, lineY + 11)
    .strokeColor(RULE)
    .lineWidth(0.75)
    .stroke();
  const pageX = siteX + 270;
  doc.text(page, pageX, lineY, { lineBreak: false });
  doc
    .moveTo(pageX + doc.widthOfString(page) + 4, lineY + 11)
    .lineTo(left + width, lineY + 11)
    .stroke();

  // The table: a header row whose headings wrap, then SHEET_ROWS writing rows.
  sheetTable(doc, {
    left,
    width,
    widths: spec.columns.map(([, w]) => w),
    footY: doc.page.height - 44,
    heading: (i, x, w, top, headerHeight) => {
      const key = spec.columns[i]?.[0];
      if (!key) return;
      const label = COLUMNS[key].en;
      const h = doc.heightOfString(label, { width: w - 8 });
      doc.text(label, x + 4, top + (headerHeight - h) / 2, { width: w - 8 });
    },
  });
  footer(doc);
  return finish(doc);
}

/** Screening questions: a yes/no question with an answer that lets people in. */
export interface ScreeningQuestion {
  key: string;
  label: { en: string; es?: string };
}

/** The food pack's screening questions, once each, in the order the pack asks them. */
export function foodScreeningQuestions(packsDir: string = PACKS_DIR): ScreeningQuestion[] {
  const pack = Pack.parse(JSON.parse(readFileSync(join(packsDir, 'food_plant.json'), 'utf8')));
  const seen = new Map<string, ScreeningQuestion>();
  for (const type of pack.visitorTypes)
    for (const q of type.questions)
      if (q.type === 'yes_no' && q.allowedAnswer !== undefined && !seen.has(q.key))
        seen.set(q.key, { key: q.key, label: q.label });
  return [...seen.values()];
}

/** The boxed note, at the given position; returns the y below it. */
function noteBox(
  doc: PDFKit.PDFDocument,
  lines: readonly string[],
  x: number,
  y: number,
  width: number,
): number {
  const pad = 9;
  doc.font('Helvetica').fontSize(9.5);
  const text = lines.join('\n');
  const h = doc.heightOfString(text, { width: width - 2 * pad, paragraphGap: 2 });
  doc.rect(x, y, width, h + 2 * pad).fillAndStroke(NOTE_FILL, INK);
  doc.fillColor(INK).text(text, x + pad, y + pad, { width: width - 2 * pad, paragraphGap: 2 });
  return y + h + 2 * pad;
}

/** A line to write on, with its label above. */
function field(doc: PDFKit.PDFDocument, label: string, x: number, y: number, width: number): void {
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(label, x, y, { width, lineBreak: false });
  doc
    .moveTo(x, y + 30)
    .lineTo(x + width, y + 30)
    .strokeColor(RULE)
    .lineWidth(0.75)
    .stroke();
}

export async function questionnairePdf(questions: ScreeningQuestion[]): Promise<Uint8Array> {
  const doc = newDoc(FILE_TEXT.questionnaire.en, 'portrait');
  const left = 54;
  const width = doc.page.width - 108;
  doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text(FILE_TEXT.questionnaire.en, left, 50);
  let y = noteBox(doc, [NOTE.en], left, 86, width) + 18;
  const half = (width - 18) / 2;
  field(doc, FILE_TEXT.name.en, left, y, half);
  field(doc, FILE_TEXT.company.en, left + half + 18, y, half);
  y += 46;
  field(doc, FILE_TEXT.date.en, left, y, half);
  y += 56;
  doc
    .font('Helvetica')
    .fontSize(11)
    .fillColor(INK)
    .text(FILE_TEXT.questionnaireIntro.en, left, y, { width });
  y = doc.y + 14;
  const boxes = 120;
  questions.forEach((q, i) => {
    doc.font('Helvetica-Bold').fontSize(12).fillColor(INK);
    const n = `${String(i + 1)}.`;
    doc.text(n, left, y, { lineBreak: false });
    doc.font('Helvetica').fontSize(12);
    doc.text(q.label.en, left + 22, y, { width: width - 22 - boxes - 12, lineGap: 2 });
    const end = doc.y;
    // Two boxes to tick: Yes, No.
    const bx = left + width - boxes;
    for (const [j, word] of [FILE_TEXT.yes.en, FILE_TEXT.no.en].entries()) {
      const cx = bx + j * 62;
      doc.rect(cx, y, 16, 16).strokeColor(INK).lineWidth(1).stroke();
      doc
        .font('Helvetica')
        .fontSize(11)
        .fillColor(INK)
        .text(word, cx + 22, y + 3, { lineBreak: false });
    }
    y = Math.max(end, y + 20) + 18;
  });
  y += 4;
  doc.rect(left, y, width, 4).fill(INK);
  y += 14;
  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor(INK)
    .text(FILE_TEXT.stopLine.en, left, y, { width });
  y = doc.y + 12;
  field(doc, FILE_TEXT.contact.en, left, y, width);
  y += 64;
  field(doc, FILE_TEXT.signature.en, left, y, width);
  footer(doc);
  return finish(doc);
}

/** The free procedure: one source (anySiteProcedure) for the PDF and the .docx. */
export const procedureText = (): string => anySiteProcedure();

/** The procedure template as a 2-page PDF: the note boxed, brackets as written. */
export async function procedurePdf(text: string = procedureText()): Promise<Uint8Array> {
  const doc = newDoc(procedureBlocks(text)[0]?.text ?? 'Procedure', 'portrait');
  const left = 46;
  const width = doc.page.width - 92;
  const bottom = doc.page.height - 44;
  const blocks = procedureBlocks(text);
  const notes = blocks.filter((b) => b.kind === 'note').map((b) => b.text);
  let noteDrawn = false;
  doc.y = 40;
  const ensure = (h: number) => {
    if (doc.y + h > bottom) {
      footer(doc);
      doc.addPage();
      doc.y = 40;
    }
  };
  const SIZE = 9.2;
  const para = { width, lineGap: 0.6, paragraphGap: 0 } as const;
  const draw = (b: Block) => {
    switch (b.kind) {
      case 'title':
        doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(b.text, left, doc.y, para);
        doc.moveDown(0.3);
        return;
      case 'note':
        if (noteDrawn) return;
        noteDrawn = true;
        doc.y = noteBox(doc, notes, left, doc.y, width) + 6;
        return;
      case 'h2':
        ensure(30);
        doc.moveDown(0.35);
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(b.text, left, doc.y, para);
        doc.moveDown(0.15);
        return;
      case 'h3':
        ensure(24);
        doc.moveDown(0.15);
        doc.font('Helvetica-Bold').fontSize(9.2).fillColor(INK).text(b.text, left, doc.y, para);
        doc.moveDown(0.05);
        return;
      case 'bullet':
      case 'number': {
        doc.font('Helvetica').fontSize(SIZE);
        const marker = b.kind === 'bullet' ? '•' : `${String(b.n)}.`;
        const h = doc.heightOfString(b.text, { ...para, width: width - 14 });
        ensure(h);
        doc.font('Helvetica').fontSize(SIZE);
        const y = doc.y;
        doc.fillColor(INK).text(marker, left + 2, y, { lineBreak: false });
        doc.text(b.text, left + 14, y, { ...para, width: width - 14 });
        doc.moveDown(0.2);
        return;
      }
      default: {
        doc.font('Helvetica').fontSize(SIZE);
        ensure(doc.heightOfString(b.text, para));
        doc.font('Helvetica').fontSize(SIZE);
        doc.fillColor(INK).text(b.text, left, doc.y, para);
        doc.moveDown(0.3);
      }
    }
  };
  for (const b of blocks) draw(b);
  footer(doc);
  return finish(doc);
}

/** The same text as a Word file, the note boxed. */
export const procedureWord = (text: string = procedureText()): Uint8Array =>
  procedureDocx(text, { boxedNote: true, mtime: FILES_DATE });

/** Every free file: its name under /tools/, what it is and how it is made. */
export interface ToolFile {
  name: string;
  type: 'pdf' | 'docx';
  /** Pages, for a PDF. */
  pages?: number;
  build: () => Promise<Uint8Array>;
  /** The PNG preview shown on the page, rendered from the PDF. */
  preview?: string;
}

export const TOOL_FILES: readonly ToolFile[] = [
  {
    name: 'entrisa-visitor-sign-in-sheet-v1.pdf',
    type: 'pdf',
    pages: 1,
    build: () => sheetPdf(SHEETS.visitor),
    preview: 'entrisa-visitor-sign-in-sheet-v1.png',
  },
  {
    name: 'entrisa-food-visitor-sign-in-sheet-v1.pdf',
    type: 'pdf',
    pages: 1,
    build: () => sheetPdf(SHEETS.food),
    preview: 'entrisa-food-visitor-sign-in-sheet-v1.png',
  },
  {
    name: 'entrisa-contractor-sign-in-sheet-v1.pdf',
    type: 'pdf',
    pages: 1,
    build: () => sheetPdf(SHEETS.contractor),
    preview: 'entrisa-contractor-sign-in-sheet-v1.png',
  },
  {
    name: 'entrisa-visitor-entry-procedure-template-v1.docx',
    type: 'docx',
    build: () => Promise.resolve(procedureWord()),
  },
  {
    name: 'entrisa-visitor-entry-procedure-template-v1.pdf',
    type: 'pdf',
    pages: 2,
    build: () => procedurePdf(),
    preview: 'entrisa-visitor-entry-procedure-template-v1.png',
  },
  {
    name: 'entrisa-visitor-health-questionnaire-v1.pdf',
    type: 'pdf',
    pages: 1,
    build: () => questionnairePdf(foodScreeningQuestions()),
    preview: 'entrisa-visitor-health-questionnaire-v1.png',
  },
];

/** A file's row, by name; throws on a name that is not one (a typo on a page). */
export function toolFile(name: string): ToolFile {
  const file = TOOL_FILES.find((f) => f.name === name);
  if (!file) throw new Error(`no free tool file named ${name}`);
  return file;
}
