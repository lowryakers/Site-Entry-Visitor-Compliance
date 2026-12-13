// Writes the free tools' files (decision 0053) into apps/web/public/tools/,
// and a PNG preview of each PDF's first page beside it.
//
//   node apps/api/scripts/make-tool-pdfs.ts
//
// The files are committed. A test builds them again and compares the bytes, so
// run this after changing their source (text.ts, files.ts, the food pack or the
// procedure TEMPLATE), and give a changed file a new version in its name.
// Previews need pdftoppm (poppler-utils); without it the PDFs are still written.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOL_FILES } from '../src/site/tools/files.ts';

export const TOOLS_DIR = fileURLToPath(new URL('../../web/public/tools/', import.meta.url));

mkdirSync(TOOLS_DIR, { recursive: true });
for (const file of TOOL_FILES) {
  const path = join(TOOLS_DIR, file.name);
  writeFileSync(path, await file.build());
  console.log(`wrote ${file.name}`);
  if (!file.preview) continue;
  try {
    // First page, 900 px on its long side: sharp on a phone, light on the page.
    const stem = join(TOOLS_DIR, file.preview.replace(/\.png$/, ''));
    execFileSync('pdftoppm', [
      '-png',
      '-f',
      '1',
      '-l',
      '1',
      '-singlefile',
      '-scale-to',
      '900',
      path,
      stem,
    ]);
    console.log(`wrote ${file.preview}`);
  } catch (error) {
    console.warn(`no preview for ${file.name} (is pdftoppm installed?): ${String(error)}`);
  }
}
