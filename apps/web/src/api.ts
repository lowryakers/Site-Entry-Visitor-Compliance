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
  GuaranteeRefunded,
  GuaranteeRefundRequest,
  GuaranteeState,
  Branding,
  CheckoutRequest,
  EntryConfig,
  EntryPointInfo,
  ErrorCode,
  ExportHistory,
  ErrorResponse,
  LoginRequest,
  PackChoice,
  RedirectTo,
  SessionInfo,
  ScreeningRequest,
  ScreeningResponse,
  SignInRequest,
  SignInResponse,
  SignUpRequest,
  HostInput,
  RollCall,
  RollCallMark,
  RollCallStart,
  RollCallSummary,
  SiteContent,
  TeamInvite,
  TeamMember,
  TeamRoleChange,
  SiteSettings,
  VisitDetail,
  VisitLogQuery,
  RefusalQuery,
  RefusedSignIn,
  VisitPass,
  VisitorTypeCreate,
  VisitorTypeDuplicated,
  VisitorTypeUpdate,
  FieldLabels,
  PackUpdate,
  PackUpdateApplied,
  PackUpdateApply,
  VisitSummary,
  ReturningRequest,
  ReturningResponse,
  BookingPrefill,
  EntryUploadRequest,
  LateUploadRequest,
  UploadTicket,
  PreviousRecord,
  ReviewAskAnswer,
  ReviewAskState,
  WebhookSave,
  WebhookSaved,
  WebhookState,
} from '@app/shared';

export class ApiError extends Error {
  override name = 'ApiError';
  readonly status: number;
  /** 'network' when the request never got an answer. */
  readonly code: ErrorCode | 'network';
  /** too_many_uploads: whether the visitor may go on without the file (decision 0048). */
  readonly canContinue: boolean | undefined;
  /** Seconds the server asked to wait (Retry-After), when it said. */
  readonly retryAfter: number | undefined;

  constructor(
    status: number,
    code: ErrorCode | 'network',
    message: string,
    canContinue?: boolean,
    retryAfter?: number,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.canContinue = canContinue;
    this.retryAfter = retryAfter;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** A JSON body, or a file sent as the raw body with its own type. */
type Body = { json: unknown } | { file: Blob } | undefined;

export async function call<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return send<T>(method, path, body === undefined ? undefined : { json: body });
}

export async function send<T>(method: Method, path: string, body: Body): Promise<T> {
  return answer<T>(
    fetch(path, {
      method,
      ...(body && 'json' in body
        ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body.json) }
        : body && 'file' in body
          ? { headers: { 'content-type': body.file.type }, body: body.file }
          : {}),
    }),
  );
}

let lastError: string | null = null;
/** The id of the last error the API answered with: Help sends it (decision 0085). */
export const lastErrorId = () => lastError;

/** A response read as the API's JSON, or its error as an ApiError. */
async function answer<T>(response: Promise<Response>): Promise<T> {
  let res: Response;
  try {
    res = await response;
  } catch {
    throw new ApiError(0, 'network', 'No connection');
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (json as Partial<ErrorResponse> | null)?.error;
    lastError = error?.id ?? lastError;
    const wait = Number(res.headers.get('retry-after'));
    throw new ApiError(
      res.status,
      error?.code ?? 'internal',
      error?.message ?? res.statusText,
      error?.canContinue,
      Number.isFinite(wait) && wait > 0 ? wait : undefined,
    );
  }
  return json as T;
}

const entry = (token: string) => `/api/entry/${encodeURIComponent(token)}`;

const query = (q: VisitLogQuery | RefusalQuery) => {
  const params = new URLSearchParams();
  if (q.q) params.set('q', q.q);
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  if ('show' in q && q.show) params.set('show', q.show);
  if (typeof q.limit === 'number') params.set('limit', String(q.limit));
  const text = params.toString();
  return text ? `?${text}` : '';
};

const enc = encodeURIComponent;

