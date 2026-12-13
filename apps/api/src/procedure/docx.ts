// A Word file made by hand: a .docx is a zip of a few XML files, and fflate
// (already installed for the PDF library) zips. No Word library needed for a
// document of headings, paragraphs and lists. Text in [square brackets] is
// highlighted so a plant sees what is left for it to fill in.
import { zipSync, strToU8 } from 'fflate';
import { procedureBlocks, type Block } from '@app/shared/procedure';

const xml = (s: string) =>
  s
    // Characters XML cannot hold at all, then the five it treats as markup.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const run = (text: string, extra = '') =>
  `<w:r>${extra ? `<w:rPr>${extra}</w:rPr>` : ''}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;

/** Runs for one paragraph, with [placeholders] highlighted. */
function runs(text: string, extra = ''): string {
  return text
    .split(/(\[[^\]]*\])/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith('[') ? run(part, `${extra}<w:highlight w:val="yellow"/>`) : run(part, extra),
    )
    .join('');
}

const para = (style: string | null, body: string, indent?: { left: number; hanging: number }) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${
    indent ? `<w:ind w:left="${indent.left}" w:hanging="${indent.hanging}"/>` : ''
  }</w:pPr>${body}</w:p>`;

function block(b: Block): string {
  switch (b.kind) {
    case 'title':
      return para('Title', runs(b.text));
    case 'h2':
      return para('Heading1', runs(b.text));
    case 'h3':
      return para('Heading2', runs(b.text));
    case 'note':
      return para('Note', runs(b.text, '<w:i/>'));
    case 'bullet':
      return para(null, run('•\t') + runs(b.text), { left: 540, hanging: 270 });
    case 'number':
      return para(null, run(`${b.n}.\t`) + runs(b.text), {
        left: 540,
        hanging: 360,
      });
    default:
      return para(null, runs(b.text));
  }
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

const style = (id: string, name: string, rpr: string, ppr = '') =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/>${
    ppr ? `<w:pPr>${ppr}</w:pPr>` : ''
  }<w:rPr>${rpr}</w:rPr></w:style>`;

const NOTE_STYLE = style(
  'Note',
  'Note',
  '<w:color w:val="404040"/>',
  '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="F59E0B"/></w:pBdr><w:ind w:left="200"/>',
);
// The free template's note (decision 0053): a box all round, on grey.
const BOXED_NOTE_STYLE = style(
  'Note',
  'Note',
  '<w:color w:val="1A1A1A"/>',
  '<w:pBdr><w:top w:val="single" w:sz="8" w:space="4" w:color="1A1A1A"/><w:left w:val="single" w:sz="8" w:space="4" w:color="1A1A1A"/><w:bottom w:val="single" w:sz="8" w:space="4" w:color="1A1A1A"/><w:right w:val="single" w:sz="8" w:space="4" w:color="1A1A1A"/><w:between w:val="nil"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F5F5F5"/><w:ind w:left="120" w:right="120"/>',
);

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${NS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${style('Title', 'Title', '<w:b/><w:sz w:val="40"/><w:szCs w:val="40"/>', '<w:spacing w:after="200"/>')}
${style('Heading1', 'heading 1', '<w:b/><w:sz w:val="28"/><w:szCs w:val="28"/>', '<w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/>')}
${style('Heading2', 'heading 2', '<w:b/><w:sz w:val="24"/><w:szCs w:val="24"/>', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/>')}
${NOTE_STYLE}
</w:styles>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

/** The merged procedure text as the bytes of a .docx file. `boxedNote` draws
 * the note in a box (the free template, decision 0053); `mtime` fixes the zip's
 * file times, so the same text gives the same bytes. */
export function procedureDocx(
  merged: string,
  { boxedNote = false, mtime }: { boxedNote?: boolean; mtime?: Date } = {},
): Uint8Array {
  const body = procedureBlocks(merged).map(block).join('');
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = boxedNote ? STYLES.replace(NOTE_STYLE, BOXED_NOTE_STYLE) : STYLES;
  return zipSync(
    {
      '[Content_Types].xml': strToU8(CONTENT_TYPES),
      '_rels/.rels': strToU8(ROOT_RELS),
      'word/document.xml': strToU8(document),
      'word/styles.xml': strToU8(styles),
      'word/_rels/document.xml.rels': strToU8(DOC_RELS),
    },
    mtime ? { mtime } : {},
  );
}
