// The site's own screens. Every route is 'user': a signed-in staff member, and
// every query runs as that member's org.
import {
  DOCUMENT_MAX_BYTES,
  AttachUploadRequest,
  DocumentKind,
  EntryPointInfos,
  LateUploadRequest,
  UploadRetryRequest,
  UploadTicket,
  RollCall,
  RollCallMark,
  RollCallStart,
  RollCallSummaries,
  VisitDetail,
  RefusalQuery,
  RefusedSignIns,
  VisitLogQuery,
  VisitSummaries,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { siteWide } from '../db/location-scope.ts';
import { withTenant } from '../db/tenant.ts';
import {
  addLateDocument,
  documentFile,
  insertLateDocument,
  lateDocumentVisit,
  type DocumentType,
} from '../domain/documents.ts';
import {
  confirmUpload,
  insertPending,
  lockForPageAttach,
  markAttached,
  openPending,
  recordedAlready,
  refuse,
  requireDirect,
  retireUploadedObject,
  retryUpload,
  ticketFor,
  UPLOAD_USED,
  type PendingRow,
} from '../domain/uploads.ts';
import { redirectToStoredFile } from '../http/stored-file.ts';
import { postgresStorage } from '../storage/postgres.ts';
import type { Storage } from '../storage/index.ts';
import {
  currentRollCall,
  finishRollCall,
  markPerson,
  readRollCall,
  rollCallHistory,
  startRollCall,
} from '../domain/roll-calls.ts';
import {
  ensureKioskEntryPoint,
  entryPoints,
  onSite,
  refusals,
  signOutByStaff,
  visitDetail,
  visitLog,
} from '../domain/staff.ts';
import { badRequest } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

const VisitParams = z.object({ visitId: z.uuid() });
const DocumentParams = z.object({ documentId: z.uuid() });
const LateDocumentParams = z.object({ visitId: z.uuid(), kind: DocumentKind });
const LateDocumentQuery = z.strictObject({ expiresOn: z.iso.date() });
/** What a late file may arrive as; the bytes themselves decide what it is. */
const DOCUMENT_UPLOAD_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/octet-stream',
];
const RollCallParams = z.object({ rollCallId: z.uuid() });
const EXTENSION = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;

