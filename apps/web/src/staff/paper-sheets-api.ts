// Paper sheets (decision 0087) and reading their names (decision 0110): staff
// screens only, so none of it is in the visitor's initial JavaScript.
import type {
  PaperSheet,
  PaperSheetAdd,
  PaperSheetAdded,
  PaperSheetUploadRequest,
  ScannedRowMatch,
  ScannedRowsConfirm,
  SheetReadingResult,
  SheetScan,
  UploadTicket,
} from '@app/shared';
import { call } from '../api.ts';

const sheetPath = (id: string) => `/api/staff/paper-sheets/${encodeURIComponent(id)}`;

export const paperSheetsApi = {
  list: () => call<PaperSheet[]>('GET', '/api/staff/paper-sheets'),
  /** With the bucket on: where to send the file. */
  upload: (request: PaperSheetUploadRequest) =>
    call<UploadTicket>('POST', '/api/staff/paper-sheets/uploads', request),
  /**
   * The sheet: its details, and the upload id or (no bucket) the file itself.
   * Sent again with the same clientId, the answer is the sheet already
   * recorded (decision 0126).
   */
  add: (sheet: PaperSheetAdd) => call<PaperSheetAdded>('POST', '/api/staff/paper-sheets', sheet),
  fileUrl: sheetPath,
  /** The sheet shown beside its rows. */
  viewUrl: (id: string) => `${sheetPath(id)}/view`,
  /** Read the names with AI; "manual" when there is nothing to check. */
  read: (id: string) => call<SheetReadingResult>('POST', `${sheetPath(id)}/reading`),
  scan: (id: string) => call<SheetScan>('GET', `${sheetPath(id)}/scan`),
  confirm: (id: string, body: ScannedRowsConfirm) =>
    call<SheetScan>('POST', `${sheetPath(id)}/rows`, body),
  search: (q: string) =>
    call<ScannedRowMatch[]>(
      'GET',
      `/api/staff/paper-sheets/search?${new URLSearchParams({ q }).toString()}`,
    ),
};
