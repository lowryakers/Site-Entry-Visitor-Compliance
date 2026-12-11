// The web app's only door to the API. Shapes come from @app/shared as types;
// the API validates everything it receives.
import type { ProcedureData } from '@app/shared/procedure';
import type {
  CancelRequest,
  LeadsConfig,
  BrandingUpdate,
  EntryDocument,
  AgreementCreate,
  AgreementRevisionCreate,
  AgreementSettings,
  BillingState,
  Branding,
  CheckoutRequest,
  EntryConfig,
  EntryPointInfo,
  ErrorCode,
  ErrorResponse,
  LoginRequest,
  PackChoice,
  RedirectTo,
  SessionInfo,
  SignInRequest,
  SignInResponse,
  SignUpRequest,
  HostInput,
  RollCall,
  RollCallMark,
  RollCallSummary,
  SiteContent,
  TeamInvite,
  TeamMember,
  TeamRoleChange,
  SiteSettings,
  VisitDetail,
  VisitLogQuery,
  VisitPass,
  VisitorTypeCreate,
  VisitorTypeUpdate,
  VisitSummary,
  ReturningRequest,
  ReturningResponse,
  BookingPage,
  BookingPrefill,
  BookRequest,
  BookResult,
  DetailsUpdate,
  DetailsView,
  ManageView,
  ScheduleAction,
  ScheduleDay,
  ScheduleSettings,
  ScheduleSettingsUpdate,
  SlotDays,
} from '@app/shared';

export class ApiError extends Error {
  override name = 'ApiError';
  readonly status: number;
  /** 'network' when the request never got an answer. */
  readonly code: ErrorCode | 'network';

  constructor(status: number, code: ErrorCode | 'network', message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** A JSON body, or a file sent as the raw body with its own type. */
type Body = { json: unknown } | { file: Blob } | undefined;

async function call<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return send<T>(method, path, body === undefined ? undefined : { json: body });
}

async function send<T>(method: Method, path: string, body: Body): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body && 'json' in body
        ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body.json) }
        : body && 'file' in body
          ? { headers: { 'content-type': body.file.type }, body: body.file }
          : {}),
    });
  } catch {
    throw new ApiError(0, 'network', 'No connection');
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (json as Partial<ErrorResponse> | null)?.error;
    throw new ApiError(res.status, error?.code ?? 'internal', error?.message ?? res.statusText);
  }
  return json as T;
}

const entry = (token: string) => `/api/entry/${encodeURIComponent(token)}`;

const query = (q: VisitLogQuery) => {
  const params = new URLSearchParams();
  if (q.q) params.set('q', q.q);
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  if (typeof q.limit === 'number') params.set('limit', String(q.limit));
  const text = params.toString();
  return text ? `?${text}` : '';
};

const enc = encodeURIComponent;
const bookPage = (token: string) => `/api/book/${enc(token)}`;
const manage = (token: string) => `/api/bookings/manage/${enc(token)}`;
const details = (token: string) => `/api/bookings/details/${enc(token)}`;

