// The web app's only door to the API. Shapes come from @app/shared as types;
// the API validates everything it receives.
import type {
  EntryConfig,
  ErrorCode,
  ErrorResponse,
  SignInRequest,
  SignInResponse,
  VisitPass,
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

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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

export const api = {
  entryConfig: (token: string) => call<EntryConfig>('GET', entry(token)),
  signIn: (token: string, request: SignInRequest) =>
    call<SignInResponse>('POST', `${entry(token)}/visits`, request),
  pass: (token: string, passToken: string) =>
    call<VisitPass>('GET', `${entry(token)}/passes/${encodeURIComponent(passToken)}`),
  signOut: (token: string, passToken: string) =>
    call<VisitPass>('POST', `${entry(token)}/passes/${encodeURIComponent(passToken)}/sign-out`),
};
