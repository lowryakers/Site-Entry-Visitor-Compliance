// A paper day turned into a record (decision 0087). Owners and admins add and
// open the sheets, as for records from a previous system (decision 0060):
// staff get 403, kiosks and hosts (no session) 401, another site's sheet 404.
//
// With the bucket on (decision 0058) the file goes straight there: a ticket,
// the browser's PUT, then this API checks the object outside any transaction
// (size, type, first bytes), copies it to a key no signed PUT names, hashes
// that copy, and only then records it. With the bucket off (development,
// tests, CI) the file comes inside the request, base64, and is kept in
// Postgres. Either way the fingerprint kept is the server's own SHA-256.
import {
  PaperSheetAdd,
  PaperSheetAdded,
  PaperSheets,
  PaperSheetUploadRequest,
  UPLOAD_MAX_BYTES,
  UploadTicket,
} from '@app/shared';
import { createHash } from 'node:crypto';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { detectDocumentType } from '../domain/documents.ts';
import {
  checkSheetDates,
  claimSheetClientId,
  homeLocation,
  listPaperSheets,
  paperSheetFile,
  recordPaperSheet,
} from '../domain/paper-sheets.ts';
import { checkFilename } from '../domain/setup-help.ts';
import type { TenantTx } from '../db/tenant.ts';
import {
  confirmUpload,
  insertPending,
  lockOpenUpload,
  markAttached,
  openPending,
  refuse,
  requireDirect,
  retireUploadedObject,
  ticketFor,
  UPLOAD_USED,
} from '../domain/uploads.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { redirectToStoredFile } from '../http/stored-file.ts';
import { userOf } from '../http/user-auth.ts';
import type { Storage } from '../storage/index.ts';
import { attachment } from './previous-records.ts';

// Paper sheets are filed under the first location (decision 0106: 'first').
const keepers = { access: 'user', roles: ['owner', 'admin'], locations: 'first' } as const;
const Params = z.object({ sheetId: z.uuid() });
/** The file inside the request, base64, with the sheet's details around it. */
const ADD_BODY_LIMIT = 12 * 1024 * 1024;
const NOT_A_SHEET = 'Add a photo or a PDF of the sheet';

/** The answer to an add, the first time and on every resend (decision 0126). */
const recorded = async (tx: TenantTx, sheetId: string): Promise<PaperSheetAdded> => ({
  status: 'recorded',
  sheetId,
  sheets: await listPaperSheets(tx),
});

