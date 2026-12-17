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
  'csv.recordedOffline',
  'csv.signedOutOffline',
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
    v.recordedOfflineAt ? sheetTime(v.timezone, v.recordedOfflineAt) : '',
    v.signedOutOfflineAt ? sheetTime(v.timezone, v.signedOutOfflineAt) : '',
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

/** The roll calls' spreadsheet's columns: one row per person per roll call. */
export const ROLL_CALL_COLUMNS: ExportLabel[] = [
  'rollCallCsv.started',
  'rollCallCsv.startedBy',
  'rollCallCsv.finished',
  'rollCallCsv.finishedBy',
  'rollCallCsv.accounted',
  'rollCallCsv.total',
  'rollCallCsv.timezone',
  'rollCallCsv.firstName',
  'rollCallCsv.lastName',
  'rollCallCsv.company',
  'rollCallCsv.type',
  'rollCallCsv.markedAt',
  'rollCallCsv.markedBy',
  'rollCallCsv.rollCallId',
  'rollCallCsv.visitId',
];

/**
 * Every roll call in the range (decision 0018), one row per person on its
 * list, with who marked them accounted for and when. A roll call with nobody
 * on the list still has one row, so every roll call held appears.
 */
export function rollCallsCsv(records: ExportRecords, language: Language): string {
  const t = translator(language);
  const zone = records.timezone;
  const rows = records.rollCalls.flatMap((c) => {
    const accounted = c.people.filter((p) => p.accountedAt).length;
    const head = [
      sheetTime(zone, c.startedAt),
      c.startedBy,
      c.finishedAt ? sheetTime(zone, c.finishedAt) : '',
      c.finishedBy,
      String(accounted),
      String(c.people.length),
      zone,
    ];
    if (!c.people.length) return [[...head, '', '', '', '', '', '', c.id, '']];
    return c.people.map((p) => [
      ...head,
      p.firstName,
      p.lastName,
      p.company,
      localize(p.visitorTypeName, language),
      p.accountedAt ? sheetTime(zone, p.accountedAt) : '',
      p.accountedBy,
      c.id,
      p.visitId,
    ]);
  });
  const lines = [ROLL_CALL_COLUMNS.map((c) => t(c)), ...rows].map((r) => r.map(csvCell).join(','));
  return `${BOM}${lines.join('\r\n')}\r\n`;
}
