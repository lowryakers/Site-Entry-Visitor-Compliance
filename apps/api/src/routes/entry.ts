// The public sign-in surface, reached by scanning a site's QR code. Narrow on
// purpose: a visitor can load the site's sign-in form, sign in, see their own
// pass and sign out. Nothing here lists who else is on site, or anyone's data.
import {
  DOCUMENT_MAX_BYTES,
  EntryConfig,
  EntryUploadRequest,
  UploadRetryRequest,
  UploadTicket,
  type LocalizedText,
  EntryDocument,
  ReturningRequest,
  ReturningResponse,
  ScreeningRequest,
  ScreeningResponse,
  SignInRequest,
  SignInResponse,
  VisitPass,
  OfflineBatchRequest,
  OfflineSignOutRequest,
  OfflineBatchResponse,
  OFFLINE_EXPIRE_DAYS,
  signInBodyLimit,
  type OfflineSignInData,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  enforceUploadCap,
  expiredDocumentsPolicy,
  documentOnFile,
  type CheckedUploads,
} from '../domain/documents.ts';
import {
  confirmAll,
  insertPending,
  openPending,
  readPending,
  refuse,
  requireDirect,
  retryAfterSignIn,
  retryUpload,
  ticketFor,
  UPLOAD_USED,
} from '../domain/uploads.ts';
import { postgresStorage } from '../storage/postgres.ts';
import type { Storage } from '../storage/index.ts';
import {
  checkScreening,
  getPass,
  livePass,
  passEnded,
  loadEntryConfig,
  returningCover,
  signIn,
  signOutOffline,
  signOutSelf,
} from '../domain/visits.ts';
import { entryOf } from '../http/entry-auth.ts';
import { hashToken } from '../domain/tokens.ts';
import { clientAddress } from '../http/client-address.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { demoCaps } from '../domain/demo-caps.ts';
import {
  alreadyReceived,
  KeptRefusal,
  keptNotRefused,
  refuseKept,
  signInOffline,
} from '../domain/offline-sign-in.ts';

const EntryParams = z.object({ entryToken: z.string() });
const DocumentParams = EntryParams.extend({
  documentToken: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
});
// A sign-in may carry a document photo or PDF, base64-encoded (a third larger).
const SIGN_IN_BODY_LIMIT = signInBodyLimit(DOCUMENT_MAX_BYTES);
const PassParams = EntryParams.extend({ passToken: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });

/**
 * Where the site needs the document before entry and the bucket could not
 * confirm it in time (decision 0058): a plain answer, never a 500 or a spinner.
 */
export const STORAGE_UNAVAILABLE: Required<LocalizedText> = {
  en: 'We could not save your document. Try again, or ask your host to let you in.',
  es: 'No pudimos guardar su documento. Inténtelo de nuevo o pida a su anfitrión que le deje entrar.',
};
/** Seconds the phone is told to wait before trying again. */
export const STORAGE_RETRY_AFTER_SECONDS = 10;

// Per IP, per minute. Generous for a real visitor (a whole crew signing in from
// one site's Wi-Fi), tight for anyone scripting against the endpoint.
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

// The returning check (decision 0035) is read-only and cheap, and a whole crew
// on one site's Wi-Fi asks it at shift change, so one address may ask it often.
// Each phone (its returning token, from that address) has its own small
// allowance: a phone that asks too often waits, and the crew around it does
// not. The ceiling per address still stops anyone trying tokens in bulk; a
// token is random and covers nothing without its own email.
export const RETURNING_PER_ADDRESS = 300;
export const RETURNING_PER_PHONE = 10;

