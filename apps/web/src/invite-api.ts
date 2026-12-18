// Pre-registration invites' calls (decision 0088): the invite page, the
// gate's check from "Welcome back", and the staff screen. Their own module, so
// the visitor check-in's first download does not carry them.
import type {
  EntryUploadRequest,
  InviteCheckRequest,
  InviteCheckResponse,
  InviteCreateRequest,
  InviteList,
  InvitePage,
  InviteSubmitRequest,
  InviteSubmitResponse,
  InviteSummary,
  SafetyVideoWatchResponse,
  UploadTicket,
} from '@app/shared';
import { call } from './api.ts';

const enc = encodeURIComponent;
const invite = (token: string) => `/api/invites/${enc(token)}`;

export const inviteApi = {
  page: (token: string) => call<InvitePage>('GET', invite(token)),
  submit: (token: string, request: InviteSubmitRequest) =>
    call<InviteSubmitResponse>('POST', invite(token), request),
  upload: (token: string, request: EntryUploadRequest) =>
    call<UploadTicket>('POST', `${invite(token)}/uploads`, request),
  uploadRetry: (token: string, uploadId: string) =>
    call<UploadTicket>('POST', `${invite(token)}/uploads/retry`, { uploadId }),
  /** The site's safety video, played to the end on the invite page (decision 0089). */
  videoWatched: (token: string, videoId: string) =>
    call<SafetyVideoWatchResponse>('POST', `${invite(token)}/safety-video/watched`, { videoId }),
  /** From "Welcome back" at the gate: is this phone's invite for this site, and what does it cover? */
  check: (entryToken: string, request: InviteCheckRequest) =>
    call<InviteCheckResponse>('POST', `/api/entry/${enc(entryToken)}/invite`, request),
  list: () => call<InviteList>('GET', '/api/staff/invites'),
  create: (request: InviteCreateRequest) =>
    call<InviteSummary>('POST', '/api/staff/invites', request),
  cancel: (id: string) => call<InviteSummary>('POST', `/api/staff/invites/${enc(id)}/cancel`, {}),
};
