// "Want us to set this up?" (decision 0072). Owners and admins send, list and
// open the form; staff get 403, kiosks and hosts (no session) 401.
//
// With the bucket on (decision 0058) the file goes straight there, like every
// other upload: a ticket, the browser's PUT, then this API checks the object
// outside any transaction (size, type, first bytes), copies it to a key no
// signed PUT names, and only then records it. With the bucket off (no S3_*,
// development, tests, CI) the file is the raw request body and is kept in
// Postgres; the entry for it says which.
import {
  AttachUploadRequest,
  SETUP_FORM_MAX_BYTES,
  SetupFormQuery,
  SetupFormUploadRequest,
  SetupForms,
  UploadTicket,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  checkFilename,
  formsToday,
  inlineForm,
  listSetupForms,
  recordSetupForm,
  setupFormFile,
} from '../domain/setup-help.ts';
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

const keepers = { access: 'user', roles: ['owner', 'admin'] } as const;
const Params = z.object({ formId: z.uuid() });
/** Each form emails Entrisa, so a site sends a handful a day at most. */
export const SETUP_FORMS_PER_DAY = 5;

export const setupHelpRoutes =
  (deps: {
    db: Database;
    publicUrl: string;
    storage: Storage;
    emailQueued: () => void;
  }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db, storage } = deps;
    // Without a bucket the file is the raw body, one byte over the limit so a
    // file too large gets the plain message rather than the framework's.
    app.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: SETUP_FORM_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    const actor = (request: Parameters<typeof userOf>[0]) => {
      const { orgId, userId } = userOf(request);
      return { orgId, userId };
    };
    const tooMany = () =>
      new HttpError(429, 'rate_limited', 'That is enough forms for today. Try again tomorrow.');

    app.get(
      '/api/staff/setup-help/forms',
      { config: keepers, schema: { response: { 200: SetupForms } } },
      async (request) => withTenant(db, actor(request).orgId, listSetupForms),
    );

    // With the bucket on: where to send the file.
    app.post(
      '/api/staff/setup-help/forms/uploads',
      {
        config: { ...keepers, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { body: SetupFormUploadRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        requireDirect(storage);
        const who = actor(request);
        const body = request.body;
        checkFilename(body.filename);
        const pending = await withTenant(db, who.orgId, async (tx) => {
          if ((await formsToday(tx)) >= SETUP_FORMS_PER_DAY) throw tooMany();
          const home = await tx
            .selectFrom('locations')
            .select('id')
            .orderBy('created_at')
            .orderBy('id')
            .executeTakeFirstOrThrow();
          return insertPending(tx, {
            orgId: who.orgId,
            locationId: home.id,
            scope: 'setup',
            kind: 'setup_form',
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

    // The form itself: `{ uploadId }` once sent to the bucket, or the raw
    // bytes where there is none.
    app.post(
      '/api/staff/setup-help/forms',
      {
        config: { ...keepers, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { querystring: SetupFormQuery, response: { 200: SetupForms } },
      },
      async (request) => {
        const who = actor(request);
        const filename = checkFilename(request.query.filename);
        const attach = AttachUploadRequest.safeParse(request.body);
        if (attach.success) {
          requireDirect(storage);
          const [row] = await withTenant(db, who.orgId, (tx) =>
            openPending(tx, [attach.data.uploadId]),
          );
          if (!row || row.scope !== 'setup') throw UPLOAD_USED();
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
          const forms = await withTenant(db, who.orgId, async (tx) => {
            await lockOpenUpload(tx, row.id, row.storage_key);
            const id = await recordSetupForm(tx, deps, who, {
              filename,
              contentType: row.content_type as SetupForms[number]['contentType'],
              sizeBytes: row.size_bytes,
              // The copy the server checked and hashed (decision 0058).
              sha256: confirmation.stored.sha256,
              storageKey: confirmation.stored.key,
            });
            if (!(await markAttached(tx, row.id, { setupFormId: id }))) throw UPLOAD_USED();
            await retireUploadedObject(tx, row.storage_key);
            return listSetupForms(tx);
          });
          deps.emailQueued();
          return forms;
        }
        if (!Buffer.isBuffer(request.body)) throw badRequest('Send a photo or a PDF');
        const data = request.body;
        if (data.length > SETUP_FORM_MAX_BYTES) throw badRequest('The file is larger than 8 MB');
        const kind = inlineForm(data);
        const forms = await withTenant(db, who.orgId, async (tx) => {
          if ((await formsToday(tx)) >= SETUP_FORMS_PER_DAY) throw tooMany();
          await recordSetupForm(tx, deps, who, {
            filename,
            contentType: kind.contentType,
            sizeBytes: data.length,
            sha256: kind.sha256,
            data,
          });
          return listSetupForms(tx);
        });
        deps.emailQueued();
        return forms;
      },
    );

    // Always a download, never shown in the browser.
    app.get(
      '/api/staff/setup-help/forms/:formId',
      { config: { ...keepers, file: true }, schema: { params: Params } },
      async (request, reply) => {
        const who = actor(request);
        const file = await withTenant(db, who.orgId, (tx) =>
          setupFormFile(tx, who, request.params.formId),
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
