// Auditor links (decision 0078): the staff's share panel and the auditor's own
// page. Their own module, so the visitor check-in's first download does not
// carry them.
import type {
  AuditorCheck,
  AuditorLinkCreated,
  AuditorLinkRequest,
  AuditorLinks,
  AuditorView,
  AuditorVisits,
} from '@app/shared';
import { call } from './api.ts';

const enc = encodeURIComponent;
const auditor = (token: string) => `/api/auditor/${enc(token)}`;

export const auditorApi = {
  links: () => call<AuditorLinks>('GET', '/api/staff/auditor-links'),
  share: (request: AuditorLinkRequest) =>
    call<AuditorLinkCreated>('POST', '/api/staff/auditor-links', request),
  revoke: (id: string) =>
    call<AuditorLinks>('POST', `/api/staff/auditor-links/${enc(id)}/revoke`, {}),
  view: (token: string) => call<AuditorView>('GET', auditor(token)),
  search: (token: string, q: string) =>
    call<AuditorVisits>('GET', `${auditor(token)}/visits?q=${enc(q)}`),
  check: (token: string) => call<AuditorCheck>('GET', `${auditor(token)}/check`),
  packetHref: (token: string, language: string) =>
    `${auditor(token)}/packet.pdf?language=${enc(language)}`,
};
