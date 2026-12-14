// "Add a list" (decision 0074): hosts or team members from text an owner
// pasted or a CSV file the browser read. The text is data only: it is split
// into cells and each cell is kept as typed. Nothing in it is ever run, and a
// cell that starts with =, +, - or @ is a name like any other (the visit
// spreadsheet already neutralises such cells when it writes them out).
import {
  hasWebAddress,
  PEOPLE_LIST_MAX,
  type Language,
  type PeopleList,
  type PeopleListProblem,
  type PeopleListRow,
} from '@app/shared';
import { z } from 'zod';

const EmailCell = z.string().max(254).pipe(z.email());
const NAME_MAX = 120;

/** Splits text into rows of cells: RFC 4180 quoting, with the delimiter given. */
export function splitCells(text: string, delimiter: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== '')) rows.push({ line: rowLine, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else {
        if (c === '\n') line++;
        cell += c;
      }
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === delimiter) {
      cells.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowLine = line;
    } else cell += c;
  }
  endRow();
  return rows;
}

/** Comma, or the tab a spreadsheet's copy gives, or the semicolon of a Spanish-language Excel. */
export function guessDelimiter(text: string): string {
  const first = text.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const count = (d: string) => first.split(d).length - 1;
  const tabs = count('\t');
  const semis = count(';');
  const commas = count(',');
  if (tabs > 0 && tabs >= commas && tabs >= semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

const fold = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const HEADERS: Record<'name' | 'email' | 'language', readonly string[]> = {
  name: ['name', 'full name', 'nombre', 'nombre completo'],
  email: ['email', 'e-mail', 'email address', 'correo', 'correo electronico'],
  language: ['language', 'lang', 'idioma'],
};

const LANGUAGES: Record<string, Language> = {
  en: 'en',
  english: 'en',
  ingles: 'en',
  es: 'es',
  spanish: 'es',
  espanol: 'es',
};

/** The language a cell names, null for an empty cell, undefined for one not understood. */
export function languageOf(cell: string): Language | null | undefined {
  const v = fold(cell);
  if (v === '') return null;
  return LANGUAGES[v];
}

/**
 * The rows of a list, each checked on its own and against the others. A first
 * row of column names (in English or Spanish) sets the columns' order;
 * without one they are name, email, language.
 */
export function readPeopleList(text: string): { rows: PeopleListRow[]; tooMany: boolean } {
  const clean = text.replace(/^\uFEFF/, '');
  let rows = splitCells(clean, guessDelimiter(clean));
  let columns = { name: 0, email: 1, language: 2 };
  const head = rows[0]?.cells.map(fold);
  if (head?.some((c) => Object.values(HEADERS).some((names) => names.includes(c)))) {
    const at = (k: keyof typeof HEADERS) => head.findIndex((c) => HEADERS[k].includes(c));
    columns = { name: at('name'), email: at('email'), language: at('language') };
    rows = rows.slice(1);
  }
  const cell = (cells: string[], i: number) => (i >= 0 ? (cells[i] ?? '').trim() : '');
  const seen = new Set<string>();
  const out = rows.map(({ line, cells }): PeopleListRow => {
    const name = cell(cells, columns.name);
    const email = cell(cells, columns.email).toLowerCase();
    const language = languageOf(cell(cells, columns.language));
    const problem: PeopleListProblem | null =
      name === ''
        ? 'name_missing'
        : name.length > NAME_MAX
          ? 'name_too_long'
          : hasWebAddress(name)
            ? 'name_has_link'
            : !EmailCell.safeParse(email).success
              ? 'email_invalid'
              : language === undefined
                ? 'language_invalid'
                : seen.has(email)
                  ? 'duplicate_in_list'
                  : null;
    if (problem === null) seen.add(email);
    return { line, name, email, language: language ?? null, problem };
  });
  return { rows: out, tooMany: out.length > PEOPLE_LIST_MAX };
}

/**
 * Checks a list against who is already there, then adds the good rows with
 * `add` (each with its own audit entry, written by `addOne`). A list over the
 * limit adds nothing.
 */
export async function applyPeopleList(
  text: string,
  options: {
    add: boolean;
    defaultLanguage: Language;
    taken: (emails: string[]) => Promise<Set<string>>;
    addOne: (person: { name: string; email: string; language: Language }) => Promise<void>;
  },
): Promise<PeopleList> {
  const { rows, tooMany } = readPeopleList(text);
  const taken = await options.taken(rows.filter((r) => !r.problem).map((r) => r.email));
  for (const r of rows) if (!r.problem && taken.has(r.email)) r.problem = 'already_added';
  let added = 0;
  if (options.add && !tooMany) {
    for (const r of rows) {
      if (r.problem) continue;
      await options.addOne({
        name: r.name,
        email: r.email,
        language: r.language ?? options.defaultLanguage,
      });
      added++;
    }
  }
  return { rows, tooMany, added };
}
