// The free tools' files (decision 0053): every committed file is exactly what
// its source makes, has the pages and words it should, and says nothing the
// site may not say. A file added to TOOL_FILES is checked here without anyone
// extending this test.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import {
  ANY_SITE_NOTE,
  ANY_SITE_PLACEHOLDERS,
  procedureBlocks,
  TEMPLATE,
  templateFields,
} from '@app/shared/procedure';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { SHEETS, TOOL_FILES } from '../../src/site/tools/files.ts';
import { COLUMNS, FILE_TEXT, NOTE } from '../../src/site/tools/text.ts';
import { BANNED } from '../support/banned-phrases.ts';

const TOOLS_DIR = fileURLToPath(new URL('../../../web/public/tools/', import.meta.url));
const PACK = fileURLToPath(new URL('../../../../packs/food_plant.json', import.meta.url));

const committed = (name: string) => new Uint8Array(readFileSync(join(TOOLS_DIR, name)));

async function pdfPages(data: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: data.slice(), useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
  }
  return pages;
}
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const pdfText = async (data: Uint8Array) => flat((await pdfPages(data)).join(' '));
/** The words of a .docx, paragraph by paragraph. */
const docxText = (data: Uint8Array) => {
  const xml = strFromU8(unzipSync(data)['word/document.xml'] ?? new Uint8Array());
  return flat(
    [...xml.matchAll(/<w:p>([\s\S]*?)<\/w:p>/g)]
      .map((p) =>
        [...(p[1] ?? '').matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)]
          .map((m) =>
            (m[1] ?? '')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&quot;/g, '"')
              .replace(/&amp;/g, '&'),
          )
          .join(''),
      )
      .join(' ')
      .replace(/\t/g, ' '),
  );
};
/** Any file's words: a PDF's extracted text, a .docx's paragraphs. */
const fileText = (name: string) =>
  name.endsWith('.pdf') ? pdfText(committed(name)) : Promise.resolve(docxText(committed(name)));

describe('the committed files', () => {
  it('are exactly what make-tool-pdfs.ts makes from their source, and nothing else is in tools/', async () => {
    for (const file of TOOL_FILES) {
      expect(existsSync(join(TOOLS_DIR, file.name)), file.name).toBe(true);
      expect(
        Buffer.from(await file.build()).equals(Buffer.from(committed(file.name))),
        file.name,
      ).toBe(true);
    }
    const expected = TOOL_FILES.flatMap((f) => [f.name, ...(f.preview ? [f.preview] : [])]).sort();
    expect(readdirSync(TOOLS_DIR).sort()).toEqual(expected);
  });

  it('carry a version in their names, as the year-long cache needs', () => {
    for (const file of TOOL_FILES) {
      expect(file.name).toMatch(/^entrisa-[a-z-]+-v\d+\.(pdf|docx)$/);
      if (file.preview) expect(file.preview).toBe(file.name.replace(/\.pdf$/, '.png'));
    }
  });

  it('have the pages they say, with the footer on each', async () => {
    for (const file of TOOL_FILES.filter((f) => f.type === 'pdf')) {
      const pages = await pdfPages(committed(file.name));
      expect(pages.length, file.name).toBe(file.pages);
      for (const page of pages) expect(flat(page), file.name).toContain(FILE_TEXT.footer.en);
    }
  });

  it('say nothing the public site may not say', async () => {
    for (const file of TOOL_FILES) {
      const text = await fileText(file.name);
      expect(text.length, file.name).toBeGreaterThan(100);
      expect(text, file.name).not.toMatch(BANNED);
    }
  });
});

describe('the sign-in sheets', () => {
  const sheets = [
    ['entrisa-visitor-sign-in-sheet-v1.pdf', SHEETS.visitor],
    ['entrisa-food-visitor-sign-in-sheet-v1.pdf', SHEETS.food],
    ['entrisa-contractor-sign-in-sheet-v1.pdf', SHEETS.contractor],
  ] as const;

  it('print every column heading, in order, and their title', async () => {
    for (const [name, spec] of sheets) {
      const text = await pdfText(committed(name));
      expect(text).toContain(FILE_TEXT[spec.title].en);
      let from = 0;
      for (const [key] of spec.columns) {
        const at = text.indexOf(COLUMNS[key].en, from);
        expect(at, `${name}: ${COLUMNS[key].en}`).toBeGreaterThanOrEqual(0);
        from = at;
      }
    }
  });

  it('have the columns the brief asks for', () => {
    const headings = (spec: (typeof sheets)[number][1]) => spec.columns.map(([k]) => COLUMNS[k].en);
    expect(headings(SHEETS.visitor)).toEqual([
      'Date',
      'Name',
      'Company',
      'Visiting',
      'Time in',
      'Signature',
      'Time out',
    ]);
    expect(headings(SHEETS.food)).toEqual(
      expect.arrayContaining([
        ...headings(SHEETS.visitor),
        'Health questions answered (Y/N)',
        'Initials of staff',
      ]),
    );
    expect(headings(SHEETS.contractor)).toEqual([
      'Date',
      'Name',
      'Company',
      'Work / area',
      'Insurance certificate expiry',
      'Rules signed (Y/N)',
      'Time in',
      'Time out',
      'Signature',
    ]);
  });
});

