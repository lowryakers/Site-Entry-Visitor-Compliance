// The audit packet: a PDF an auditor can read without our software. A cover
// page, each visit with its answers and signatures, then the full wording of
// every agreement signed, each with the fingerprint its signatures carry.
//
// Each visit is laid out as blocks that are measured before they are drawn, so
// a visit that fits on a page is never split across two.
import { SignatureDrawing, type Language, type PreviousRecord } from '@app/shared';
import { localize, SIGNATURE_VIEWBOX } from '@app/shared/locale';
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import { drawEntrisaMark } from './brand-mark.ts';
import type { ExportRecords, ExportSignature, ExportVisit } from './records.ts';
import {
  answerText,
  documentText,
  siteDay,
  siteTime,
  statusText,
  countsText,
  translator,
  type Translate,
} from './labels.ts';

// DejaVu covers Latin, Greek and Cyrillic scripts, so any name a visitor types
// in those prints as typed. (The built-in PDF fonts cannot print most of them.)
export const PDF_FONT = {
  regular: fileURLToPath(new URL('../../assets/fonts/DejaVuSans.ttf', import.meta.url)),
  bold: fileURLToPath(new URL('../../assets/fonts/DejaVuSans-Bold.ttf', import.meta.url)),
};

const INK = '#1a1a1a';
const MUTED = '#595959';
const RULE = '#cccccc';
const MARGIN = 54;
const GUTTER = 18;
/** Entrisa's mark in each page's footer (points), and the room it and its name take. */
const BRAND_MARK = 11;
const BRAND_WIDTH = 60;
const SIGNATURE_WIDTH = 180;
const SIGNATURE_HEIGHT = SIGNATURE_WIDTH * (SIGNATURE_VIEWBOX.height / SIGNATURE_VIEWBOX.width);

interface Style {
  font?: 'regular' | 'bold';
  size?: number;
  color?: string;
}

/** Something drawn at the current position that knows its height before it is drawn. */
interface Block {
  height: () => number;
  draw: () => void;
}

class Packet {
  readonly doc: PDFKit.PDFDocument;
  readonly width: number;

  constructor(doc: PDFKit.PDFDocument) {
    this.doc = doc;
    this.width = doc.page.width - 2 * MARGIN;
  }

  private style(s: Style) {
    return this.doc
      .font(s.font ?? 'regular')
      .fontSize(s.size ?? 10)
      .fillColor(s.color ?? INK);
  }

  measure(value: string, s: Style, width = this.width): number {
    return this.style(s).heightOfString(value, { width });
  }

  /** Text across the full width, at the current position. */
  text(value: string, s: Style = {}): void {
    this.style(s).text(value, MARGIN, this.doc.y, { width: this.width });
  }

  textBlock(value: string, s: Style = {}, after = 0): Block {
    return {
      height: () => this.measure(value, s) + after,
      draw: () => {
        this.text(value, s);
        this.doc.y += after;
      },
    };
  }

  /** Label-over-value pairs, two to a row. */
  fields(pairs: [label: string, value: string][]): Block[] {
    const column = (this.width - GUTTER) / 2;
    const cell = (p: [string, string] | undefined) =>
      p ? this.measure(p[0], { size: 8 }, column) + this.measure(p[1], {}, column) : 0;
    const rows: Block[] = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const row = [pairs[i], pairs[i + 1]];
      const height = () => Math.max(cell(row[0]), cell(row[1])) + 6;
      rows.push({
        height,
        draw: () => {
          const top = this.doc.y;
          const h = height();
          row.forEach((p, n) => {
            if (!p) return;
            const x = MARGIN + n * (column + GUTTER);
            this.style({ size: 8, color: MUTED }).text(p[0], x, top, { width: column });
            this.style({}).text(p[1], x, this.doc.y, { width: column });
          });
          this.doc.x = MARGIN;
          this.doc.y = top + h;
        },
      });
    }
    return rows;
  }

  rule(): Block {
    return {
      height: () => 12,
      draw: () => {
        const y = this.doc.y + 4;
        this.doc
          .moveTo(MARGIN, y)
          .lineTo(MARGIN + this.width, y)
          .lineWidth(0.5)
          .strokeColor(RULE)
          .stroke();
        this.doc.y = y + 8;
      },
    };
  }

  /** Draws blocks, starting a new page first when they fit on one page but not on this one. */
  keepTogether(blocks: Block[]): void {
    const total = blocks.reduce((sum, b) => sum + b.height(), 0);
    const usable = this.doc.page.height - 2 * MARGIN;
    if (total <= usable && this.doc.y + total > this.doc.page.height - MARGIN) this.doc.addPage();
    for (const b of blocks) {
      if (this.doc.y + b.height() > this.doc.page.height - MARGIN) this.doc.addPage();
      b.draw();
    }
  }
}