export const api = {
  // ── Appointment scheduling (decision 0047) ──
  bookingPage: (token: string) => call<BookingPage>('GET', bookPage(token)),
  bookingSlots: (token: string, kind: string) =>
    call<SlotDays>('GET', `${bookPage(token)}/slots?kind=${enc(kind)}`),
  book: (token: string, request: BookRequest) =>
    call<BookResult>('POST', `${bookPage(token)}/bookings`, request),
  manageBooking: (token: string) => call<ManageView>('GET', manage(token)),
  manageSlots: (token: string) => call<SlotDays>('GET', `${manage(token)}/slots`),
  rescheduleBooking: (token: string, startsAt: string) =>
    call<ManageView>('POST', `${manage(token)}/reschedule`, { startsAt }),
  cancelBooking: (token: string) => call<ManageView>('POST', `${manage(token)}/cancel`, {}),
  bookingDetails: (token: string) => call<DetailsView>('GET', details(token)),
  saveBookingDetails: (token: string, update: DetailsUpdate) =>
    call<DetailsView>('PUT', details(token), update),
  uploadBillOfLading: (token: string, file: Blob) =>
    send<DetailsView>('POST', `${details(token)}/bol`, { file }),
  bookingPrefill: (entryToken: string, bookingToken: string) =>
    call<BookingPrefill>('GET', `${entry(entryToken)}/bookings/${enc(bookingToken)}`),
  schedule: (date?: string) =>
    call<ScheduleDay>('GET', `/api/staff/schedule${date ? `?date=${enc(date)}` : ''}`),
  scheduleAction: (id: string, action: ScheduleAction) =>
    call<{ ok: true }>('POST', `/api/staff/schedule/${enc(id)}/${action}`, {}),
  setBookingDoor: (id: string, door: number | null) =>
    call<{ ok: true }>('PUT', `/api/staff/schedule/${enc(id)}/door`, { door }),
  scheduleSettings: () => call<ScheduleSettings>('GET', '/api/staff/schedule/settings'),
  saveScheduleSettings: (update: ScheduleSettingsUpdate) =>
    call<ScheduleSettings>('PUT', '/api/staff/schedule/settings', update),
  newBookingLink: () => call<ScheduleSettings>('POST', '/api/staff/schedule/settings/new-link', {}),

  entryConfig: (token: string) => call<EntryConfig>('GET', entry(token)),
  signIn: (token: string, request: SignInRequest) =>
    call<SignInResponse>('POST', `${entry(token)}/visits`, request),
  returning: (token: string, request: ReturningRequest) =>
    call<ReturningResponse>('POST', `${entry(token)}/returning`, request),
  documentOnFile: (token: string, documentToken: string) =>
    call<EntryDocument>('GET', `${entry(token)}/documents/${encodeURIComponent(documentToken)}`),
  pass: (token: string, passToken: string) =>
    call<VisitPass>('GET', `${entry(token)}/passes/${encodeURIComponent(passToken)}`),
  signOut: (token: string, passToken: string) =>
    call<VisitPass>('POST', `${entry(token)}/passes/${encodeURIComponent(passToken)}/sign-out`),

  packs: () => call<PackChoice[]>('GET', '/api/packs'),
  leadsConfig: () => call<LeadsConfig>('GET', '/api/leads/config'),
  signUp: (request: SignUpRequest) => call<{ sent: true }>('POST', '/api/signup', request),
  requestLogin: (request: LoginRequest) => call<{ sent: true }>('POST', '/api/auth/login', request),
  useLink: (token: string) => call<SessionInfo>('POST', '/api/auth/consume', { token }),
  me: () => call<SessionInfo>('GET', '/api/me'),
  logout: () => call<{ signedOut: true }>('POST', '/api/auth/logout', {}),

  onSite: () => call<VisitSummary[]>('GET', '/api/staff/on-site'),
  visits: (q: VisitLogQuery) => call<VisitSummary[]>('GET', `/api/staff/visits${query(q)}`),
  visit: (id: string) => call<VisitDetail>('GET', `/api/staff/visits/${encodeURIComponent(id)}`),
  /** A file the visitor sent after signing in, attached by an owner or admin (decision 0045). */
  addLateDocument: (visitId: string, kind: string, expiresOn: string, file: Blob) =>
    send<VisitDetail>(
      'POST',
      `/api/staff/visits/${encodeURIComponent(visitId)}/documents/${encodeURIComponent(kind)}?expiresOn=${encodeURIComponent(expiresOn)}`,
      { file },
    ),
  signOutVisit: (id: string) =>
    call<VisitDetail>('POST', `/api/staff/visits/${encodeURIComponent(id)}/sign-out`, {}),
  rollCalls: () => call<RollCallSummary[]>('GET', '/api/staff/roll-calls'),
  currentRollCall: () => call<RollCall | null>('GET', '/api/staff/roll-calls/current'),
  startRollCall: () => call<RollCall>('POST', '/api/staff/roll-calls'),
  markRollCall: (id: string, mark: RollCallMark) =>
    call<RollCall>('POST', `/api/staff/roll-calls/${encodeURIComponent(id)}/marks`, mark),
  finishRollCall: (id: string) =>
    call<RollCall>('POST', `/api/staff/roll-calls/${encodeURIComponent(id)}/finish`),
  entryPoints: () => call<EntryPointInfo[]>('GET', '/api/staff/entry-points'),
  procedure: () => call<ProcedureData>('GET', '/api/staff/procedure'),
  createKioskLink: () => call<EntryPointInfo[]>('POST', '/api/staff/entry-points/kiosk'),

  content: () => call<SiteContent>('GET', '/api/staff/content'),
  createVisitorType: (input: VisitorTypeCreate) =>
    call<SiteContent>('POST', '/api/staff/visitor-types', input),
  team: () => call<TeamMember[]>('GET', '/api/staff/team'),
  invite: (input: TeamInvite) => call<TeamMember[]>('POST', '/api/staff/team', input),
  changeRole: (id: string, input: TeamRoleChange) =>
    call<TeamMember[]>('PUT', `/api/staff/team/${encodeURIComponent(id)}`, input),
  removeMember: (id: string) =>
    call<TeamMember[]>('DELETE', `/api/staff/team/${encodeURIComponent(id)}`),
  addHost: (input: HostInput) => call<SiteContent>('POST', '/api/staff/hosts', input),
  removeHost: (id: string) =>
    call<SiteContent>('DELETE', `/api/staff/hosts/${encodeURIComponent(id)}`),
  updateSettings: (input: SiteSettings) => call<SiteContent>('PUT', '/api/staff/settings', input),
  updateVisitorType: (id: string, input: VisitorTypeUpdate) =>
    call<SiteContent>('PUT', `/api/staff/visitor-types/${encodeURIComponent(id)}`, input),
  createAgreement: (input: AgreementCreate) =>
    call<SiteContent>('POST', '/api/staff/agreements', input),
  reviseAgreement: (id: string, input: AgreementRevisionCreate) =>
    call<SiteContent>('POST', `/api/staff/agreements/${encodeURIComponent(id)}/revisions`, input),
  branding: () => call<Branding>('GET', '/api/staff/branding'),
  billing: () => call<BillingState>('GET', '/api/billing'),
  checkout: (request: CheckoutRequest) =>
    call<RedirectTo>('POST', '/api/billing/checkout', request),
  billingPortal: () => call<RedirectTo>('POST', '/api/billing/portal', {}),
  billingCancel: (request: CancelRequest) =>
    call<RedirectTo>('POST', '/api/billing/portal/cancel', request),
  billingResume: () => call<{ resumed: true }>('POST', '/api/billing/resume', {}),
  uploadLogo: (file: Blob) => send<Branding>('PUT', '/api/staff/logo', { file }),
  removeLogo: () => send<Branding>('DELETE', '/api/staff/logo', undefined),
  saveBranding: (update: BrandingUpdate) => call<Branding>('PUT', '/api/staff/branding', update),
  agreementSettings: (id: string, input: AgreementSettings) =>
    call<SiteContent>('PUT', `/api/staff/agreements/${encodeURIComponent(id)}`, input),
};