export const staffRoutes =
  (
    db: Database,
    publicUrl: string,
    storage: Storage = postgresStorage(),
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const asUser = <T>(
      request: Parameters<typeof userOf>[0],
      work: Parameters<typeof withTenant<T>>[2],
    ) => withTenant(db, userOf(request).orgId, work);

    // A late document arrives as the raw request body, up to one byte over the
    // limit so an oversized file gets the same message as at sign-in.
    app.addContentTypeParser(
      DOCUMENT_UPLOAD_TYPES,
      { parseAs: 'buffer', bodyLimit: DOCUMENT_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );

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

    // Refused sign-ins, for the log's "Refused" view (decision 0076). Any staff
    // member, like the log itself.
    app.get(
      '/api/staff/refusals',
      {
        config: { access: 'user' },
        schema: { querystring: RefusalQuery, response: { 200: RefusedSignIns } },
      },
      async (request) => asUser(request, (tx) => refusals(tx, request.query)),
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
        config: { access: 'user', locations: 'scoped' },
        schema: { params: VisitParams, response: { 200: VisitDetail } },
      },
      async (request) =>
        asUser(request, (tx) =>
          signOutByStaff(tx, request.params.visitId, { id: userOf(request).userId }),
        ),
    );

    app.post(
      '/api/staff/entry-points/kiosk',
      {
        // The kiosk is the first location's (decision 0095).
        config: { access: 'user', roles: ['owner', 'admin'], locations: 'first' },
        schema: { response: { 200: EntryPointInfos } },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return asUser(request, (tx) => ensureKioskEntryPoint(tx, { orgId, userId }, publicUrl));
      },
    );

    app.get(
      '/api/staff/entry-points',
      { config: { access: 'user' }, schema: { response: { 200: EntryPointInfos } } },
      async (request) => asUser(request, (tx) => entryPoints(tx, publicUrl)),
    );

    // A file the visitor sent after signing in, attached by an owner or admin
    // (decision 0045). New rows only: what happened at sign-in stays as it was.
    app.post(
      '/api/staff/visits/:visitId/documents/:kind',
      {
        config: { access: 'user', roles: ['owner', 'admin'], locations: 'scoped' },
        schema: {
          params: LateDocumentParams,
          querystring: LateDocumentQuery,
          response: { 200: VisitDetail },
        },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        // A file already sent to the bucket (decision 0058): checked there
        // first, outside any transaction; then only rows are written.
        const attach = AttachUploadRequest.safeParse(request.body);
        if (attach.success) {
          requireDirect(storage);
          const { visitId, kind } = request.params;
          const owns = (r: PendingRow) =>
            r.scope === 'late' && r.visit_id === visitId && r.kind === kind;
          const [row] = await asUser(request, (tx) => openPending(tx, [attach.data.uploadId]));
          if (!row || !owns(row))
            // The verifier may have recorded it already (lockForPageAttach).
            return asUser(request, async (tx) => {
              if (!(await recordedAlready(tx, attach.data.uploadId, owns))) throw UPLOAD_USED();
              return visitDetail(tx, visitId);
            });
          const confirmation = await confirmUpload(storage, row);
          if (confirmation.result === 'refused') {
            await refuse(db, storage, [row], request.log);
            throw badRequest('The document must be a photo or a PDF');
          }
          return asUser(request, async (tx) => {
            // Only the key that was checked, and only if it is still the slot's newest.
            if ((await lockForPageAttach(tx, row, confirmation)) === 'recorded')
              return visitDetail(tx, visitId);
            if (confirmation.result === 'verified') {
              const visit = await lateDocumentVisit(tx, visitId, kind);
              const documentId = await insertLateDocument(
                tx,
                { orgId, userId },
                visit,
                kind,
                row.expires_on ?? request.query.expiresOn,
                {
                  // The copy the server checked and hashed (decision 0058).
                  stored: {
                    key: confirmation.stored.key,
                    size: row.size_bytes,
                    sha256: confirmation.stored.sha256,
                    contentType: row.content_type as DocumentType,
                  },
                },
              );
              if (!(await markAttached(tx, row.id, { documentId }))) throw UPLOAD_USED();
              await retireUploadedObject(tx, row.storage_key);
            }
            // Not confirmed in time: it stays linked to the visit, shown as
            // waiting, and the verifier records it when the bucket answers.
            return visitDetail(tx, visitId);
          });
        }
        if (!Buffer.isBuffer(request.body))
          throw badRequest('Send the document as a photo or a PDF');
        const file = request.body;
        return asUser(request, async (tx) => {
          await addLateDocument(
            tx,
            { orgId, userId },
            {
              visitId: request.params.visitId,
              kind: request.params.kind,
              expiresOn: request.query.expiresOn,
              file,
            },
          );
          return visitDetail(tx, request.params.visitId);
        });
      },
    );

    // A late document's file, before it is sent (decision 0058): the same
    // checks as adding it, then a signed PUT straight to the bucket.
    app.post(
      '/api/staff/visits/:visitId/documents/:kind/uploads',
      {
        config: { access: 'user', roles: ['owner', 'admin'], locations: 'scoped' },
        schema: {
          params: LateDocumentParams,
          body: LateUploadRequest,
          response: { 200: UploadTicket },
        },
      },
      async (request) => {
        requireDirect(storage);
        const { orgId, userId } = userOf(request);
        const body = request.body;
        const pending = await asUser(request, async (tx) => {
          const visit = await lateDocumentVisit(tx, request.params.visitId, request.params.kind);
          return insertPending(tx, {
            orgId,
            locationId: visit.location_id,
            scope: 'late',
            kind: request.params.kind,
            contentType: body.contentType,
            size: body.size,
            sha256: body.sha256,
            expiresOn: body.expiresOn,
            visitId: visit.id,
            addedBy: userId,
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

    app.post(
      '/api/staff/visits/:visitId/documents/:kind/uploads/retry',
      {
        config: { access: 'user', roles: ['owner', 'admin'], locations: 'scoped' },
        schema: {
          params: LateDocumentParams,
          body: UploadRetryRequest,
          response: { 200: UploadTicket },
        },
      },
      async (request) =>
        retryUpload(
          db,
          storage,
          userOf(request).orgId,
          request.body.uploadId,
          (row) =>
            row.scope === 'late' &&
            row.visit_id === request.params.visitId &&
            row.kind === request.params.kind,
        ),
    );

    // A visitor's uploaded file, opened by staff. Served as an attachment-safe
    // download with no scripting: the bytes came from a member of the public.
    app.get(
      '/api/staff/documents/:documentId',
      { config: { access: 'user', file: true }, schema: { params: DocumentParams } },
      async (request, reply) => {
        const file = await asUser(request, (tx) => documentFile(tx, request.params.documentId));
        const ext = EXTENSION[file.content_type as keyof typeof EXTENSION];
        // In the bucket (decision 0058): after the transaction, a 60-second link.
        if (file.storage_key)
          return redirectToStoredFile(reply, storage, {
            storageKey: file.storage_key,
            contentType: file.content_type,
            filename: `${file.kind}.${ext}`,
          });
        return reply
          .type(file.content_type)
          .header('content-disposition', `inline; filename="${file.kind}.${ext}"`)
          .header('content-security-policy', "sandbox; default-src 'none'; img-src 'self'")
          .header('x-content-type-options', 'nosniff')
          .header('cache-control', 'private, no-store')
          .send(file.data);
      },
    );

    // ── Evacuation roll call: any staff member, since emergencies do not wait for an admin.
    const actor = (request: Parameters<typeof userOf>[0]) => {
      const { orgId, userId } = userOf(request);
      return { orgId, userId };
    };

    app.get(
      '/api/staff/roll-calls',
      { config: { access: 'user' }, schema: { response: { 200: RollCallSummaries } } },
      async (request) => asUser(request, rollCallHistory),
    );

    app.get(
      '/api/staff/roll-calls/current',
      { config: { access: 'user' }, schema: { response: { 200: RollCall.nullable() } } },
      async (request) => asUser(request, currentRollCall),
    );

    app.post(
      '/api/staff/roll-calls',
      {
        config: { access: 'user', locations: 'scoped' },
        // No body from a phone that started it online and made no id.
        schema: { body: RollCallStart.nullish(), response: { 200: RollCall } },
      },
      async (request) => {
        // The list is everyone on site at every location, whoever starts it
        // (decision 0018); a person with some of the locations then sees and
        // marks the people at theirs (decision 0106).
        const started = await siteWide(() =>
          asUser(request, (tx) => startRollCall(tx, actor(request), request.body ?? {})),
        );
        return asUser(request, (tx) => readRollCall(tx, started.id));
      },
    );

    app.get(
      '/api/staff/roll-calls/:rollCallId',
      {
        config: { access: 'user' },
        schema: { params: RollCallParams, response: { 200: RollCall } },
      },
      async (request) => asUser(request, (tx) => readRollCall(tx, request.params.rollCallId)),
    );

    app.post(
      '/api/staff/roll-calls/:rollCallId/marks',
      {
        config: { access: 'user', locations: 'scoped' },
        schema: { params: RollCallParams, body: RollCallMark, response: { 200: RollCall } },
      },
      async (request) =>
        asUser(request, (tx) =>
          markPerson(tx, actor(request), request.params.rollCallId, request.body),
        ),
    );

    app.post(
      '/api/staff/roll-calls/:rollCallId/finish',
      {
        config: { access: 'user' },
        schema: { params: RollCallParams, response: { 200: RollCall } },
      },
      async (request) =>
        asUser(request, (tx) => finishRollCall(tx, actor(request), request.params.rollCallId)),
    );

    done();
  };