export async function visitsPdf(
  records: ExportRecords,
  language: Language,
  /** Files from the site's previous system (decision 0060): listed in their own
   * section, never as visits and never in the counts. */
  previousRecords: readonly PreviousRecord[] = [],
): Promise<Buffer> {
  const t = translator(language);
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: MARGIN,
    bufferPages: true,
    info: {
      Title: `${records.organizationName} — ${t('title')} ${records.from} – ${records.to}`,
      Author: records.organizationName,
    },
  });
  doc.registerFont('regular', PDF_FONT.regular);
  doc.registerFont('bold', PDF_FONT.bold);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);
  });
  const p = new Packet(doc);

  // ── Cover ────────────────────────────────────────────────────────────────
  const signatureCount = records.visits.reduce((n, v) => n + v.signatures.length, 0);
  p.text(records.organizationName, { font: 'bold', size: 20 });
  p.text(t('title'), { size: 14, color: MUTED });
  doc.moveDown();
  p.text(t('range', { from: records.from, to: records.to }));
  p.text(countsText(t, language, records.visits.length, signatureCount));
  p.text(
    t('generated', {
      at: siteTime(language, records.timezone, records.generatedAt),
      name: records.generatedBy,
    }),
    { color: MUTED },
  );
  doc.moveDown();
  p.text(t('timesIn'), { size: 9, color: MUTED });
  p.text(t('howToVerify'), { size: 9, color: MUTED });
  if (records.visits.length === 0) {
    doc.moveDown();
    p.text(t('none'));
  }
  doc.moveDown();

  // ── Visits ───────────────────────────────────────────────────────────────
  for (const visit of records.visits) p.keepTogether(visitBlocks(p, visit, language, t));

  // ── Records from the site's previous system (decision 0060) ──────────────
  if (previousRecords.length) {
    doc.addPage();
    p.text(t('previous.title'), { font: 'bold', size: 16 });
    p.text(t('previous.note'));
    doc.moveDown(0.5);
    for (const r of previousRecords) {
      p.keepTogether([
        p.rule(),
        p.textBlock(r.filename, { font: 'bold', size: 12 }),
        p.textBlock(
          r.coveredFrom && r.coveredTo
            ? t('previous.covers', { from: r.coveredFrom, to: r.coveredTo })
            : t('previous.noDates'),
          { size: 10 },
        ),
        p.textBlock(
          t('previous.uploaded', {
            date: siteTime(language, records.timezone, new Date(r.uploadedAt)),
            name: r.uploadedBy,
          }),
          { size: 9, color: MUTED },
        ),
        p.textBlock(`${t('previous.fingerprint')}: ${r.sha256}`, { size: 7, color: MUTED }, 6),
      ]);
    }
  }

  // ── The wording signed ───────────────────────────────────────────────────
  if (records.wordings.length) {
    doc.addPage();
    p.text(t('appendix'), { font: 'bold', size: 16 });
    for (const w of records.wordings) {
      p.keepTogether([
        p.rule(),
        p.textBlock(w.title, { font: 'bold', size: 12 }),
        p.textBlock(`${t('revision', { n: w.revision })} · ${t(`language.${w.language}`)}`, {
          size: 9,
          color: MUTED,
        }),
        p.textBlock(`${t('fingerprint')}: ${w.contentSha256}`, { size: 7, color: MUTED }, 6),
      ]);
      // The wording itself may run for pages; it flows on.
      p.text(w.body);
    }
  }

  // ── Page numbers, once the number of pages is known ──────────────────────
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const line = doc.page.height - MARGIN / 2 - 8;
    // The site's line in the middle, kept clear of Entrisa's small mark and
    // name at the left edge.
    doc
      .font('regular')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        `${records.organizationName} · ${t('title')} · ${t('page', { n: i + 1, total: pages.count })}`,
        MARGIN + BRAND_WIDTH,
        line,
        { width: p.width - 2 * BRAND_WIDTH, align: 'center', lineBreak: false },
      );
    drawEntrisaMark(doc, MARGIN, line - 1.5, BRAND_MARK);
    doc
      .font('regular')
      .fontSize(8)
      .fillColor(MUTED)
      .text('Entrisa', MARGIN + BRAND_MARK + 4, line, { lineBreak: false });
    doc.page.margins.bottom = bottom;
  }

  doc.end();
  return finished;
}

