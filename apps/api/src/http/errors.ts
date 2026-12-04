import type { FastifyError, FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import type { ErrorResponse } from '@app/shared';

/** Every failure leaves the API in the one shape defined in @app/shared. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      const body: ErrorResponse = { error: { code: 'invalid_request', message: error.message } };
      return reply.code(400).send(body);
    }
    if (error.statusCode === 401) {
      const body: ErrorResponse = { error: { code: 'unauthorized', message: 'Sign in required' } };
      return reply.code(401).send(body);
    }
    request.log.error({ err: error }, 'unhandled error');
    const body: ErrorResponse = { error: { code: 'internal', message: 'Something went wrong' } };
    return reply.code(500).send(body);
  });

  app.setNotFoundHandler((_request, reply) => {
    const body: ErrorResponse = { error: { code: 'not_found', message: 'Not found' } };
    return reply.code(404).send(body);
  });
}