export const paperSheetRoutes =
  (deps: { db: Database; storage: Storage }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db, storage } = deps;
    const actor = (request: Parameters<typeof userOf>[0]) => {
      const { orgId, userId } = userOf(request);
      return { orgId, userId };
    };

    app.get(
      '/api/staff/paper-sheets',
      { config: keepers, schema: { response: { 200: PaperSheets } } },
      async (request) => withTenant(db, actor(request).orgId, listPaperSheets),
    );

    // With the bucket on: where to send the file.
    app.post(
      '/api/staff/paper-sheets/uploads',
      {
        config: { ...keepers, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: { body: PaperSheetUploadRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        requireDirect(storage);
        const who = actor(request);
        const body = request.body;
        checkFilename(body.filename);
        const pending = await withTenant(db, who.orgId, async (tx) => {
          const home = await homeLocation(tx);
          return insertPending(tx, {
            orgId: who.orgId,
            locationId: home.id,
            scope: 'paper_sheet',
            kind: 'paper_sheet',
            contentType: body.contentType,
            size: body.size,
            sha256: body.sha256,
            addedBy: who.userId,
          });
        });
        return ticketFor(storage, {
          id: pending.id,
          key: pending.key,
          contentType: body.contentType,
          size: body.size,
        });
      },
    );

    // The sheet itself: its details, with `uploadId` once sent to the bucket,
    // or the file inside the request where there is none. Sent again with the
    // same `clientId` (an answer that never arrived), it is answered with the
    // sheet already recorded, never a second one (decision 0126).
    app.post(
      '/api/staff/paper-sheets',
      {
        config: { ...keepers, rateLimit: { max: 20, timeWindow: '1 minute' } },
        bodyLimit: ADD_BODY_LIMIT,
        schema: { body: PaperSheetAdd, response: { 200: PaperSheetAdded } },
      },
      async (request) => {
        const who = actor(request);
        const body = request.body;
        const details = {
          filename: checkFilename(body.filename),
          coveredFrom: body.coveredFrom,
          coveredTo: body.coveredTo,
          names: body.names,
          clientId: body.clientId,
        };
        if ('uploadId' in body) {
          requireDirect(storage);
          // A resend first: its upload may be attached already, or be a new one.
          // Then the dates, before anything is copied in the bucket.
          const opened = await withTenant(db, who.orgId, async (tx) => {
            const earlier = await claimSheetClientId(tx, who.orgId, body.clientId);
            if (earlier) return { answer: await recorded(tx, earlier) };
            await checkSheetDates(tx, details);
            return { rows: await openPending(tx, [body.uploadId]) };
          });
          if ('answer' in opened) return opened.answer;
          const [row] = opened.rows;
          if (!row || row.scope !== 'paper_sheet') throw UPLOAD_USED();
          // Outside any transaction: the bucket is never waited on holding one.
          const confirmation = await confirmUpload(storage, row);
          if (confirmation.result === 'refused') {
            await refuse(db, storage, [row], request.log);
            throw badRequest(NOT_A_SHEET);
          }
          if (confirmation.result === 'waiting')
            throw new HttpError(
              503,
              'storage_unavailable',
              'We could not save your file. Try again in a minute.',
            );
          return withTenant(db, who.orgId, async (tx) => {
            // The same sheet sent twice at once: the other send recorded it
            // while this one checked the file. This copy is then no one's.
            const earlier = await claimSheetClientId(tx, who.orgId, body.clientId);
            if (earlier) {
              await retireUploadedObject(tx, confirmation.stored.key);
              return recorded(tx, earlier);
            }
            await lockOpenUpload(tx, row.id, row.storage_key);
            const id = await recordPaperSheet(tx, who, {
              ...details,
              contentType: row.content_type as PaperSheets[number]['contentType'],
              sizeBytes: row.size_bytes,
              // The copy the server checked and hashed (decision 0058).
              sha256: confirmation.stored.sha256,
              storageKey: confirmation.stored.key,
            });
            if (!(await markAttached(tx, row.id, { paperSheetId: id }))) throw UPLOAD_USED();
            await retireUploadedObject(tx, row.storage_key);
            return recorded(tx, id);
          });
        }
        // No bucket: the file came in the request. Its own bytes say what it is.
        const data = Buffer.from(body.data, 'base64');
        if (data.length === 0) throw badRequest('The file is empty');
        if (data.length > UPLOAD_MAX_BYTES) throw badRequest('The file is larger than 8 MB');
        const contentType = detectDocumentType(data);
        if (!contentType) throw badRequest(NOT_A_SHEET);
        return withTenant(db, who.orgId, async (tx) => {
          const earlier = await claimSheetClientId(tx, who.orgId, body.clientId);
          if (earlier) return recorded(tx, earlier);
          const id = await recordPaperSheet(tx, who, {
            ...details,
            contentType,
            sizeBytes: data.length,
            sha256: createHash('sha256').update(data).digest('hex'),
            data,
          });
          return recorded(tx, id);
        });
      },
    );

    // Always a download, never shown in the browser.
    app.get(
      '/api/staff/paper-sheets/:sheetId',
      { config: { ...keepers, file: true }, schema: { params: Params } },
      async (request, reply) => {
        const who = actor(request);
        const file = await withTenant(db, who.orgId, (tx) =>
          paperSheetFile(tx, who, request.params.sheetId),
        );
        if (file.storage_key)
          return redirectToStoredFile(reply, storage, {
            storageKey: file.storage_key,
            contentType: file.content_type,
            filename: file.original_filename,
          });
        return reply
          .type(file.content_type)
          .header('content-disposition', attachment(file.original_filename))
          .header('content-security-policy', "sandbox; default-src 'none'")
          .header('x-content-type-options', 'nosniff')
          .header('cache-control', 'private, no-store')
          .send(file.data);
      },
    );

    done();
  };