function visitBlocks(p: Packet, visit: ExportVisit, language: Language, t: Translate): Block[] {
  const at = (d: Date) => siteTime(language, visit.timezone, d);
  const signedOut = [
    visit.signedOutAt && visit.signedOutMethod !== 'auto' ? at(visit.signedOutAt) : null,
    statusText(t, visit),
  ]
    .filter(Boolean)
    .join(' · ');
  const details: [string, string][] = [
    [t('signedIn'), at(visit.signedInAt)],
    [t('signedOut'), signedOut],
  ];
  if (visit.hostName) details.push([t('host'), visit.hostName]);
  const contact = [visit.email, visit.phone].filter(Boolean).join(' · ');
  if (contact) details.push([t('contact'), contact]);
  details.push([t('language'), t(`language.${visit.language}`)], [t('visitId'), visit.id]);

  const blocks: Block[] = [
    p.rule(),
    p.textBlock(`${visit.firstName} ${visit.lastName}`, { font: 'bold', size: 13 }),
    p.textBlock(
      [localize(visit.visitorTypeName, language), visit.company, visit.locationName]
        .filter(Boolean)
        .join(' · '),
      { color: MUTED },
      6,
    ),
    ...p.fields(details),
  ];
  if (visit.documents.length) {
    blocks.push(
      p.textBlock(t('documents'), { font: 'bold', size: 11 }, 2),
      ...visit.documents.map((d) =>
        p.textBlock(
          documentText(t, d, visit.timezone),
          d.status === 'current' ? {} : { font: 'bold' },
          4,
        ),
      ),
    );
  }
  if (visit.answers.length) {
    blocks.push(
      p.textBlock(t('answers'), { font: 'bold', size: 11 }, 2),
      ...p.fields(
        visit.answers.map((a) => [localize(a.label, language), answerText(t, language, a)]),
      ),
    );
  }
  if (visit.signatures.length) {
    blocks.push(p.textBlock(t('signatures'), { font: 'bold', size: 11 }, 2));
    for (const s of visit.signatures) blocks.push(signatureBlock(p, s, t, at));
  }
  if (visit.covered.length) {
    // The original signature each was covered by (decision 0035); its wording
    // is printed at the end with the rest, hash checked.
    blocks.push(p.textBlock(t('covered'), { font: 'bold', size: 11 }, 2));
    for (const c of visit.covered) {
      blocks.push(
        p.textBlock(c.agreementTitle, { font: 'bold' }),
        p.textBlock(`${t('revision', { n: c.revision })} · ${t(`language.${c.language}`)}`, {
          size: 9,
          color: MUTED,
        }),
        p.textBlock(c.signedName, { size: 12 }),
        p.textBlock(t('coveredBy', { date: siteDay(visit.timezone, c.signedAt) }), {
          size: 9,
          color: MUTED,
        }),
        // The original signing visit, findable by its record in the spreadsheet.
        p.textBlock(t('coveredRecord', { id: c.signedInVisitId }), { size: 9, color: MUTED }),
        p.textBlock(`${t('fingerprint')}: ${c.contentSha256}`, { size: 7, color: MUTED }, 6),
      );
    }
  }
  return blocks;
}

/** The drawn mark on the left; what was signed, by whom, when and its fingerprint on the right. */
function signatureBlock(
  p: Packet,
  s: ExportSignature,
  t: Translate,
  at: (d: Date) => string,
): Block {
  const x = MARGIN + SIGNATURE_WIDTH + GUTTER;
  const width = p.width - SIGNATURE_WIDTH - GUTTER;
  // Drawn only if it is the shape sign-in accepts; the PDF never interprets anything else.
  const drawn = s.drawing !== null && SignatureDrawing.safeParse(s.drawing).success;
  const lines: [string, Style][] = [
    [s.agreementTitle, { font: 'bold' }],
    [
      `${t('revision', { n: s.revision })} · ${t(`language.${s.language}`)}`,
      { size: 9, color: MUTED },
    ],
    [s.signedName, { size: 12 }],
    [t('signedAt', { at: at(s.signedAt) }), { size: 9, color: MUTED }],
    [`${t('fingerprint')}: ${s.contentSha256}`, { size: 7, color: MUTED }],
  ];
  if (!drawn) lines.splice(2, 0, [t('typedOnly'), { size: 9, color: MUTED }]);
  const textHeight = () => lines.reduce((h, [v, st]) => h + p.measure(v, st, width), 0);
  const height = () => Math.max(textHeight(), drawn ? SIGNATURE_HEIGHT : 0) + 10;
  return {
    height,
    draw: () => {
      const { doc } = p;
      const top = doc.y;
      const h = height();
      if (drawn && s.drawing) {
        doc
          .rect(MARGIN, top, SIGNATURE_WIDTH, SIGNATURE_HEIGHT)
          .lineWidth(0.5)
          .strokeColor(RULE)
          .stroke();
        doc.save();
        doc.translate(MARGIN, top).scale(SIGNATURE_WIDTH / SIGNATURE_VIEWBOX.width);
        doc
          .path(s.drawing)
          .lineWidth(3)
          .lineCap('round')
          .lineJoin('round')
          .strokeColor(INK)
          .stroke();
        doc.restore();
      }
      const textX = drawn ? x : MARGIN;
      const textWidth = drawn ? width : p.width;
      doc.y = top;
      for (const [value, st] of lines)
        doc
          .font(st.font ?? 'regular')
          .fontSize(st.size ?? 10)
          .fillColor(st.color ?? INK)
          .text(value, textX, doc.y, { width: textWidth });
      doc.x = MARGIN;
      doc.y = top + h;
    },
  };
}
