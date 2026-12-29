// The staff screens', account pages' and billing calls: their own module, so the
// visitor check-in's first download does not carry them (as scheduling-api.ts).
import type { ProcedureData } from '@app/shared/procedure';
import type {
  ChatAlertsState,
  ChatConnectPasted,
  ChatConnectResult,
  ChatService,
  ChatTestRequest,
  SlackStart,
  CancelRequest,
  CertificateDetailsInput,
  CertificateReadingResponse,
  CertificateReview,
  LeadsConfig,
  BrandingUpdate,
  AgreementCreate,
  AgreementRevisionCreate,
  AgreementSettings,
  BillingState,
  GuaranteeRefunded,
  GuaranteeRefundRequest,
  GuaranteeState,
  Branding,
  CheckoutRequest,
  EntryPointInfo,
  ExportHistory,
  LoginRequest,
  PackChoice,
  RedirectTo,
  SessionInfo,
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
  VisitorTypeCreate,
  VisitorTypeDuplicated,
  VisitorTypeUpdate,
  FieldLabels,
  PackUpdate,
  PackUpdateApplied,
  PackUpdateApply,
  VisitSummary,
  LateUploadRequest,
  UploadTicket,
  PreviousRecord,
  ReviewAskAnswer,
  ReviewAskState,
  TestimonialAnswer,
  TestimonialAskState,
  SharePromptAnswer,
  SharePromptState,
  WebhookSave,
  WebhookSaved,
  WebhookState,
} from '@app/shared';
import { call, send } from './api.ts';
import { bounded, sendWatched } from './bounded.ts';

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

/** A roll call request, given up once it stops moving or the signal comes back (bounded.ts). */
const rollCallRequest = <T>(method: 'GET' | 'POST', path: string, json?: unknown) =>
  bounded((watch) => sendWatched<T>(method, path, json, watch));

export const staffApi = {
  packs: () => call<PackChoice[]>('GET', '/api/packs'),
  leadsConfig: () => call<LeadsConfig>('GET', '/api/leads/config'),
  signUp: (request: SignUpRequest) => call<{ sent: true }>('POST', '/api/signup', request),
  /** Whether a ?ref= code is a site's (decision 0098): yes or no. */
  referralCheck: (code: string) =>
    call<{ valid: boolean }>('GET', `/api/referrals/check?code=${encodeURIComponent(code)}`),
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
  /** A late certificate, read while its date is filled in (decision 0109). */
  lateCertificateReading: (visitId: string, kind: string, data: string) =>
    call<CertificateReadingResponse>(
      'POST',
      `/api/staff/visits/${encodeURIComponent(visitId)}/documents/${encodeURIComponent(kind)}/reading`,
      { data },
    ),
  /** A certificate's reading and its latest check (decision 0109). */
  certificateReview: (documentId: string) =>
    call<CertificateReview>(
      'GET',
      `/api/staff/documents/${encodeURIComponent(documentId)}/reading`,
    ),
  confirmCertificate: (documentId: string, details: CertificateDetailsInput) =>
    call<CertificateReview>(
      'POST',
      `/api/staff/documents/${encodeURIComponent(documentId)}/reading`,
      details,
    ),
  signOutVisit: (id: string) =>
    call<VisitDetail>('POST', `/api/staff/visits/${encodeURIComponent(id)}/sign-out`, {}),
  rollCalls: () => call<RollCallSummary[]>('GET', '/api/staff/roll-calls'),
  // The roll call's own requests are never waited for without end (decision
  // 0122): one with no answer, in a parking lot with one bar, is given up and
  // sent again, never left holding back every later tap. Each is safe to send
  // twice: the start carries the phone's id, a mark is the same mark again,
  // and a finished roll call is answered as it stands.
  currentRollCall: () => rollCallRequest<RollCall | null>('GET', '/api/staff/roll-calls/current'),
  startRollCall: (start: RollCallStart) =>
    rollCallRequest<RollCall>('POST', '/api/staff/roll-calls', start),
  /** A roll call by the id this phone holds: the one it joined, if it joined another. */
  rollCall: (id: string) =>
    rollCallRequest<RollCall>('GET', `/api/staff/roll-calls/${encodeURIComponent(id)}`),
  markRollCall: (id: string, mark: RollCallMark) =>
    rollCallRequest<RollCall>(
      'POST',
      `/api/staff/roll-calls/${encodeURIComponent(id)}/marks`,
      mark,
    ),
  finishRollCall: (id: string) =>
    rollCallRequest<RollCall>('POST', `/api/staff/roll-calls/${encodeURIComponent(id)}/finish`),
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
  // The owner's testimonial prompt (decision 0103).
  testimonialAsk: () => call<TestimonialAskState>('GET', '/api/testimonial-ask'),
  answerTestimonialAsk: (answer: TestimonialAnswer) =>
    call<{ recorded: boolean }>('POST', '/api/testimonial-ask', answer),
  // "Tell another plant manager" on On site (decision 0100).
  sharePrompt: () => call<SharePromptState>('GET', '/api/staff/share-prompt'),
  answerSharePrompt: (answer: SharePromptAnswer) =>
    call<{ recorded: boolean }>('POST', '/api/staff/share-prompt', answer),
  uploadLogo: (file: Blob) => send<Branding>('PUT', '/api/staff/logo', { file }),
  // Records from the site's previous system (decision 0060).
  previousRecords: () => call<PreviousRecord[]>('GET', '/api/staff/previous-records'),
  // The sign-in webhook (decision 0077).
  webhook: () => call<WebhookState>('GET', '/api/staff/webhook'),
  saveWebhook: (input: WebhookSave) => call<WebhookSaved>('POST', '/api/staff/webhook', input),
  removeWebhook: () => call<WebhookState>('DELETE', '/api/staff/webhook'),
  // Chat host alerts (decision 0113).
  chatAlerts: () => call<ChatAlertsState>('GET', '/api/staff/chat-alerts'),
  connectChat: (input: ChatConnectPasted) =>
    call<ChatConnectResult>('POST', '/api/staff/chat-alerts', input),
  disconnectChat: (service: ChatService) =>
    call<ChatAlertsState>('DELETE', `/api/staff/chat-alerts/${service}`),
  testChat: (service: ChatService, input: ChatTestRequest) =>
    call<ChatAlertsState>('POST', `/api/staff/chat-alerts/${service}/test`, input),
  startSlack: () => call<SlackStart>('POST', '/api/staff/chat-alerts/slack/start'),
  deletePreviousRecord: (id: string) =>
    call<PreviousRecord[]>('DELETE', `/api/staff/previous-records/${encodeURIComponent(id)}`),
  previousRecordUrl: (id: string) => `/api/staff/previous-records/${encodeURIComponent(id)}`,
  removeLogo: () => send<Branding>('DELETE', '/api/staff/logo', undefined),
  saveBranding: (update: BrandingUpdate) => call<Branding>('PUT', '/api/staff/branding', update),
  agreementSettings: (id: string, input: AgreementSettings) =>
    call<SiteContent>('PUT', `/api/staff/agreements/${encodeURIComponent(id)}`, input),
};
