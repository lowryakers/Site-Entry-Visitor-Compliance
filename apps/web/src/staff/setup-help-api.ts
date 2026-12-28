// Setup help (decision 0074): staff screens only, so none of it is in the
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
import { boundedSend, sendBody } from '../bounded.ts';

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
  /**
   * The same, reporting the bytes sent so far (several files at once show one
   * bar). Given up once it stops moving (decision 0125), failing as 'network'.
   * `clientId` is made once per file and sent again with Try again: the server
   * answers a resend from the record it already stored, so it never makes two.
   */
  uploadPreviousRecord: async (
    file: File,
    dates: { from: string; to: string } | null,
    clientId: string,
    onProgress: (sent: number) => void,
  ): Promise<PreviousRecord> => {
    const answer = await boundedSend((watch) =>
      sendBody(
        {
          method: 'POST',
          url: `/api/staff/previous-records?${new URLSearchParams({
            filename: file.name,
            clientId,
            ...(dates ? { coveredFrom: dates.from, coveredTo: dates.to } : {}),
          }).toString()}`,
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
          onProgress,
        },
        watch,
      ),
    ).catch(() => {
      throw new ApiError(0, 'network', 'No connection');
    });
    let json: unknown = null;
    try {
      json = JSON.parse(answer.text);
    } catch {
      // Not JSON: the status says what happened.
    }
    if (answer.status >= 200 && answer.status < 300) return json as PreviousRecord;
    const error = (json as Partial<ErrorResponse> | null)?.error;
    throw new ApiError(answer.status, error?.code ?? 'internal', error?.message ?? 'Not uploaded');
  },
};
