// The visit log as a spreadsheet: one row per visit, in the site's local time.
import { localize } from '@app/shared/locale';
import type { ExportRecords } from './records.ts';
import {
  answerText,
  documentText,
  sheetTime,
  siteDay,
  statusText,
  translator,
  type ExportLabel,
} from './labels.ts';
import type { Language } from '@app/shared';

const BOM = '\uFEFF';

const COLUMNS: ExportLabel[] = [
  'csv.signedIn',
  'csv.signedOut',
  'csv.status',
  'csv.timezone',
  'csv.firstName',
  'csv.lastName',
  'csv.company',
  'csv.email',
  'csv.phone',
  'csv.type',
  'csv.location',
  'csv.host',
  'csv.language',
  'csv.answers',
  'csv.agreements',
  'csv.documents',
  'csv.id',
  'csv.covered',
];

/**
 * One cell. A value a spreadsheet would run as a formula (=, +, -, @, or a
 * leading tab or return) is prefixed with an apostrophe: visitors type these
 * values, and a visitor's "name" must never execute on a manager's computer.
 */
export function csvCell(value: string | null): string {
  let v = value ?? '';
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function visitsCsv(records: ExportRecords, language: Language): string {
  const t = translator(language);
  const rows = records.visits.map((v) => [
    sheetTime(v.timezone, v.signedInAt),
    v.signedOutAt && v.signedOutMethod !== 'auto' ? sheetTime(v.timezone, v.signedOutAt) : '',
    statusText(t, v),
    v.timezone,
    v.firstName,
    v.lastName,
    v.company,
    v.email,
    v.phone,
    localize(v.visitorTypeName, language),
    v.locationName,
    v.hostName,
    t(`language.${v.language}`),
    v.answers
      .map((a) => `${localize(a.label, language)}: ${answerText(t, language, a)}`)
      .join('; '),
    v.signatures.map((s) => `${s.agreementTitle} (${t('revision', { n: s.revision })})`).join('; '),
    v.documents.map((d) => documentText(t, d, v.timezone)).join('; '),
    v.id,
    v.covered
      .map(
        (c) =>
          `${c.agreementTitle} (${t('revision', { n: c.revision })}), ${t('coveredBy', { date: siteDay(v.timezone, c.signedAt) })}, ${t('coveredRecord', { id: c.signedInVisitId })}`,
      )
      .join('; '),
  ]);
  const lines = [COLUMNS.map((c) => t(c)), ...rows].map((r) => r.map(csvCell).join(','));
  // The byte-order mark makes Excel read the file as UTF-8 (accents, ñ).
  return `${BOM}${lines.join('\r\n')}\r\n`;
}
