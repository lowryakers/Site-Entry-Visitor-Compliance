// The public sign-in surface, reached by scanning a site's QR code. Narrow on
// purpose: a visitor can load the site's sign-in form, sign in, see their own
// pass and sign out. Nothing here lists who else is on site, or anyone's data.
import { EntryConfig, SignInRequest, SignInResponse, VisitPass } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { getPass, loadEntryConfig, signIn, signOutSelf } from '../domain/visits.ts';
import { entryOf } from '../http/entry-auth.ts';

const EntryParams = z.object({ entryToken: z.string() });
const PassParams = EntryParams.extend({ passToken: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });

// Per IP, per minute. Generous for a real visitor (a whole crew signing in from
// one site's Wi-Fi), tight for anyone scripting against the endpoint.
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export const entryRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/api/entry/:entryToken',
      {
        config: { access: 'entry', ...limit(120) },
        schema: { params: EntryParams, response: { 200: EntryConfig } },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) =>
          loadEntryConfig(tx, entry, request.params.entryToken),
        );
      },
    );

    app.post(
      '/api/entry/:entryToken/visits',
      {
        config: { access: 'entry', ...limit(30) },
        schema: { params: EntryParams, body: SignInRequest, response: { 200: SignInResponse } },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) => signIn(tx, entry, request.body));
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
        return withTenant(db, entry.orgId, (tx) => getPass(tx, request.params.passToken));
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
