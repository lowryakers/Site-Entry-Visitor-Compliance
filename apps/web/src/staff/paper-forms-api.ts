// Draft a setup from the paper form (decision 0076): staff screens only, so
// none of it is in the visitor's initial JavaScript.
import type { PaperFormDraft, PaperFormUploadRequest, UploadTicket } from '@app/shared';
import { call, send } from '../api.ts';

export const paperFormApi = {
  drafts: () => call<PaperFormDraft[]>('GET', '/api/staff/paper-forms'),
  draft: (id: string) =>
    call<PaperFormDraft>('GET', `/api/staff/paper-forms/${encodeURIComponent(id)}`),
  fromText: (text: string) => call<PaperFormDraft>('POST', '/api/staff/paper-forms', { text }),
  /** No bucket: the photo or PDF is the raw body. */
  fromFile: (file: Blob) =>
    send<PaperFormDraft>('POST', '/api/staff/paper-forms', {
      file: new Blob([file], { type: 'application/octet-stream' }),
    }),
  /** With the bucket on: where to send it, then the upload named. */
  upload: (request: PaperFormUploadRequest) =>
    call<UploadTicket>('POST', '/api/staff/paper-forms/uploads', request),
  fromUpload: (uploadId: string) =>
    call<PaperFormDraft>('POST', '/api/staff/paper-forms', { uploadId }),
  formUrl: (id: string) => `/api/staff/paper-forms/${encodeURIComponent(id)}/form`,
  preview: (id: string, key: string) =>
    call<PaperFormDraft>(
      'POST',
      `/api/staff/paper-forms/${encodeURIComponent(id)}/types/${encodeURIComponent(key)}/preview`,
    ),
  approve: (id: string, key: string) =>
    call<PaperFormDraft>(
      'POST',
      `/api/staff/paper-forms/${encodeURIComponent(id)}/types/${encodeURIComponent(key)}/approve`,
    ),
  discard: (id: string) =>
    call<PaperFormDraft[]>('DELETE', `/api/staff/paper-forms/${encodeURIComponent(id)}`),
};
