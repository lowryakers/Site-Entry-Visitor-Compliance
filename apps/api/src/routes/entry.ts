// The public sign-in surface, reached by scanning a site's QR code. Narrow on
// purpose: a visitor can load the site's sign-in form, sign in, see their own
// pass and sign out. Nothing here lists who else is on site, or anyone's data.
import {
  DOCUMENT_MAX_BYTES,
  EntryConfig,
  EntryDocument,
  ReturningRequest,
  ReturningResponse,
  SignInRequest,
  SignInResponse,
  VisitPass,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { documentOnFile } from '../domain/documents.ts';
import { getPass, loadEntryConfig, returningCover, signIn, signOutSelf } from '../domain/visits.ts';
import { entryOf } from '../http/entry-auth.ts';
import { clientAddress } from '../http/client-address.ts';
import { badRequest } from '../http/http-error.ts';
import { demoCaps } from '../domain/demo-caps.ts';

const EntryParams = z.object({ entryToken: z.string() });
const DocumentParams = EntryParams.extend({
  documentToken: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
});
// A sign-in may carry a document photo or PDF, base64-encoded (a third larger).
const SIGN_IN_BODY_LIMIT = Math.ceil((DOCUMENT_MAX_BYTES * 4) / 3) + 256 * 1024;
const PassParams = EntryParams.extend({ passToken: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });

// Per IP, per minute. Generous for a real visitor (a whole crew signing in from
// one site's Wi-Fi), tight for anyone scripting against the endpoint.
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export const entryRoutes =
  (
    db: Database,
    emailQueued: () => void = () => undefined,
    options: {
      documentsMaxPerDay?: number | null;
      schedulingEnabled?: boolean;
      trustProxy?: boolean;
    } = {},
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // The demo site's caps (decision 0049); only demo check-ins count.
    const caps = demoCaps(db);
    app.get(
      '/api/entry/:entryToken',
      {
        config: { access: 'entry', ...limit(120) },
        schema: { params: EntryParams, response: { 200: EntryConfig } },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) =>
          loadEntryConfig(
            tx,
            entry,
            `/api/entry/${request.params.entryToken}/logo`,
            options.schedulingEnabled === true,
          ),
        );
      },
    );

    app.post(
      '/api/entry/:entryToken/visits',
      {
        config: { access: 'entry', ...limit(30) },
        bodyLimit: SIGN_IN_BODY_LIMIT,
        schema: { params: EntryParams, body: SignInRequest, response: { 200: SignInResponse } },
      },
      async (request) => {
        const entry = entryOf(request);
        if (entry.demo) {
          // A demo takes no documents, even posted directly: none is stored.
          if (request.body.documents.length) throw badRequest('The demo takes no documents.');
          await caps.take(clientAddress(request, options.trustProxy === true));
        }
        const result = await withTenant(db, entry.orgId, (tx) =>
          signIn(tx, entry, request.body, {
            documentsMaxPerDay: options.documentsMaxPerDay ?? null,
            schedulingEnabled: options.schedulingEnabled === true,
          }),
        );
        // A host may be waiting on this; send now rather than at the next tick.
        if (request.body.hostId) emailQueued();
        return result;
      },
    );

    // A returning visitor's phone asks what it need not ask again (decision
    // 0035). A POST, so the token never sits in a URL or a log line.
    app.post(
      '/api/entry/:entryToken/returning',
      {
        config: { access: 'entry', ...limit(30) },
        schema: {
          params: EntryParams,
          body: ReturningRequest,
          response: { 200: ReturningResponse },
        },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) => returningCover(tx, entry, request.body));
      },
    );

    // A phone checking the document it uploaded last time before offering it
    // again: whose it is never comes back, only its kind and expiry.
    app.get(
      '/api/entry/:entryToken/documents/:documentToken',
      {
        config: { access: 'entry', ...limit(60) },
        schema: { params: DocumentParams, response: { 200: EntryDocument } },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) =>
          documentOnFile(tx, request.params.documentToken),
        );
      },
    );

    app.get(
      '/api/entry/:entryToken/passes/:passToken',
      {
        config: { access: 'entry', ...limit(120) },
        schema: { params: PassParams, response: { 200: VisitPass } },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) => getPass(tx, entry, request.params.passToken));
      },
    );

    app.post(
      '/api/entry/:entryToken/passes/:passToken/sign-out',
      {
        config: { access: 'entry', ...limit(30) },
        schema: { params: PassParams, response: { 200: VisitPass } },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) =>
          signOutSelf(tx, entry, request.params.passToken),
        );
      },
    );

    done();
  };
