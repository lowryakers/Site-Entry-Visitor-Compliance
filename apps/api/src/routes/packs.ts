// Packs after sign-up's choice (decision 0078): the public preview of a pack's
// visitor screens, and the "Pack update available" an owner or admin sees in
// Setup.
import {
  EntryConfig,
  PackUpdate,
  PackUpdateApplied,
  PackUpdateApply,
  PreviewSignInRequest,
  PreviewSignInResponse,
  ScreeningRequest,
  ScreeningResponse,
  Setup,
  type Pack,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  packPreviewConfig,
  packPreviewScreening,
  packPreviewSignIn,
} from '../domain/pack-preview.ts';
import { applyPackUpdate, packUpdate } from '../domain/pack-updates.ts';
import { notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

// The people who set the site up and can already change every item an update touches.
const editors = { access: 'user', roles: ['owner', 'admin'] } as const;
const PackParams = z.object({ packId: z.string().max(40) });
const PreviewQuery = z.object({ setup: Setup.default('full') });
// No database, but still a public door: a generous cap per caller.
const previewLimit = { rateLimit: { max: 60, timeWindow: '1 minute' } };

export const packRoutes =
  (
    db: Database,
    /** Every pack: a site may have started from one sign-up no longer offers. */
    allPacks: ReadonlyMap<string, Pack>,
    /** The packs sign-up offers: a stranger can preview these and no others. */
    offered: ReadonlyMap<string, Pack>,
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const offeredPack = (id: string) => {
      const pack = offered.get(id);
      if (!pack) throw notFound('There is no such pack');
      return pack;
    };

    app.get(
      '/api/packs/:packId/preview',
      {
        config: { access: 'public', ...previewLimit },
        schema: { params: PackParams, querystring: PreviewQuery, response: { 200: EntryConfig } },
      },
      (request) => packPreviewConfig(offeredPack(request.params.packId), request.query.setup),
    );

    app.post(
      '/api/packs/:packId/preview/visits',
      {
        config: { access: 'public', ...previewLimit },
        schema: {
          params: PackParams,
          querystring: PreviewQuery,
          body: PreviewSignInRequest,
          response: { 200: PreviewSignInResponse },
        },
      },
      (request) =>
        packPreviewSignIn(offeredPack(request.params.packId), request.query.setup, request.body),
    );

    // The stop at the questions (decision 0091), as a real sign-in has it.
    app.post(
      '/api/packs/:packId/preview/screening',
      {
        config: { access: 'public', ...previewLimit },
        schema: {
          params: PackParams,
          querystring: PreviewQuery,
          body: ScreeningRequest,
          response: { 200: ScreeningResponse },
        },
      },
      (request) =>
        packPreviewScreening(offeredPack(request.params.packId), request.query.setup, request.body),
    );

    app.get(
      '/api/staff/pack-update',
      { config: editors, schema: { response: { 200: PackUpdate } } },
      async (request) => {
        const { orgId } = userOf(request);
        return withTenant(db, orgId, (tx) => packUpdate(tx, allPacks));
      },
    );

    app.post(
      '/api/staff/pack-update',
      {
        config: editors,
        schema: { body: PackUpdateApply, response: { 200: PackUpdateApplied } },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) =>
          applyPackUpdate(tx, { orgId, userId }, allPacks, request.body),
        );
      },
    );

    done();
  };
