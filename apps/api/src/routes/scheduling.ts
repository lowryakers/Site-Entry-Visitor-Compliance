// Appointment scheduling (decision 0047): the public booking page, a booking's
// two links, the visitor flow's pre-fill, and the site's schedule.
//
// Every route is registered whatever the SCHEDULING_ENABLED flag says, so the
// route invariants list each one; with the flag off, each answers 404 exactly
// like an unknown token. A site that has not switched booking on answers 404
// too (the resolver functions only see enabled sites).
import {
  AttachUploadRequest,
  BookingUploadRequest,
  UploadRetryRequest,
  UploadTicket,
  BookingPage,
  BookingPrefill,
  BookingToken,
  BookRequest,
  BookResult,
  DetailsUpdate,
  DetailsView,
  DoorUpdate,
  DOCUMENT_MAX_BYTES,
  ManageView,
  RescheduleRequest,
  ScheduleAction,
  ScheduleDay,
  ScheduleQuery,
  ScheduleSettings,
  ScheduleSettingsUpdate,
  SlotDays,
  SlotsQuery,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { getLogo } from '../domain/logo.ts';
import {
  act,
  addBillOfLading,
  book,
  bookingFile,
  bookingPage,
  cancelBooking,
  detailsView,
  getSettings,
  manageView,
  newPageLink,
  prefill,
  putSettings,
  reschedule,
  resolveBooking,
  resolvePage,
  scheduleDay,
  setDoor,
  slots,
  slotsForBooking,
  updateDetails,
} from '../domain/scheduling.ts';
import { entryOf } from '../http/entry-auth.ts';
import { enforceUploadCap } from '../domain/documents.ts';
import {
  confirmUpload,
  insertPending,
  attachedToBooking,
  lockOpenUpload,
  markAttached,
  openPending,
  refuse,
  requireDirect,
  retireUploadedObject,
  retryUpload,
  ticketFor,
  UPLOAD_USED,
} from '../domain/uploads.ts';
import { insertBillOfLading, lockForFile } from '../domain/scheduling.ts';
import { redirectToStoredFile } from '../http/stored-file.ts';
import { postgresStorage } from '../storage/postgres.ts';
import type { Storage } from '../storage/index.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

const PageParams = z.object({ pageToken: z.string() });
const TokenParams = z.object({ token: z.string() });
const PrefillParams = z.object({ entryToken: z.string(), bookingToken: z.string() });
const BookingParams = z.object({ bookingId: z.uuid() });
const ActionParams = BookingParams.extend({ action: ScheduleAction });
const FileParams = z.object({ fileId: z.uuid() });
/** A bill of lading arrives as the raw body; its bytes decide what it is. */
const UPLOAD_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/octet-stream',
];
const EXTENSION: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });
const editors = { roles: ['owner', 'admin'] as const };

export interface SchedulingOptions {
  db: Database;
  publicUrl: string;
  /** SCHEDULING_ENABLED: off, every route here is a 404. */
  enabled: boolean;
  billingEnabled: boolean;
  documentsMaxPerDay: number | null;
  emailQueued: () => void;
  /** The file bucket (decision 0058). Absent: none, files inline. */
  storage?: Storage;
}

