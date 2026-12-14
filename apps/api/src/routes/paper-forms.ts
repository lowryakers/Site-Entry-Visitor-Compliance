// Draft a setup from the paper form (decision 0076). Owners and admins only;
// staff get 403, no session 401, another site's draft 404.
//
// Every route is registered whatever PAPER_FORM_DRAFTS says, so the route
// invariants list each one; with the switch off, each answers a signed-in
// owner 404 exactly like an address that does not exist, before the body is
// read (no session is the 401 of every staff route, as with scheduling).
//
// The form comes three ways: pasted text (JSON), a photo or PDF straight to
// the bucket where there is one (a ticket, the browser's PUT, then the upload
// named, checked and copied outside any transaction, as for every file), or a
// photo or PDF as the raw body where there is none. The reading runs after the
// answer; the browser asks for the draft until it is no longer "reading".
import {
  AttachUploadRequest,
  PaperFormDraft,
  PaperFormDrafts,
  PaperFormTextRequest,
  PaperFormUploadRequest,
  UPLOAD_MAX_BYTES,
  UploadTicket,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  approveType,
  checkDailyLimit,
  discardDraft,
  draftFile,
  getDraft,
  insertDraft,
  listDrafts,
  markPreviewed,
  readDraft,
} from '../domain/paper-forms.ts';
import { inlineForm } from '../domain/setup-help.ts';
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
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { redirectToStoredFile } from '../http/stored-file.ts';
import { userOf } from '../http/user-auth.ts';
import type { PaperFormReader } from '../paper-forms/reader.ts';
import type { Storage } from '../storage/index.ts';

const keepers = { access: 'user', roles: ['owner', 'admin'] } as const;
const limited = { ...keepers, rateLimit: { max: 10, timeWindow: '1 minute' } } as const;
const Params = z.object({ draftId: z.uuid() });
const TypeParams = Params.extend({ key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/) });

export interface PaperFormOptions {
  db: Database;
  storage: Storage;
  /** PAPER_FORM_DRAFTS: null is off, and every route here is a 404. */
  reader: PaperFormReader | null;
  /** Tests only: told of each reading started, to wait for it. */
  onReading?: (reading: Promise<void>) => void;
}

