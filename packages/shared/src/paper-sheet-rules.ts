// Paper sheets (decision 0086): the rules both the API and the staff screen
// apply. Their own module, so the visitor's JavaScript, which imports rules.ts,
// never carries them.
/** A paper sheet covers at most this many days, first and last included. */
export const PAPER_SHEET_MAX_DAYS = 31;
/** The most names typed from one sheet. */
export const PAPER_SHEET_MAX_NAMES = 100;
/** The longest name typed from a sheet. */
export const PAPER_SHEET_NAME_MAX = 100;

/**
 * The names typed from a sheet, one a line: trimmed, blank lines dropped.
 * The phone and the API read them the same way.
 */
export const paperSheetNames = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((n) => n.trim())
    .filter((n) => n !== '');
