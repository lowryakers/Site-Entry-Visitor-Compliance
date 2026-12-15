// Paper sheets (decision 0086): staff screens only, so none of it is in the
// visitor's initial JavaScript.
import type { PaperSheet, PaperSheetAdd, PaperSheetUploadRequest, UploadTicket } from '@app/shared';
import { call } from '../api.ts';

export const paperSheetsApi = {
  list: () => call<PaperSheet[]>('GET', '/api/staff/paper-sheets'),
  /** With the bucket on: where to send the file. */
  upload: (request: PaperSheetUploadRequest) =>
    call<UploadTicket>('POST', '/api/staff/paper-sheets/uploads', request),
  /** The sheet: its details, and the upload id or (no bucket) the file itself. */
  add: (sheet: PaperSheetAdd) => call<PaperSheet[]>('POST', '/api/staff/paper-sheets', sheet),
  fileUrl: (id: string) => `/api/staff/paper-sheets/${encodeURIComponent(id)}`,
};
