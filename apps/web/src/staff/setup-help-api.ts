// Setup help (decision 0072): staff screens only, so none of it is in the
// visitor's initial JavaScript.
import type {
  ErrorResponse,
  PeopleList,
  PeopleListRequest,
  PreviousRecord,
  SetupForm,
  SetupFormUploadRequest,
  SiteContent,
  TeamMember,
  UploadTicket,
} from '@app/shared';
import { ApiError, call, send } from '../api.ts';

export const setupHelpApi = {
  hostList: (request: PeopleListRequest) =>
    call<{ list: PeopleList; content: SiteContent }>('POST', '/api/staff/hosts/list', request),
  teamList: (request: PeopleListRequest) =>
    call<{ list: PeopleList; team: TeamMember[] }>('POST', '/api/staff/team/list', request),
  inviteHelper: () => call<TeamMember[]>('POST', '/api/staff/team/helper', {}),
  setupForms: () => call<SetupForm[]>('GET', '/api/staff/setup-help/forms'),
  /** No bucket: the form is the raw body. */
  sendSetupForm: (filename: string, file: Blob) =>
    send<SetupForm[]>(
      'POST',
      `/api/staff/setup-help/forms?${new URLSearchParams({ filename }).toString()}`,
      { file: new Blob([file], { type: 'application/octet-stream' }) },
    ),
  /** With the bucket on: where to send it, then the upload named. */
  setupFormUpload: (request: SetupFormUploadRequest) =>
    call<UploadTicket>('POST', '/api/staff/setup-help/forms/uploads', request),
  attachSetupForm: (filename: string, uploadId: string) =>
    call<SetupForm[]>(
      'POST',
      `/api/staff/setup-help/forms?${new URLSearchParams({ filename }).toString()}`,
      { uploadId },
    ),
  setupFormUrl: (id: string) => `/api/staff/setup-help/forms/${encodeURIComponent(id)}`,
  // Records from the site's previous system (decision 0060), several at once.
  /** The same, reporting the bytes sent so far (several files at once show one bar). */
  uploadPreviousRecord: (
    file: File,
    dates: { from: string; to: string } | null,
    onProgress: (sent: number) => void,
  ) =>
    new Promise<PreviousRecord>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(
        'POST',
        `/api/staff/previous-records?${new URLSearchParams({
          filename: file.name,
          ...(dates ? { coveredFrom: dates.from, coveredTo: dates.to } : {}),
        }).toString()}`,
      );
      xhr.setRequestHeader('content-type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => {
        onProgress(e.loaded);
      };
      xhr.onerror = () => {
        reject(new ApiError(0, 'network', 'No connection'));
      };
      xhr.onload = () => {
        let json: unknown = null;
        try {
          json = JSON.parse(xhr.responseText);
        } catch {
          // Not JSON: the status says what happened.
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(json as PreviousRecord);
          return;
        }
        const error = (json as Partial<ErrorResponse> | null)?.error;
        reject(
          new ApiError(xhr.status, error?.code ?? 'internal', error?.message ?? xhr.statusText),
        );
      };
      xhr.send(file);
    }),
};