export const schedulingRoutes =
  (o: SchedulingOptions): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db, publicUrl } = o;
    const storage = o.storage ?? postgresStorage();
    /** Off is invisible: the same 404 as a token that does not exist. */
    const on = () => {
      if (!o.enabled) throw notFound();
    };
    const page = async (token: string) => {
      on();
      return resolvePage(db, token, o.billingEnabled);
    };
    const link = async (token: string, scope: 'manage' | 'details') => {
      on();
      if (!BookingToken.safeParse(token).success) throw notFound();
      const found = await resolveBooking(db, token, o.billingEnabled);
      // A details link opens nothing of the booker's; a manage link is not a details link.
      if (found.scope !== scope) throw notFound();
      return found;
    };
    const asUser = <T>(
      request: Parameters<typeof userOf>[0],
      work: Parameters<typeof withTenant<T>>[2],
    ) => {
      on();
      return withTenant(db, userOf(request).orgId, work);
    };
    const actor = (request: Parameters<typeof userOf>[0]) => {
      const { orgId, userId } = userOf(request);
      return { orgId, userId };
    };

    app.addContentTypeParser(
      UPLOAD_TYPES,
      { parseAs: 'buffer', bodyLimit: DOCUMENT_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    // ── The public booking page ───────────────────────────────────────────
    app.get(
      '/api/book/:pageToken',
      {
        config: { access: 'public', ...limit(120) },
        schema: { params: PageParams, response: { 200: BookingPage } },
      },
      async (request) => {
        const site = await page(request.params.pageToken);
        return withTenant(db, site.orgId, (tx) =>
          bookingPage(tx, site.locationId, request.params.pageToken),
        );
      },
    );

    app.get(
      '/api/book/:pageToken/logo',
      { config: { access: 'public', file: true, ...limit(120) }, schema: { params: PageParams } },
      async (request, reply) => {
        const site = await page(request.params.pageToken);
        const logo = await withTenant(db, site.orgId, getLogo);
        if (!logo) throw notFound('No logo');
        return reply
          .type(logo.content_type)
          .header('cache-control', 'public, max-age=604800')
          .send(logo.data);
      },
    );

    app.get(
      '/api/book/:pageToken/slots',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: PageParams, querystring: SlotsQuery, response: { 200: SlotDays } },
      },
      async (request) => {
        const site = await page(request.params.pageToken);
        return withTenant(db, site.orgId, (tx) => slots(tx, site.locationId, request.query.kind));
      },
    );

    app.post(
      '/api/book/:pageToken/bookings',
      {
        config: { access: 'public', ...limit(10) },
        schema: { params: PageParams, body: BookRequest, response: { 200: BookResult } },
      },
      async (request) => {
        const site = await page(request.params.pageToken);
        const result = await withTenant(db, site.orgId, (tx) =>
          book(tx, site, request.body, publicUrl),
        );
        o.emailQueued();
        return result;
      },
    );

    // ── The booker's link: change the time, cancel ────────────────────────
    app.get(
      '/api/bookings/manage/:token',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: ManageView } },
      },
      async (request) => {
        const found = await link(request.params.token, 'manage');
        return withTenant(db, found.orgId, (tx) => manageView(tx, found.bookingId));
      },
    );

    app.get(
      '/api/bookings/manage/:token/slots',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: SlotDays } },
      },
      async (request) => {
        const found = await link(request.params.token, 'manage');
        return withTenant(db, found.orgId, (tx) => slotsForBooking(tx, found.bookingId));
      },
    );

    app.post(
      '/api/bookings/manage/:token/reschedule',
      {
        config: { access: 'public', ...limit(10) },
        schema: { params: TokenParams, body: RescheduleRequest, response: { 200: ManageView } },
      },
      async (request) => {
        const found = await link(request.params.token, 'manage');
        const view = await withTenant(db, found.orgId, (tx) =>
          reschedule(tx, found.bookingId, request.body.startsAt, request.params.token, publicUrl),
        );
        o.emailQueued();
        return view;
      },
    );

    app.post(
      '/api/bookings/manage/:token/cancel',
      {
        config: { access: 'public', ...limit(10) },
        schema: { params: TokenParams, response: { 200: ManageView } },
      },
      async (request) => {
        const found = await link(request.params.token, 'manage');
        const view = await withTenant(db, found.orgId, async (tx) => {
          await cancelBooking(tx, found.bookingId, { type: 'booker' });
          return manageView(tx, found.bookingId);
        });
        o.emailQueued();
        return view;
      },
    );

    // ── The forwardable link: driver and bill of lading ───────────────────
    app.get(
      '/api/bookings/details/:token',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: DetailsView } },
      },
      async (request) => {
        const found = await link(request.params.token, 'details');
        return withTenant(db, found.orgId, (tx) =>
          detailsView(tx, found.bookingId, request.params.token, publicUrl, storage.mode),
        );
      },
    );

    app.put(
      '/api/bookings/details/:token',
      {
        config: { access: 'public', ...limit(20) },
        schema: { params: TokenParams, body: DetailsUpdate, response: { 200: DetailsView } },
      },
      async (request) => {
        const found = await link(request.params.token, 'details');
        return withTenant(db, found.orgId, async (tx) => {
          await updateDetails(tx, found.bookingId, request.body);
          return detailsView(tx, found.bookingId, request.params.token, publicUrl, storage.mode);
        });
      },
    );

    app.post(
      '/api/bookings/details/:token/bol',
      {
        config: { access: 'public', ...limit(10) },
        schema: { params: TokenParams, response: { 200: DetailsView } },
      },
      async (request) => {
        const found = await link(request.params.token, 'details');
        // A file already sent to the bucket (decision 0058): checked there
        // first, outside any transaction; then only rows are written.
        const attach = AttachUploadRequest.safeParse(request.body);
        if (attach.success) {
          requireDirect(storage);
          // The verifier may have attached it already (it checks a booking's
          // uploads every minute): then the carrier gets the file, not an error.
          const alreadyAttached = (tx: TenantTx) =>
            attachedToBooking(tx, attach.data.uploadId, found.bookingId);
          const view = (tx: TenantTx) =>
            detailsView(tx, found.bookingId, request.params.token, publicUrl, storage.mode);
          const [row] = await withTenant(db, found.orgId, (tx) =>
            openPending(tx, [attach.data.uploadId]),
          );
          if (!row || row.scope !== 'booking' || row.booking_id !== found.bookingId) {
            const done = await withTenant(db, found.orgId, async (tx) =>
              (await alreadyAttached(tx)) ? view(tx) : null,
            );
            if (done) return done;
            throw UPLOAD_USED();
          }
          const confirmation = await confirmUpload(storage, row);
          if (confirmation.result === 'refused') {
            await refuse(db, storage, [row], request.log);
            throw badRequest('The bill of lading must be a photo or a PDF');
          }
          return withTenant(db, found.orgId, async (tx) => {
            // Only the key that was checked, and only if it is still the slot's newest.
            try {
              await lockOpenUpload(
                tx,
                row.id,
                confirmation.result === 'verified' ? row.storage_key : undefined,
              );
            } catch (err) {
              // The verifier attached it while this request checked it: its
              // record stands, and this request's own copy is not needed.
              if (!(await alreadyAttached(tx))) throw err;
              if (confirmation.result === 'verified')
                await retireUploadedObject(tx, confirmation.stored.key);
              return view(tx);
            }
            if (confirmation.result === 'verified') {
              const bookingFileId = await insertBillOfLading(
                tx,
                { id: found.bookingId, org_id: found.orgId },
                {
                  // The copy the server checked and hashed (decision 0058).
                  stored: {
                    key: confirmation.stored.key,
                    size: row.size_bytes,
                    sha256: confirmation.stored.sha256,
                    contentType: row.content_type,
                  },
                },
              );
              if (!(await markAttached(tx, row.id, { bookingFileId }))) throw UPLOAD_USED();
              await retireUploadedObject(tx, row.storage_key);
            }
            return view(tx);
          });
        }
        const file = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        return withTenant(db, found.orgId, async (tx) => {
          await addBillOfLading(tx, found.bookingId, file, o.documentsMaxPerDay);
          return detailsView(tx, found.bookingId, request.params.token, publicUrl, storage.mode);
        });
      },
    );

    // A bill of lading's file, before it is sent (decision 0058): the same
    // checks as today (the booking's three files, the site's daily cap, the
    // rate limit), then a signed PUT straight to the bucket.
    app.post(
      '/api/bookings/details/:token/bol/uploads',
      {
        config: { access: 'public', ...limit(10) },
        schema: {
          params: TokenParams,
          body: BookingUploadRequest,
          response: { 200: UploadTicket },
        },
      },
      async (request) => {
        const found = await link(request.params.token, 'details');
        requireDirect(storage);
        const body = request.body;
        const pending = await withTenant(db, found.orgId, async (tx) => {
          const row = await lockForFile(tx, found.bookingId);
          if (o.documentsMaxPerDay !== null)
            await enforceUploadCap(tx, row.location_id, 1, o.documentsMaxPerDay);
          return insertPending(tx, {
            orgId: found.orgId,
            locationId: row.location_id,
            scope: 'booking',
            kind: 'bill_of_lading',
            contentType: body.contentType,
            size: body.size,
            sha256: body.sha256,
            bookingId: found.bookingId,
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
      '/api/bookings/details/:token/bol/uploads/retry',
      {
        config: { access: 'public', ...limit(10) },
        schema: { params: TokenParams, body: UploadRetryRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        const found = await link(request.params.token, 'details');
        return retryUpload(
          db,
          storage,
          found.orgId,
          request.body.uploadId,
          (row) => row.scope === 'booking' && row.booking_id === found.bookingId,
        );
      },
    );

    // ── The visitor flow's pre-fill from a details link ───────────────────
    app.get(
      '/api/entry/:entryToken/bookings/:bookingToken',
      {
        config: { access: 'entry', ...limit(60) },
        schema: { params: PrefillParams, response: { 200: BookingPrefill } },
      },
      async (request) => {
        on();
        if (!BookingToken.safeParse(request.params.bookingToken).success) throw notFound();
        return prefill(db, entryOf(request), request.params.bookingToken);
      },
    );

    // ── The site's schedule: any role, since the dock runs it ─────────────
    app.get(
      '/api/staff/schedule',
      {
        config: { access: 'user' },
        schema: { querystring: ScheduleQuery, response: { 200: ScheduleDay } },
      },
      async (request) => asUser(request, (tx) => scheduleDay(tx, request.query.date)),
    );

    app.get(
      '/api/staff/schedule/settings',
      { config: { access: 'user', ...editors }, schema: { response: { 200: ScheduleSettings } } },
      async (request) => asUser(request, (tx) => getSettings(tx, actor(request).orgId, publicUrl)),
    );

    app.put(
      '/api/staff/schedule/settings',
      {
        config: { access: 'user', ...editors },
        schema: { body: ScheduleSettingsUpdate, response: { 200: ScheduleSettings } },
      },
      async (request) =>
        asUser(request, (tx) => putSettings(tx, actor(request), request.body, publicUrl)),
    );

    app.post(
      '/api/staff/schedule/settings/new-link',
      { config: { access: 'user', ...editors }, schema: { response: { 200: ScheduleSettings } } },
      async (request) => asUser(request, (tx) => newPageLink(tx, actor(request), publicUrl)),
    );

    app.post(
      '/api/staff/schedule/:bookingId/:action',
      {
        config: { access: 'user' },
        schema: { params: ActionParams, response: { 200: z.object({ ok: z.literal(true) }) } },
      },
      async (request) => {
        await asUser(request, (tx) =>
          act(tx, actor(request), request.params.bookingId, request.params.action),
        );
        o.emailQueued();
        return { ok: true as const };
      },
    );

    app.put(
      '/api/staff/schedule/:bookingId/door',
      {
        config: { access: 'user' },
        schema: {
          params: BookingParams,
          body: DoorUpdate,
          response: { 200: z.object({ ok: z.literal(true) }) },
        },
      },
      async (request) => {
        await asUser(request, (tx) =>
          setDoor(tx, actor(request), request.params.bookingId, request.body.door),
        );
        return { ok: true as const };
      },
    );

    // A carrier's uploaded file, opened by staff: as the documents route, never scripted.
    app.get(
      '/api/staff/booking-files/:fileId',
      { config: { access: 'user', file: true }, schema: { params: FileParams } },
      async (request, reply) => {
        const file = await asUser(request, (tx) => bookingFile(tx, request.params.fileId));
        // In the bucket (decision 0058): after the transaction, a 60-second link.
        if (file.storage_key)
          return redirectToStoredFile(reply, storage, {
            storageKey: file.storage_key,
            contentType: file.content_type,
            filename: `bill-of-lading.${EXTENSION[file.content_type] ?? 'bin'}`,
          });
        return reply
          .type(file.content_type)
          .header(
            'content-disposition',
            `inline; filename="bill-of-lading.${EXTENSION[file.content_type] ?? 'bin'}"`,
          )
          .header('content-security-policy', "sandbox; default-src 'none'; img-src 'self'")
          .header('x-content-type-options', 'nosniff')
          .header('cache-control', 'private, no-store')
          .send(file.data);
      },
    );

    done();
  };
