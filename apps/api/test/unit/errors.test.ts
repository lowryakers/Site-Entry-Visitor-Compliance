// What the browser is told when something fails (src/http/errors.ts). Stripe's
// own status and text, and any unexpected error's message, stay in the log.
import { Writable } from 'node:stream';
import { ErrorResponse } from '@app/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BILLING_UNAVAILABLE, registerErrorHandling } from '../../src/http/errors.ts';
import { HttpError } from '../../src/http/http-error.ts';

// The live case, 2026-12-11: a restricted key without a permission.
const LEAKED =
  "Permission denied. The provided key 'rk_live_*****cQ7Z' does not have the required permissions for this endpoint on account 'acct_123'.";

/** Every error names its request (decision 0078). */
const REQUEST_ID = expect.any(String) as string;

const logged: string[] = [];
let app: FastifyInstance;

beforeAll(async () => {
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      logged.push(chunk.toString());
      done();
    },
  });
  const server = Fastify({ logger: { level: 'warn', stream } }).withTypeProvider<ZodTypeProvider>();
  server.setValidatorCompiler(validatorCompiler);
  server.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(server);
  server.get('/stripe-permission', () => {
    throw new Stripe.errors.StripePermissionError({
      message: LEAKED,
      type: 'invalid_request_error',
      statusCode: 403,
      requestId: 'req_leak123',
    });
  });
  server.get('/stripe-auth', () => {
    throw new Stripe.errors.StripeAuthenticationError({
      message: 'Invalid API Key provided: sk_live_*****abcd',
      statusCode: 401,
      requestId: 'req_auth123',
    });
  });
  // A Stripe error that is not an instance of the SDK's class (another copy of
  // the SDK, or a re-thrown plain object), told apart by its type.
  server.get('/stripe-like', () => {
    throw Object.assign(new Error(LEAKED), {
      type: 'StripePermissionError',
      statusCode: 403,
    });
  });
  server.get('/generic', () => {
    throw new Error('secret detail');
  });
  server.get('/other-4xx', () => {
    throw Object.assign(new Error('internal detail from a library'), { statusCode: 403 });
  });
  server.get('/http-error', () => {
    throw new HttpError(400, 'invalid_request', 'This plan is not set to end.');
  });
  server.post(
    '/validated',
    { schema: { body: z.strictObject({ plan: z.enum(['monthly', 'yearly']) }) } },
    () => ({ ok: true }),
  );
  await server.ready();
  app = server;
});
afterAll(async () => {
  await app.close();
});

const get = (url: string, language?: string) =>
  app.inject({
    method: 'GET',
    url,
    ...(language ? { headers: { 'accept-language': language } } : {}),
  });

describe('a Stripe error', () => {
  it('becomes a 502 with a generic message: no Stripe text, no key, never 401/403', async () => {
    for (const url of ['/stripe-permission', '/stripe-auth', '/stripe-like']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(502);
      expect(ErrorResponse.parse(res.json())).toEqual({
        error: { code: 'billing_unavailable', message: BILLING_UNAVAILABLE.en, id: REQUEST_ID },
      });
      for (const leak of ['rk_', 'sk_', 'Stripe', 'Permission denied', 'acct_', 'API Key'])
        expect(res.body, `${url}: ${leak}`).not.toContain(leak);
    }
  });

  it('is told in Spanish when the browser asks for Spanish', async () => {
    const res = await get('/stripe-permission', 'es-MX,es;q=0.9,en;q=0.8');
    expect(res.json()).toEqual({
      error: { code: 'billing_unavailable', message: BILLING_UNAVAILABLE.es, id: REQUEST_ID },
    });
    expect((await get('/stripe-permission', 'en-US,es;q=0.5')).json()).toMatchObject({
      error: { message: BILLING_UNAVAILABLE.en },
    });
  });

  it('is logged in full on the server: type, code, request id, status and message', async () => {
    logged.length = 0;
    await get('/stripe-permission');
    const entry = logged
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => 'stripe' in l);
    expect(entry).toMatchObject({
      level: 50,
      msg: 'Stripe request failed',
      stripe: {
        type: 'StripePermissionError',
        requestId: 'req_leak123',
        statusCode: 403,
        // The SDK puts the request id in front, as in the live log line.
        message: `[req_leak123] ${LEAKED}`,
      },
    });
  });
});

describe('any other unexpected error', () => {
  it('is a 500 with a generic message, never its own text', async () => {
    const res = await get('/generic');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: { code: 'internal', message: 'Something went wrong', id: REQUEST_ID },
    });
    expect(res.body).not.toContain('secret detail');
  });

  it('carries the id the log line has, so a Help email leads to it (decision 0078)', async () => {
    const id = ErrorResponse.parse((await get('/generic')).json()).error.id;
    expect(id).toBeTruthy();
    const line = logged
      .map((l) => JSON.parse(l) as { reqId?: string; msg?: string })
      .find((l) => l.reqId === id);
    expect(line?.msg).toBe('unhandled error');
  });

  it('with a 4xx status that is not Fastify’s own, is still a generic 500', async () => {
    const res = await get('/other-4xx');
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('internal detail');
  });
});

describe('unchanged paths', () => {
  it('an HttpError keeps its status, code and message', async () => {
    const res = await get('/http-error');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: { code: 'invalid_request', message: 'This plan is not set to end.', id: REQUEST_ID },
    });
  });

  it('a zod validation failure is a 400 invalid_request', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      payload: { plan: 'weekly' },
    });
    expect(res.statusCode).toBe(400);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('invalid_request');
  });

  it('Fastify’s own refusal of a malformed body is still a 400 invalid_request', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(res.statusCode).toBe(400);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('invalid_request');
  });
});
