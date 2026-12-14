import type { ErrorCode } from '@app/shared';

/** An error that means something to the caller: its status, code and message are sent as is. */
export class HttpError extends Error {
  override name = 'HttpError';
  readonly statusCode: number;
  readonly code: ErrorCode;
  /** Extra fields for the error body, as ErrorResponse allows them. */
  readonly extra: { canContinue?: boolean };

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    extra: { canContinue?: boolean } = {},
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (message: string) => new HttpError(400, 'invalid_request', message);
export const notFound = (message = 'Not found') => new HttpError(404, 'not_found', message);
