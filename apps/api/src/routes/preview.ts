// A site's owner or admin walking through their own visitor sign-in before the
// trial starts (decision 0057). The real screens and the site's real types,
// questions, agreements and look, reached by a staff session instead of a QR
// token, so billing does not matter and the public QR routes (and their rate
// limits) are never touched. Nothing is written: every query here runs in a
// read-only transaction, so a write would fail rather than land.
import {
  EntryConfig,
  PreviewSignInRequest,
  PreviewSignInResponse,
  ScreeningRequest,
  ScreeningResponse,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { loadEntryConfig, previewScreening, previewSignIn } from '../domain/visits.ts';
import type { EntryContext } from '../http/entry-auth.ts';
import { notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

const PreviewParams = z.object({ entryPointId: z.uuid() });
// The people who set the site up; plain staff run the gate, not the setup.
// A preview of one entry point: a scoped admin's own entry points (decision 0106).
const editors = { access: 'user', roles: ['owner', 'admin'], locations: 'scoped' } as const;

/** One of the site's own live entry points, as a QR scan would have resolved it. */
async function previewEntry(tx: TenantTx, orgId: string, entryPointId: string) {
  const point = await tx
    .selectFrom('entry_points')
    .select(['id', 'location_id'])
    .where('id', '=', entryPointId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!point) throw notFound();
  // Never the demo's banner or caps: a preview is the site's own, as its visitors see it.
  return {
    orgId,
    locationId: point.location_id,
    entryPointId: point.id,
    demo: false,
  } satisfies EntryContext;
}

/** withTenant, read-only: Postgres refuses any write in it. */
export function readOnlyTenant<T>(
  db: Database,
  orgId: string,
  work: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  return withTenant(db, orgId, async (tx) => {
    await sql`SET TRANSACTION READ ONLY`.execute(tx);
    return work(tx);
  });
}

export const previewRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/api/staff/preview/:entryPointId',
      {
        config: editors,
        schema: { params: PreviewParams, response: { 200: EntryConfig } },
      },
      async (request) => {
        const { orgId } = userOf(request);
        return readOnlyTenant(db, orgId, async (tx) => {
          const entry = await previewEntry(tx, orgId, request.params.entryPointId);
          // The staff logo route: the QR link's would need its token. No bookings.
          return loadEntryConfig(tx, entry, '/api/staff/logo', false);
        });
      },
    );

    app.post(
      '/api/staff/preview/:entryPointId/visits',
      {
        config: editors,
        schema: {
          params: PreviewParams,
          body: PreviewSignInRequest,
          response: { 200: PreviewSignInResponse },
        },
      },
      async (request) => {
        const { orgId } = userOf(request);
        return readOnlyTenant(db, orgId, async (tx) => {
          const entry = await previewEntry(tx, orgId, request.params.entryPointId);
          return previewSignIn(tx, entry, request.body);
        });
      },
    );

    // The stop at the questions (decision 0091), as the visitor would meet it. Nothing written.
    app.post(
      '/api/staff/preview/:entryPointId/screening',
      {
        config: editors,
        schema: {
          params: PreviewParams,
          body: ScreeningRequest,
          response: { 200: ScreeningResponse },
        },
      },
      async (request) => {
        const { orgId } = userOf(request);
        return readOnlyTenant(db, orgId, async (tx) => {
          await previewEntry(tx, orgId, request.params.entryPointId);
          return previewScreening(tx, request.body);
        });
      },
    );

    done();
  };
