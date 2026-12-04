// The site's own screens. Every route is 'user': a signed-in staff member, and
// every query runs as that member's org.
import { EntryPointInfos, VisitDetail, VisitLogQuery, VisitSummaries } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { entryPoints, onSite, signOutByStaff, visitDetail, visitLog } from '../domain/staff.ts';
import { userOf } from '../http/user-auth.ts';

const VisitParams = z.object({ visitId: z.uuid() });

export const staffRoutes =
  (db: Database, publicUrl: string): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const asUser = <T>(
      request: Parameters<typeof userOf>[0],
      work: Parameters<typeof withTenant<T>>[2],
    ) => withTenant(db, userOf(request).orgId, work);

    app.get(
      '/api/staff/on-site',
      { config: { access: 'user' }, schema: { response: { 200: VisitSummaries } } },
      async (request) => asUser(request, onSite),
    );

    app.get(
      '/api/staff/visits',
      {
        config: { access: 'user' },
        schema: { querystring: VisitLogQuery, response: { 200: VisitSummaries } },
      },
      async (request) => asUser(request, (tx) => visitLog(tx, request.query)),
    );

    app.get(
      '/api/staff/visits/:visitId',
      {
        config: { access: 'user' },
        schema: { params: VisitParams, response: { 200: VisitDetail } },
      },
      async (request) => asUser(request, (tx) => visitDetail(tx, request.params.visitId)),
    );

    app.post(
      '/api/staff/visits/:visitId/sign-out',
      {
        config: { access: 'user' },
        schema: { params: VisitParams, response: { 200: VisitDetail } },
      },
      async (request) =>
        asUser(request, (tx) =>
          signOutByStaff(tx, request.params.visitId, { id: userOf(request).userId }),
        ),
    );

    app.get(
      '/api/staff/entry-points',
      { config: { access: 'user' }, schema: { response: { 200: EntryPointInfos } } },
      async (request) => asUser(request, (tx) => entryPoints(tx, publicUrl)),
    );

    done();
  };
