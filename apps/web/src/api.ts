// The web app's only door to the API. Shapes come from @app/shared as types;
// the API validates everything it receives. The staff, account and billing
// calls are in staff-api.ts, so a visitor's first download does not carry them.
import type {
  CertificateDetailsInput,
  CertificateDetailsSaved,
  CertificateReadingResponse,
  EntryDocument,
  EntryConfig,
  ErrorCode,
  ErrorResponse,
  ScreeningRequest,
  ScreeningResponse,
  SignInRequest,
  SignInResponse,
  VisitPass,
  ReturningRequest,
  ReturningResponse,
  BookingPrefill,
  EntryUploadRequest,
  UploadTicket,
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

/** `signal`: given up from the caller's side (a send with no answer); it fails as 'network'. */
export async function call<T>(
  method: Method,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return send<T>(method, path, body === undefined ? undefined : { json: body }, signal);
}

export async function send<T>(
  method: Method,
  path: string,
  body: Body,
  signal?: AbortSignal,
): Promise<T> {
  return answer<T>(
    fetch(path, {
      method,
      ...(signal ? { signal } : {}),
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
  /** The certificate chosen, read while the date is filled in (decision 0109). */
  entryCertificateReading: (token: string, data: string) =>
    call<CertificateReadingResponse>('POST', `${entry(token)}/certificate-readings`, { data }),
  /** What the visitor checked, sent as they go on. */
  entryCertificateConfirm: (token: string, readingId: string, details: CertificateDetailsInput) =>
    call<CertificateDetailsSaved>(
      'POST',
      `${entry(token)}/certificate-readings/${encodeURIComponent(readingId)}`,
      details,
    ),
  documentOnFile: (token: string, documentToken: string) =>
    call<EntryDocument>('GET', `${entry(token)}/documents/${encodeURIComponent(documentToken)}`),
  pass: (token: string, passToken: string) =>
    call<VisitPass>('GET', `${entry(token)}/passes/${encodeURIComponent(passToken)}`),
  signOut: (token: string, passToken: string) =>
    call<VisitPass>('POST', `${entry(token)}/passes/${encodeURIComponent(passToken)}/sign-out`),
};
