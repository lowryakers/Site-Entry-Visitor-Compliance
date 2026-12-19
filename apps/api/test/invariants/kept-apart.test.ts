// INVARIANT: what Entrisa did not capture stays apart from what it did
// (decisions 0060, 0087). Records from a previous system and paper sheets are
// never a visit, a roll-call entry, a count, a search result, a webhook or a
// row in the visit exports. Only the files reviewed below may read their
// tables or call the code that lists them; anything else, added now or later,
// fails here until it is reviewed, so no count or export can pick them up
// without someone deciding it should.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../../src', import.meta.url));

/** The tables kept apart. */
const TABLES = [
  'previous_records',
  'paper_sheets',
  // What was read from a sheet and the rows the site confirmed (decision 0110).
  'paper_sheet_readings',
  'paper_sheet_confirmations',
  'paper_sheet_rows',
];
/** The code that owns them: what it exports lists or serves their rows. */
const MODULES = [
  'domain/previous-records.ts',
  'domain/paper-sheets.ts',
  'domain/paper-sheet-scan.ts',
];

/** Each file outside those modules that may touch them, and why. */
const REVIEWED: Record<string, { tables?: true; imports?: string[]; why: string }> = {
  'db/schema.gen.ts': { tables: true, why: 'generated types' },
  'storage/jobs.ts': { tables: true, why: 'their bucket objects are kept, never swept' },
  'exports/history.ts': {
    tables: true,
    why: 'the first day of "Download everything": a date, never a count or a row',
  },
  'routes/previous-records.ts': {
    imports: [
      'deletePreviousRecord',
      'downloadPreviousRecord',
      'listPreviousRecords',
      'uploadPreviousRecord',
    ],
    why: 'its own routes',
  },
  'routes/paper-sheets.ts': {
    imports: [
      'checkSheetDates',
      'homeLocation',
      'listPaperSheets',
      'paperSheetFile',
      'recordPaperSheet',
    ],
    why: 'its own routes',
  },
  'routes/paper-sheet-scan.ts': {
    imports: [
      'confirmRows',
      'parseSheetReply',
      'saveReading',
      'searchScannedRows',
      'SHEET_READING_INSTRUCTION',
      'SHEET_READING_MAX_TOKENS',
      'SHEET_READING_SYSTEM',
      'sheetFile',
      'sheetScan',
    ],
    why: 'its own routes: reading a sheet, confirming its rows, and the search inside Paper sheets alone (decision 0110)',
  },
  'routes/exports.ts': { imports: ['apartForPacket'], why: 'the packet’s own sections' },
  'routes/auditor.ts': { imports: ['apartForPacket'], why: 'the auditor’s packet, the same' },
  'domain/setup-help.ts': { imports: ['cleanFilename'], why: 'a file name, nothing more' },
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

/** What a file imports from the modules that own the tables. */
function importsFromModules(path: string, source: string): string[] {
  const names: string[] = [];
  for (const m of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'([^']+)'/g)) {
    const target = relative(src, resolve(dirname(path), m[2] ?? ''));
    if (!MODULES.includes(target)) continue;
    names.push(
      ...(m[1] ?? '')
        .split(',')
        .map((n) => n.trim().replace(/^type\s+/, ''))
        .filter(Boolean),
    );
  }
  return names.sort();
}

describe('kept apart', () => {
  it('only reviewed files read the tables or list their rows', () => {
    const found: Record<string, { tables: boolean; imports: string[] }> = {};
    for (const path of files(src)) {
      const file = relative(src, path);
      if (MODULES.includes(file)) continue;
      const source = readFileSync(path, 'utf8');
      const tables = TABLES.some((t) => new RegExp(`(?<![a-z_])${t}(?![a-z_])`).test(source));
      const imports = importsFromModules(path, source);
      if (tables || imports.length) found[file] = { tables, imports };
    }
    const reviewed = Object.fromEntries(
      Object.entries(REVIEWED).map(([file, r]) => [
        file,
        { tables: r.tables === true, imports: [...(r.imports ?? [])].sort() },
      ]),
    );
    expect(found).toEqual(reviewed);
  });
});
