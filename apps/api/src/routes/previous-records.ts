// Records from a site's previous system (decision 0060). Owners and admins
// only: staff, hosts (who never sign in) and kiosks (which hold an entry
// token, not a session) can neither list nor download them. Downloads are
// always attachments, never shown in the browser.
import {
  PREVIOUS_RECORD_MAX_BYTES,
  PreviousRecord,
  PreviousRecordUpload,
  PreviousRecords,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  deletePreviousRecord,
  downloadPreviousRecord,
  listPreviousRecords,
  uploadPreviousRecord,
} from '../domain/previous-records.ts';
import { badRequest } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

// Previous records are filed under the first location (decision 0106: 'first').
const keepers = { access: 'user', roles: ['owner', 'admin'], locations: 'first' } as const;
const Params = z.object({ recordId: z.uuid() });

/** RFC 6266: an ASCII fallback, and the real name in UTF-8. */
export function attachment(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export const previousRecordRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // The file is the raw body, up to one byte over the limit so an oversized
    // file gets the plain message rather than the framework's.
    app.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: PREVIOUS_RECORD_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    const actor = (request: Parameters<typeof userOf>[0]) => {
      const { orgId, userId } = userOf(request);
      return { orgId, userId };
    };

    app.get(
      '/api/staff/previous-records',
      { config: keepers, schema: { response: { 200: PreviousRecords } } },
      async (request) => withTenant(db, actor(request).orgId, listPreviousRecords),
    );

    app.post(
      '/api/staff/previous-records',
      {
        config: { ...keepers, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: { querystring: PreviousRecordUpload, response: { 200: PreviousRecord } },
      },
      async (request) => {
        if (!Buffer.isBuffer(request.body)) throw badRequest('Upload a CSV or PDF file');
        const data = request.body;
        const who = actor(request);
        const { filename, coveredFrom, coveredTo, clientId } = request.query;
        return withTenant(db, who.orgId, (tx) =>
          uploadPreviousRecord(tx, who, {
            filename,
            data,
            ...(clientId ? { clientId } : {}),
            ...(coveredFrom && coveredTo ? { coveredFrom, coveredTo } : {}),
          }),
        );
      },
    );

    app.get(
      '/api/staff/previous-records/:recordId',
      { config: { ...keepers, file: true }, schema: { params: Params } },
      async (request, reply) => {
        const who = actor(request);
        const file = await withTenant(db, who.orgId, (tx) =>
          downloadPreviousRecord(tx, who, request.params.recordId),
        );
        return reply
          .type(file.contentType)
          .header('content-disposition', attachment(file.filename))
          .header('content-security-policy', "sandbox; default-src 'none'")
          .header('x-content-type-options', 'nosniff')
          .header('cache-control', 'private, no-store')
          .send(file.data);
      },
    );

    app.delete(
      '/api/staff/previous-records/:recordId',
      {
        config: keepers,
        schema: { params: Params, response: { 200: PreviousRecords } },
      },
      async (request) => {
        const who = actor(request);
        return withTenant(db, who.orgId, async (tx) => {
          await deletePreviousRecord(tx, who, request.params.recordId);
          return listPreviousRecords(tx);
        });
      },
    );

    done();
  };
