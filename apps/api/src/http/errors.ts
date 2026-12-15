import type { FastifyError, FastifyInstance, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import Stripe from 'stripe';
import type { ErrorResponse } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { PriceUnavailableError } from '../billing/prices.ts';
import { HttpError } from './http-error.ts';

/**
 * Whether an error came from Stripe's SDK. Its own status (402, 403, …) and
 * message are for the server's log, never the browser: a 401/403 reads as
 * signed out, and the text can carry a masked key.
 */
export function isStripeError(error: unknown): error is Stripe.errors.StripeError {
  if (error instanceof Stripe.errors.StripeError) return true;
  const type = (error as { type?: unknown } | null)?.type;
  return typeof type === 'string' && type.startsWith('Stripe');
}

/** What the browser is told when Stripe refuses or fails, in its language. */
export const BILLING_UNAVAILABLE = {
  en: `We couldn't update your plan right now. Please try again, or write to ${COMPANY.email}.`,
  es: `No pudimos actualizar su plan en este momento. Inténtelo de nuevo o escriba a ${COMPANY.email}.`,
} as const;

/** Spanish when the browser's first language is Spanish, otherwise English. */
const languageOf = (request: FastifyRequest): 'en' | 'es' =>
  /^\s*es\b/i.test(request.headers['accept-language'] ?? '') ? 'es' : 'en';

/**
 * Every error names its request (decision 0085): the id the server's log
 * carries as reqId, so a staff member's Help email leads to the failure.
 */
const withId = (body: ErrorResponse, request: FastifyRequest): ErrorResponse => ({
  error: { ...body.error, id: request.id },
});

/** Every failure leaves the API in the one shape defined in @app/shared. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      // Which fields were refused, never what they held (debug: a 400's cause in a CI log).
      request.log.debug(
        {
          refused: {
            in: error.validationContext,
            issues: error.validation.map((v) => ({ path: v.instancePath, code: v.keyword })),
          },
        },
        'request refused: invalid fields',
      );
      const body: ErrorResponse = { error: { code: 'invalid_request', message: error.message } };
      return reply.code(400).send(withId(body, request));
    }
    if (error instanceof HttpError) {
      const body: ErrorResponse = {
        error: { code: error.code, message: error.message, ...error.extra },
      };
      return reply.code(error.statusCode).send(withId(body, request));
    }
    // No usable price for a new checkout (decision 0067): the resolver has
    // already logged why, at most once a minute, so nothing more is logged here.
    if (error instanceof PriceUnavailableError) {
      const body: ErrorResponse = {
        error: { code: 'billing_unavailable', message: BILLING_UNAVAILABLE[languageOf(request)] },
      };
      return reply.code(502).send(withId(body, request));
    }
    // Before any status-based branch: a Stripe error carries Stripe's own
    // status, which must not reach the browser, and nor must its text.
    if (isStripeError(error)) {
      request.log.error(
        {
          stripe: {
            type: error.type,
            code: error.code,
            requestId: error.requestId,
            statusCode: error.statusCode,
            message: error.message,
          },
        },
        'Stripe request failed',
      );
      const body: ErrorResponse = {
        error: { code: 'billing_unavailable', message: BILLING_UNAVAILABLE[languageOf(request)] },
      };
      return reply.code(502).send(withId(body, request));
    }
    if (error.statusCode === 429) {
      const body: ErrorResponse = {
        error: { code: 'rate_limited', message: 'Too many requests. Wait a moment and try again.' },
      };
      return reply.code(429).send(withId(body, request));
    }
    // A byte range past the end of a file: the static file server's own
    // answer, and the caller's mistake. 416 with the file's length, as HTTP
    // says, never a server error.
    if (error.statusCode === 416) {
      const range = (error as { headers?: Record<string, string> }).headers?.['Content-Range'];
      if (range) void reply.header('content-range', range);
      const body: ErrorResponse = {
        error: { code: 'invalid_request', message: 'Range not satisfiable' },
      };
      return reply.code(416).send(withId(body, request));
    }
    if (error.statusCode === 401) {
      const body: ErrorResponse = { error: { code: 'unauthorized', message: 'Sign in required' } };
      return reply.code(401).send(withId(body, request));
    }
    // Fastify's own refusals of a malformed request (too large, wrong content
    // type, unparseable body) are the caller's mistake, not a server failure.
    // Only Fastify's own (FST_ codes): any other error with a 4xx status falls
    // through to the generic answer, so its message never reaches the browser.
    if (
      error.statusCode &&
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      typeof error.code === 'string' &&
      error.code.startsWith('FST_')
    ) {
      const body: ErrorResponse = { error: { code: 'invalid_request', message: error.message } };
      return reply.code(error.statusCode).send(withId(body, request));
    }
    request.log.error({ err: error }, 'unhandled error');
    const body: ErrorResponse = { error: { code: 'internal', message: 'Something went wrong' } };
    return reply.code(500).send(withId(body, request));
  });

  app.setNotFoundHandler((request, reply) => {
    const body: ErrorResponse = { error: { code: 'not_found', message: 'Not found' } };
    return reply.code(404).send(withId(body, request));
  });
}