export const api = {
  // ── Appointment scheduling (decision 0047) ──
  bookingPrefill: (entryToken: string, bookingToken: string) =>
    call<BookingPrefill>('GET', `${entry(entryToken)}/bookings/${enc(bookingToken)}`),

  entryConfig: (token: string) => {
    // The request public/entry-early-v1.js started while the app downloaded,
    // taken once (decision 0072). A retry asks again.
    const early = (window as { __entryConfig?: { token: string; response: Promise<Response> } })
      .__entryConfig;
    if (early?.token === encodeURIComponent(token)) {
      delete (window as { __entryConfig?: unknown }).__entryConfig;
      return answer<EntryConfig>(early.response);
    }
    return call<EntryConfig>('GET', entry(token));
  },
  signIn: (token: string, request: SignInRequest) =>
    call<SignInResponse>('POST', `${entry(token)}/visits`, request),
  /** The screening answers, as the visitor continues from them (decision 0091). */
  screening: (token: string, request: ScreeningRequest) =>
    call<ScreeningResponse>('POST', `${entry(token)}/screening`, request),
  // Files straight to the private file store (decision 0058).
  entryUpload: (token: string, request: EntryUploadRequest) =>
    call<UploadTicket>('POST', `${entry(token)}/uploads`, request),
  /** After sign-in: a pending document's retry from the visitor's own pass (decision 0058). */
  passUploadRetry: (token: string, passToken: string, uploadId: string) =>
    call<UploadTicket>(
      'POST',
      `${entry(token)}/passes/${encodeURIComponent(passToken)}/uploads/retry`,
      { uploadId },
    ),
  entryUploadRetry: (token: string, uploadId: string) =>
    call<UploadTicket>('POST', `${entry(token)}/uploads/retry`, { uploadId }),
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
  /** Sign-ins stopped at the gate: who and when, never why (decision 0076). */
  refusals: (q: RefusalQuery) => call<RefusedSignIn[]>('GET', `/api/staff/refusals${query(q)}`),
  visit: (id: string) => call<VisitDetail>('GET', `/api/staff/visits/${encodeURIComponent(id)}`),
  /** A file the visitor sent after signing in, attached by an owner or admin (decision 0045). */
  addLateDocument: (visitId: string, kind: string, expiresOn: string, file: Blob) =>
    send<VisitDetail>(
      'POST',
      `/api/staff/visits/${encodeURIComponent(visitId)}/documents/${encodeURIComponent(kind)}?expiresOn=${encodeURIComponent(expiresOn)}`,
      { file },
    ),
  /** The same, sent to the private file store first (decision 0058). */
  lateUpload: (visitId: string, kind: string, request: LateUploadRequest) =>
    call<UploadTicket>(
      'POST',
      `/api/staff/visits/${encodeURIComponent(visitId)}/documents/${encodeURIComponent(kind)}/uploads`,
      request,
    ),
  lateUploadRetry: (visitId: string, kind: string, uploadId: string) =>
    call<UploadTicket>(
      'POST',
      `/api/staff/visits/${encodeURIComponent(visitId)}/documents/${encodeURIComponent(kind)}/uploads/retry`,
      { uploadId },
    ),
  attachLateDocument: (visitId: string, kind: string, expiresOn: string, uploadId: string) =>
    call<VisitDetail>(
      'POST',
      `/api/staff/visits/${encodeURIComponent(visitId)}/documents/${encodeURIComponent(kind)}?expiresOn=${encodeURIComponent(expiresOn)}`,
      { uploadId },
    ),
  signOutVisit: (id: string) =>
    call<VisitDetail>('POST', `/api/staff/visits/${encodeURIComponent(id)}/sign-out`, {}),
  rollCalls: () => call<RollCallSummary[]>('GET', '/api/staff/roll-calls'),
  currentRollCall: () => call<RollCall | null>('GET', '/api/staff/roll-calls/current'),
  startRollCall: (start: RollCallStart) => call<RollCall>('POST', '/api/staff/roll-calls', start),
  /** A roll call by the id this phone holds: the one it joined, if it joined another. */
  rollCall: (id: string) =>
    call<RollCall>('GET', `/api/staff/roll-calls/${encodeURIComponent(id)}`),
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
  duplicateVisitorType: (id: string) =>
    call<VisitorTypeDuplicated>(
      'POST',
      `/api/staff/visitor-types/${encodeURIComponent(id)}/duplicate`,
      {},
    ),
  updateFieldLabels: (labels: FieldLabels) =>
    call<SiteContent>('PUT', '/api/staff/field-labels', labels),
  packUpdate: () => call<PackUpdate>('GET', '/api/staff/pack-update'),
  applyPackUpdate: (request: PackUpdateApply) =>
    call<PackUpdateApplied>('POST', '/api/staff/pack-update', request),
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
  // "Download everything now" on the cancel page (decision 0069).
  exportHistory: () => call<ExportHistory>('GET', '/api/staff/exports/history'),
  billingResume: () => call<{ resumed: true }>('POST', '/api/billing/resume', {}),
  // The 60-day full refund (decision 0080): the server works out the amount and the window.
  billingGuarantee: () => call<GuaranteeState>('GET', '/api/billing/guarantee'),
  billingRefund: (request: GuaranteeRefundRequest) =>
    call<GuaranteeRefunded>('POST', '/api/billing/guarantee/refund', request),
  // The owner's G2 review banner (decision 0064).
  reviewAsk: () => call<ReviewAskState>('GET', '/api/review-ask'),
  answerReviewAsk: (answer: ReviewAskAnswer) =>
    call<{ recorded: boolean }>('POST', '/api/review-ask', answer),
  uploadLogo: (file: Blob) => send<Branding>('PUT', '/api/staff/logo', { file }),
  // Records from the site's previous system (decision 0060).
  previousRecords: () => call<PreviousRecord[]>('GET', '/api/staff/previous-records'),
  // The sign-in webhook (decision 0077).
  webhook: () => call<WebhookState>('GET', '/api/staff/webhook'),
  saveWebhook: (input: WebhookSave) => call<WebhookSaved>('POST', '/api/staff/webhook', input),
  removeWebhook: () => call<WebhookState>('DELETE', '/api/staff/webhook'),
  deletePreviousRecord: (id: string) =>
    call<PreviousRecord[]>('DELETE', `/api/staff/previous-records/${encodeURIComponent(id)}`),
  previousRecordUrl: (id: string) => `/api/staff/previous-records/${encodeURIComponent(id)}`,
  removeLogo: () => send<Branding>('DELETE', '/api/staff/logo', undefined),
  saveBranding: (update: BrandingUpdate) => call<Branding>('PUT', '/api/staff/branding', update),
  agreementSettings: (id: string, input: AgreementSettings) =>
    call<SiteContent>('PUT', `/api/staff/agreements/${encodeURIComponent(id)}`, input),
};