export const paperFormRoutes =
  (o: PaperFormOptions): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db, storage } = o;
    /** Off is invisible: the same 404 as an address that does not exist. */
    const on = (): PaperFormReader => {
      if (!o.reader) throw notFound();
      return o.reader;
    };
    // Off: a 404 once the caller is known (as scheduling does, decision 0047:
    // no session is a 401 on every staff route) and before the body is read.
    app.addHook('preParsing', (_request, _reply, payload, next) => {
      try {
        on();
        next(null, payload);
      } catch (err) {
        next(err as Error);
      }
    });
    // Without a bucket a photo or PDF is the raw body, one byte over the
    // limit so a file too large gets the plain message.
    app.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: UPLOAD_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );
    const actor = (request: Parameters<typeof userOf>[0]) => {
      const { orgId, userId } = userOf(request);
      return { orgId, userId };
    };
    /** Starts the reading once the draft is on file; the answer does not wait for it. */
    const startReading = (orgId: string, id: string) => {
      const reading = readDraft({ db, storage, reader: on(), log: app.log }, orgId, id);
      o.onReading?.(reading);
      void reading;
    };

    app.get(
      '/api/staff/paper-forms',
      { config: keepers, schema: { response: { 200: PaperFormDrafts } } },
      async (request) => withTenant(db, actor(request).orgId, listDrafts),
    );

    // With the bucket on: where to send the photo or PDF.
    app.post(
      '/api/staff/paper-forms/uploads',
      {
        config: limited,
        schema: { body: PaperFormUploadRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        requireDirect(storage);
        const who = actor(request);
        const body = request.body;
        const pending = await withTenant(db, who.orgId, async (tx) => {
          await checkDailyLimit(tx);
          const home = await tx
            .selectFrom('locations')
            .select('id')
            .orderBy('created_at')
            .orderBy('id')
            .executeTakeFirstOrThrow();
          return insertPending(tx, {
            orgId: who.orgId,
            locationId: home.id,
            scope: 'paper_form',
            kind: 'paper_form',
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

    // The form: `{ text }`, `{ uploadId }` once sent to the bucket, or the raw
    // bytes where there is none. Answers with the draft, still "reading".
    app.post(
      '/api/staff/paper-forms',
      { config: limited, schema: { response: { 200: PaperFormDraft } } },
      async (request) => {
        const who = actor(request);
        const text = PaperFormTextRequest.safeParse(request.body);
        const attach = AttachUploadRequest.safeParse(request.body);
        let id: string;
        if (text.success) {
          id = await withTenant(db, who.orgId, (tx) =>
            insertDraft(tx, who, { text: text.data.text }),
          );
        } else if (attach.success) {
          requireDirect(storage);
          const [row] = await withTenant(db, who.orgId, (tx) =>
            openPending(tx, [attach.data.uploadId]),
          );
          if (!row || row.scope !== 'paper_form') throw UPLOAD_USED();
          // Outside any transaction: the bucket is never waited on holding one.
          const confirmation = await confirmUpload(storage, row);
          if (confirmation.result === 'refused') {
            await refuse(db, storage, [row], request.log);
            throw badRequest('Send a photo or a PDF');
          }
          if (confirmation.result === 'waiting')
            throw new HttpError(
              503,
              'storage_unavailable',
              'We could not save your file. Try again in a minute.',
            );
          id = await withTenant(db, who.orgId, async (tx) => {
            await lockOpenUpload(tx, row.id, row.storage_key);
            const draftId = await insertDraft(tx, who, {
              contentType: row.content_type as 'application/pdf',
              sizeBytes: row.size_bytes,
              // The copy the server checked and hashed (decision 0058).
              sha256: confirmation.stored.sha256,
              storageKey: confirmation.stored.key,
            });
            if (!(await markAttached(tx, row.id, { paperFormDraftId: draftId })))
              throw UPLOAD_USED();
            await retireUploadedObject(tx, row.storage_key);
            return draftId;
          });
        } else if (Buffer.isBuffer(request.body)) {
          const data = request.body;
          if (data.length > UPLOAD_MAX_BYTES) throw badRequest('The file is larger than 8 MB');
          const kind = inlineForm(data);
          id = await withTenant(db, who.orgId, (tx) =>
            insertDraft(tx, who, {
              contentType: kind.contentType,
              sizeBytes: data.length,
              sha256: kind.sha256,
              data,
            }),
          );
        } else {
          throw badRequest('Send a photo, a PDF or the text of your form');
        }
        // Read back first: the answer always says "reading", however fast the reader.
        const draft = await withTenant(db, who.orgId, (tx) => getDraft(tx, id));
        startReading(who.orgId, id);
        return draft;
      },
    );

    app.get(
      '/api/staff/paper-forms/:draftId',
      { config: keepers, schema: { params: Params, response: { 200: PaperFormDraft } } },
      async (request) =>
        withTenant(db, actor(request).orgId, (tx) => getDraft(tx, request.params.draftId)),
    );

    // The photo or PDF as sent: always a download, never shown in the page.
    app.get(
      '/api/staff/paper-forms/:draftId/form',
      { config: { ...keepers, file: true }, schema: { params: Params } },
      async (request, reply) => {
        const file = await withTenant(db, actor(request).orgId, (tx) =>
          draftFile(tx, request.params.draftId),
        );
        const filename = file.content_type === 'application/pdf' ? 'form.pdf' : 'form';
        if (file.storage_key)
          return redirectToStoredFile(reply, storage, {
            storageKey: file.storage_key,
            contentType: file.content_type,
            filename,
          });
        return reply
          .type(file.content_type)
          .header('content-disposition', `attachment; filename="${filename}"`)
          .header('content-security-policy', "sandbox; default-src 'none'")
          .header('x-content-type-options', 'nosniff')
          .header('cache-control', 'private, no-store')
          .send(file.data);
      },
    );

    // The owner looked at a visitor type as a visitor would see it.
    app.post(
      '/api/staff/paper-forms/:draftId/types/:key/preview',
      { config: keepers, schema: { params: TypeParams, response: { 200: PaperFormDraft } } },
      async (request) => {
        const who = actor(request);
        return withTenant(db, who.orgId, (tx) =>
          markPreviewed(tx, who, request.params.draftId, request.params.key),
        );
      },
    );

    // Adds one previewed visitor type to the site: from here it is live.
    app.post(
      '/api/staff/paper-forms/:draftId/types/:key/approve',
      { config: keepers, schema: { params: TypeParams, response: { 200: PaperFormDraft } } },
      async (request) => {
        const who = actor(request);
        return withTenant(db, who.orgId, (tx) =>
          approveType(tx, who, request.params.draftId, request.params.key),
        );
      },
    );

    // Deletes the draft and its form now, rather than in 24 hours.
    app.delete(
      '/api/staff/paper-forms/:draftId',
      { config: keepers, schema: { params: Params, response: { 200: PaperFormDrafts } } },
      async (request) => {
        const who = actor(request);
        return withTenant(db, who.orgId, async (tx) => {
          await discardDraft(tx, who, request.params.draftId);
          return listDrafts(tx);
        });
      },
    );

    done();
  };