export const entryRoutes =
  (
    db: Database,
    emailQueued: () => void = () => undefined,
    options: {
      documentsMaxPerDay?: number | null;
      schedulingEnabled?: boolean;
      trustProxy?: boolean;
      /** The file bucket (decision 0058). Absent: none, files inline. */
      storage?: Storage;
      /** AI reading is on (decision 0108): certificates are read as they are chosen (0109). */
      aiReading?: boolean;
      /** The clock a pass link's end is read on (decision 0130; tests move it). Absent: the real one. */
      now?: () => Date;
    } = {},
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const now = options.now ?? (() => new Date());
    // The demo site's caps (decision 0049); only demo check-ins count.
    const caps = demoCaps(db);
    const storage = options.storage ?? postgresStorage();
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
            storage.mode,
            options.aiReading === true,
          ),
        );
      },
    );

    app.post(
      '/api/entry/:entryToken/visits',
      {
        // Each answer from here is one check-in started (decision 0075).
        config: { access: 'entry', checkInStart: true, ...limit(30) },
        bodyLimit: SIGN_IN_BODY_LIMIT,
        schema: { params: EntryParams, body: SignInRequest, response: { 200: SignInResponse } },
      },
      async (request, reply) => {
        const entry = entryOf(request);
        if (entry.demo) {
          // A demo takes no documents, even posted directly: none is stored.
          if (request.body.documents.length) throw badRequest('The demo takes no documents.');
          await caps.take(clientAddress(request, options.trustProxy === true));
        }
        // Files sent to the bucket are checked there first, before any
        // transaction opens, within 3 seconds in all (decision 0058).
        const uploads: CheckedUploads = new Map();
        const named = request.body.documents.flatMap((d) => ('uploadId' in d ? [d] : []));
        if (named.length) {
          requireDirect(storage);
          const { rows, policy } = await withTenant(db, entry.orgId, async (tx) => ({
            rows: await openPending(
              tx,
              named.map((d) => d.uploadId),
            ),
            policy: await expiredDocumentsPolicy(tx),
          }));
          for (const d of named) {
            const row = rows.find((r) => r.id === d.uploadId);
            if (
              !row ||
              row.scope !== 'entry' ||
              row.location_id !== entry.locationId ||
              row.visit_id !== null ||
              row.kind !== d.kind
            )
              throw UPLOAD_USED();
          }
          const checked = await confirmAll(storage, rows);
          const refused = rows.filter((r) => checked.get(r.id)?.result === 'refused');
          if (refused.length) {
            await refuse(db, storage, refused, request.log);
            throw badRequest('The document must be a photo or a PDF');
          }
          // The site stops entry without a current document: it has to be on
          // file now, so a bucket that did not confirm it is a clear 503.
          if (policy === 'block' && rows.some((r) => checked.get(r.id)?.result !== 'verified')) {
            void reply.header('retry-after', String(STORAGE_RETRY_AFTER_SECONDS));
            throw new HttpError(
              503,
              'storage_unavailable',
              STORAGE_UNAVAILABLE[request.body.language] ?? STORAGE_UNAVAILABLE.en,
            );
          }
          for (const r of rows) {
            const confirmation = checked.get(r.id);
            if (confirmation) uploads.set(r.id, { row: r, confirmation });
          }
        }
        const result = await withTenant(db, entry.orgId, (tx) =>
          signIn(
            tx,
            entry,
            request.body,
            {
              documentsMaxPerDay: options.documentsMaxPerDay ?? null,
              schedulingEnabled: options.schedulingEnabled === true,
            },
            new Date(),
            uploads,
          ),
        );
        // The visit is saved: this check-in finished (decision 0075).
        if (result.outcome === 'signed_in') request.checkInFinished = true;
        // A host may be waiting on this; send now rather than at the next tick.
        if (request.body.hostId) emailQueued();
        return result;
      },
    );

    /**
     * The files a kept sign-in names by upload id (decisions 0090, 0094): sent
     * to the bucket while there was signal, before the sign-in was kept. Each
     * must be this site's, from a QR or kiosk page, of the kind named, and not
     * attached to anything, or the sign-in is refused. One still open is
     * checked in the bucket, as for a sign-in with signal (decision 0058), and
     * the server's own copy and hash are what is stored. A file the bucket
     * refuses (not a photo or PDF), or one whose hold ran out before the
     * sign-in arrived (swept, or about to be), is left out: the person is
     * already inside, and the visit shows the document as missing.
     */
    async function keptFiles(entry: ReturnType<typeof entryOf>, signIn: OfflineSignInData) {
      const named = signIn.documents.flatMap((d) => ('uploadId' in d ? [d] : []));
      const uploads: CheckedUploads = new Map();
      if (!named.length) return { documents: signIn.documents, uploads };
      requireDirect(storage);
      const ids = named.map((d) => d.uploadId);
      const { all, open } = await withTenant(db, entry.orgId, async (tx) => ({
        all: await readPending(tx, ids),
        open: await openPending(tx, ids),
      }));
      for (const d of named) {
        // Another site's upload is not even visible here (row-level security).
        const row = all.find((r) => r.id === d.uploadId);
        if (
          !row ||
          row.scope !== 'entry' ||
          row.location_id !== entry.locationId ||
          row.visit_id !== null ||
          row.booking_id !== null ||
          row.state === 'attached' ||
          row.kind !== d.kind
        )
          throw refuseKept('upload_not_ours');
      }
      const checked = await confirmAll(storage, open);
      const refused = open.filter((r) => checked.get(r.id)?.result === 'refused');
      if (refused.length) await refuse(db, storage, refused, app.log);
      for (const r of open) {
        const confirmation = checked.get(r.id);
        if (confirmation && confirmation.result !== 'refused')
          uploads.set(r.id, { row: r, confirmation });
      }
      return {
        documents: signIn.documents.filter((d) => !('uploadId' in d) || uploads.has(d.uploadId)),
        uploads,
      };
    }

    // Sign-ins a kiosk tablet finished with no signal, sent when the signal is
    // back (decision 0090), oldest first. Each is stored in its own
    // transaction: one refused does not hold back the rest. Sent again, each
    // gives the same answer and is stored once.
    app.post(
      '/api/entry/:entryToken/offline-visits',
      {
        config: { access: 'entry', ...limit(30) },
        bodyLimit: SIGN_IN_BODY_LIMIT,
        schema: {
          params: EntryParams,
          body: OfflineBatchRequest,
          response: { 200: OfflineBatchResponse },
        },
      },
      async (request) => {
        const entry = entryOf(request);
        const results: OfflineBatchResponse['results'] = [];
        for (const signIn of request.body.signIns) {
          try {
            // Sent before: the same answer, without touching its files again.
            const earlier = await withTenant(db, entry.orgId, (tx) =>
              alreadyReceived(tx, signIn.clientId),
            );
            if (earlier) {
              results.push(earlier);
              continue;
            }
            const { documents, uploads } = await keptFiles(entry, signIn);
            results.push(
              await withTenant(db, entry.orgId, (tx) =>
                signInOffline(
                  tx,
                  entry,
                  { ...signIn, documents },
                  { documentsMaxPerDay: options.documentsMaxPerDay ?? null },
                  new Date(),
                  uploads,
                ),
              ),
            );
          } catch (e) {
            // The demo: nothing in the batch can be stored. Anything
            // unexpected is the server's, and the device keeps the rest.
            if (!(e instanceof HttpError) || e.statusCode === 403) throw e;
            // A send the device gave up may have been stored meanwhile, by
            // another request for the same id (decision 0120): its file is then
            // attached, and this one finds it used. The stored visit is the
            // answer, never a refusal the device would keep as unsent.
            const stored = await withTenant(db, entry.orgId, (tx) =>
              alreadyReceived(tx, signIn.clientId),
            );
            if (stored) {
              results.push(stored);
              continue;
            }
            // Only a reason decision 0090 allows refuses a kept sign-in: the
            // device keeps a refused one, marked, and never sends it again.
            // Anything else is the server's, and the device sends it later.
            if (!(e instanceof KeptRefusal)) throw keptNotRefused(e);
            results.push({
              clientId: signIn.clientId,
              error: { code: e.code, message: e.message },
            });
          }
        }
        return { results };
      },
    );

    // The screening answers, when the visitor continues from the questions
    // (decision 0091): a stop ends the sign-in there, before any document,
    // agreement or signature. The same check, record and host notice as a
    // stop at sign-in, which still checks the answers again. Rate-limited as
    // sign-in. A stop here is a check-in started and refused (decision 0075);
    // one that passes is counted when it signs in.
    app.post(
      '/api/entry/:entryToken/screening',
      {
        config: { access: 'entry', ...limit(30) },
        schema: {
          params: EntryParams,
          body: ScreeningRequest,
          response: { 200: ScreeningResponse },
        },
      },
      async (request) => {
        const entry = entryOf(request);
        const result = await withTenant(db, entry.orgId, (tx) =>
          checkScreening(tx, entry, request.body),
        );
        if (result.outcome === 'blocked') {
          request.checkInStopped = true;
          if (request.body.hostId) emailQueued();
        }
        return result;
      },
    );

    // A document's file, before sign-in (decision 0058): checked against the
    // same rules as at sign-in (the cap, the demo, the rate limit), then a
    // signed PUT straight to the bucket. The file never passes through here.
    app.post(
      '/api/entry/:entryToken/uploads',
      {
        config: { access: 'entry', ...limit(30) },
        schema: { params: EntryParams, body: EntryUploadRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        const entry = entryOf(request);
        requireDirect(storage);
        if (entry.demo) throw badRequest('The demo takes no documents.');
        const body = request.body;
        const pending = await withTenant(db, entry.orgId, async (tx) => {
          const type = await tx
            .selectFrom('visitor_types')
            .select('id')
            .where('active', '=', true)
            .where(sql<boolean>`${body.kind} = ANY (documents)`)
            .executeTakeFirst();
          if (!type) throw badRequest('That document is not asked for here');
          if (options.documentsMaxPerDay != null)
            await enforceUploadCap(
              tx,
              entry.locationId,
              1,
              options.documentsMaxPerDay,
              (await expiredDocumentsPolicy(tx)) !== 'block',
            );
          // A kiosk tablet (decision 0090) or a visitor's phone (decision
          // 0094) may keep the sign-in that names this file until the signal
          // is back: the file is held as long.
          return insertPending(tx, {
            orgId: entry.orgId,
            locationId: entry.locationId,
            scope: 'entry',
            kind: body.kind,
            contentType: body.contentType,
            size: body.size,
            sha256: body.sha256,
            expiresOn: body.expiresOn,
            heldDays: OFFLINE_EXPIRE_DAYS,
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

    // The same file slot again, after a failed send: a new signed PUT. A POST,
    // so the upload id never sits in a URL or a log line.
    app.post(
      '/api/entry/:entryToken/uploads/retry',
      {
        config: { access: 'entry', ...limit(30) },
        schema: { params: EntryParams, body: UploadRetryRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        const entry = entryOf(request);
        if (entry.demo) throw badRequest('The demo takes no documents.');
        return retryUpload(
          db,
          storage,
          entry.orgId,
          request.body.uploadId,
          (row) => row.scope === 'entry' && row.location_id === entry.locationId,
        );
      },
    );

    // A returning visitor's phone asks what it need not ask again (decision
    // 0035). A POST, so the token never sits in a URL or a log line.
    const perPhone = app.createRateLimit({
      max: RETURNING_PER_PHONE,
      timeWindow: '1 minute',
      keyGenerator: (request) =>
        `returning:${clientAddress(request, options.trustProxy === true)}:${hashToken(
          (request.body as { token: string }).token,
        )}`,
    });
    app.post(
      '/api/entry/:entryToken/returning',
      {
        config: { access: 'entry', ...limit(RETURNING_PER_ADDRESS) },
        schema: {
          params: EntryParams,
          body: ReturningRequest,
          response: { 200: ReturningResponse },
        },
      },
      async (request, reply) => {
        const phone = await perPhone(request);
        if (!phone.isAllowed && phone.isExceeded) {
          void reply.header('retry-after', String(phone.ttlInSeconds));
          throw new HttpError(
            429,
            'rate_limited',
            'Too many requests. Wait a moment and try again.',
          );
        }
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

    // After sign-in, a retry for a document still pending comes from the
    // visitor's own pass for that visit (decision 0058): a new object key each
    // time, the old one superseded. 410 for a pass that ended or never existed
    // (decision 0130), 404 for another visit's upload, 409 once the file is
    // received, 429 past 5 a visit in an hour.
    app.post(
      '/api/entry/:entryToken/passes/:passToken/uploads/retry',
      {
        config: { access: 'entry', ...limit(10) },
        schema: { params: PassParams, body: UploadRetryRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        const entry = entryOf(request);
        if (entry.demo) throw badRequest('The demo takes no documents.');
        const visit = await withTenant(db, entry.orgId, (tx) =>
          livePass(tx, hashToken(request.params.passToken), now())
            .select('v.id')
            .where('v.location_id', '=', entry.locationId)
            .executeTakeFirst(),
        );
        if (!visit) throw passEnded();
        return retryAfterSignIn(db, storage, entry.orgId, visit.id, request.body.uploadId);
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
        return withTenant(db, entry.orgId, (tx) =>
          getPass(tx, entry, request.params.passToken, now()),
        );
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
          signOutSelf(tx, entry, request.params.passToken, now()),
        );
      },
    );

    // A sign-out the visitor's own phone kept with no signal (decision 0094),
    // sent when it has one: closed now, with the phone's time beside it. Sent
    // again, it changes nothing. 410 while the server has no such pass, or
    // once its link has ended (decision 0130).
    app.post(
      '/api/entry/:entryToken/passes/:passToken/offline-sign-out',
      {
        config: { access: 'entry', ...limit(30) },
        schema: { params: PassParams, body: OfflineSignOutRequest, response: { 200: VisitPass } },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) =>
          signOutOffline(tx, entry, request.params.passToken, request.body, now()),
        );
      },
    );

    done();
  };