describe('the health questionnaire', () => {
  const NAME = 'entrisa-visitor-health-questionnaire-v1.pdf';

  it('asks the food pack’s screening questions, word for word, and nothing else', async () => {
    // Read straight from the JSON: every yes/no question with an answer that
    // lets people in, once each.
    const pack = JSON.parse(readFileSync(PACK, 'utf8')) as {
      visitorTypes: {
        questions: { key: string; type: string; allowedAnswer?: string; label: { en: string } }[];
      }[];
    };
    const expected = [
      ...new Map(
        pack.visitorTypes
          .flatMap((t) => t.questions)
          .filter((q) => q.type === 'yes_no' && q.allowedAnswer !== undefined)
          .map((q) => [q.key, q.label.en]),
      ).values(),
    ];
    expect(expected.length).toBeGreaterThan(0);
    const text = await pdfText(committed(NAME));
    const asked = [...text.matchAll(/\b(\d+)\. (.+?)(?= Yes No)/g)].map((m) => m[2]);
    expect(asked).toEqual(expected);
  });

  it('has Yes and No boxes, the stop line, the note, and lines for name, date and signature', async () => {
    const text = await pdfText(committed(NAME));
    for (const line of [
      NOTE.en,
      FILE_TEXT.stopLine.en,
      'If you answer yes to any question, do not enter. Tell [contact].',
      FILE_TEXT.name.en,
      FILE_TEXT.date.en,
      FILE_TEXT.signature.en,
    ])
      expect(text).toContain(line);
  });
});

describe('the entry procedure template', () => {
  const PDF = 'entrisa-visitor-entry-procedure-template-v1.pdf';
  const DOCX = 'entrisa-visitor-entry-procedure-template-v1.docx';

  // The shared TEMPLATE, written out here independently of anySiteProcedure:
  // the note in place of its opening note, each {{field}} its [bracket].
  const expected = () => {
    const lines = TEMPLATE.split('\n');
    const notes = lines.filter((l) => l.startsWith('> '));
    const body = lines
      .filter((l) => !l.startsWith('> '))
      .join('\n')
      .replace(/\{\{(\w+)\}\}/g, (_m, f: string) => ANY_SITE_PLACEHOLDERS[f] ?? `{{${f}}}`);
    expect(notes.length).toBeGreaterThan(0);
    const [title, ...rest] = procedureBlocks(body).map((b) =>
      b.kind === 'number'
        ? `${String(b.n)}. ${b.text}`
        : b.kind === 'bullet'
          ? `• ${b.text}`
          : b.text,
    );
    return { title: title ?? '', rest: flat(rest.join(' ')) };
  };

  it('has a placeholder for every field the template uses', () => {
    expect(templateFields().filter((f) => !ANY_SITE_PLACEHOLDERS[f])).toEqual([]);
    for (const value of Object.values(ANY_SITE_PLACEHOLDERS)) expect(value).toMatch(/^\[[^\]]+\]$/);
  });

  it('is the shared TEMPLATE with brackets, in both files, with the note on top', async () => {
    const { title, rest } = expected();
    const note = flat(ANY_SITE_NOTE.join(' '));
    expect(ANY_SITE_NOTE[0]).toBe(NOTE.en);
    const pdf = (await pdfText(committed(PDF))).split(FILE_TEXT.footer.en).join(' ');
    expect(flat(pdf)).toBe(flat(`${title} ${note} ${rest}`));
    const word = docxText(committed(DOCX)).replace(/^•|(?<= )•/g, '•');
    expect(word).toBe(flat(`${title} ${note} ${rest}`));
  });

  it('keeps no merge field, and names no standard (decision 0031), in either file', async () => {
    for (const name of [PDF, DOCX]) {
      const text = await fileText(name);
      expect(text, name).not.toMatch(/\{\{|\}\}/);
      expect(text, name).not.toMatch(/\b(SQF|BRC|BRCGS|FSMA|OSHA|HACCP|GFSI|ISO|FDA|21 CFR)\b/i);
      expect(text, name).not.toMatch(/\b(complian(t|ce with)|certified|guarantee)/i);
    }
  });

  it('boxes the note in the Word file', () => {
    const styles = strFromU8(unzipSync(committed(DOCX))['word/styles.xml'] ?? new Uint8Array());
    const note = /<w:style [^>]*w:styleId="Note">[\s\S]*?<\/w:style>/.exec(styles)?.[0] ?? '';
    for (const side of ['top', 'left', 'bottom', 'right'])
      expect(note).toContain(`<w:${side} w:val="single"`);
  });
});
