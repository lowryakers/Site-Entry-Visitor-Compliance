// The site's safety video (decision 0089).
//
// Staff (owners and admins, as Setup): the video's state, its upload, its
// captions, the "at the gate" switch, and a preview. With the bucket on, the
// MP4 goes straight there (decision 0058): a ticket, the browser's PUT, then
// this API checks the object outside any transaction (size up to 200 MB, its
// own first bytes an MP4's), copies it to a key no signed PUT names, hashes the
// copy, and only then records it. Without a bucket (development, tests, CI)
// the file is the raw request body, at most 20 MB, kept in Postgres.
//
// Visitors: from the poster (entry) or the invite link (public), a playback
// link that works 20 minutes (the bucket's signed GET, or without a bucket this
// API's own path, which answers byte ranges), and the captions as text/vtt
// from this origin. The invite page records a watch played to the end.
import {
  AttachUploadRequest,
  CAPTIONS_MAX_BYTES,
  CaptionsParams,
  SAFETY_VIDEO_INLINE_MAX_BYTES,
  SafetyVideoGateUpdate,
  SafetyVideoPlayback,
  SafetyVideoSettings,
  SafetyVideoUploadRequest,
  SafetyVideoWatchRequest,
  SafetyVideoWatchResponse,
  UploadTicket,
  VideoTicket,
  VideoTicketPage,
  VideoTicketStatus,
  VideoTicketStatusRequest,
  type Language,
} from '@app/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { inviteEnded, resolveInvite } from '../domain/invites.ts';
import {
  captionsText,
  checkCaptions,
  createTicket,
  openTicketLocation,
  recordTicketWatch,
  ticketPage,
  ticketStatus,
  inlineVideoRange,
  inlineVideoSize,
  isMp4,
  largeObjectBudgetMs,
  playbackFor,
  playbackSource,
  recordInviteWatch,
  recordVideo,
  removeVideo,
  setAtGate,
  setCaptions,
  videoMaxBytes,
  videoSettings,
} from '../domain/safety-video.ts';
import { primaryLocation, requireLive } from '../domain/scheduling.ts';
import { getBranding } from '../domain/branding.ts';
import { hashToken } from '../domain/tokens.ts';
import {
  CONFIRM_BUDGET_MS,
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
import { entryOf } from '../http/entry-auth.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { parseRange } from '../http/media-file.ts';
import { userOf } from '../http/user-auth.ts';
import type { Storage } from '../storage/index.ts';

const keepers = { access: 'user', roles: ['owner', 'admin'] } as const;
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });
const EntryParams = z.object({ entryToken: z.string() });
const TokenParams = z.object({ token: z.string() });
const EntryCaptionsParams = EntryParams.extend(CaptionsParams.shape);
const TokenCaptionsParams = TokenParams.extend(CaptionsParams.shape);

const NO_VIDEO = () => notFound('This site has no safety video');
const NOT_MP4 = () => badRequest('Send an MP4 video');

/** The same sandboxed headers as a stored document: never a page, never cached. */
function fileHeaders(reply: FastifyReply, type: string) {
  return reply
    .type(type)
    .header('content-disposition', 'inline')
    .header('content-security-policy', "sandbox; default-src 'none'")
    .header('x-content-type-options', 'nosniff')
    .header('cache-control', 'private, no-store')
    .header('referrer-policy', 'no-referrer');
}

/**
 * Without a bucket: the stored video, one byte range per request (phones
 * seek), 416 when out of range. Each range is read in SQL, never the whole file.
 */
async function sendInline(
  request: FastifyRequest,
  reply: FastifyReply,
  db: Database,
  orgId: string,
  locationId: string,
): Promise<FastifyReply> {
  const size = await withTenant(db, orgId, (tx) => inlineVideoSize(tx, locationId));
  if (size === null) throw NO_VIDEO();
  fileHeaders(reply, 'video/mp4').header('accept-ranges', 'bytes');
  const header = request.headers.range;
  const range = header ? parseRange(header, size) : null;
  if (range === 'bad')
    return reply
      .code(416)
      .header('content-range', `bytes */${String(size)}`)
      .send();
  const { start, end } = range ?? { start: 0, end: size - 1 };
  const part = await withTenant(db, orgId, (tx) => inlineVideoRange(tx, locationId, start, end));
  if (range)
    void reply
      .code(206)
      .header('content-range', `bytes ${String(start)}-${String(end)}/${String(size)}`);
  return reply.header('content-length', String(part.length)).send(part);
}

async function sendCaptions(
  reply: FastifyReply,
  db: Database,
  orgId: string,
  locationId: string,
  language: Language,
) {
  const text = await withTenant(db, orgId, (tx) => captionsText(tx, locationId, language));
  if (text === null) throw notFound('No captions');
  return fileHeaders(reply, 'text/vtt; charset=utf-8').send(text);
}

export const safetyVideoRoutes =
  (o: { db: Database; storage: Storage; billingEnabled: boolean }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db, storage } = o;
    // Without a bucket the video is the raw body, one byte over the limit so a
    // file too large gets the plain message rather than the framework's.
    app.addContentTypeParser(
      'video/mp4',
      { parseAs: 'buffer', bodyLimit: SAFETY_VIDEO_INLINE_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );
    app.addContentTypeParser(
      'text/vtt',
      { parseAs: 'buffer', bodyLimit: CAPTIONS_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    /** The staff member and the site Setup manages. */
    const who = async (request: FastifyRequest) => {
      const { orgId, userId } = userOf(request);
      const locationId = await withTenant(db, orgId, primaryLocation);
      return { orgId, userId, locationId };
    };
    const settings = (w: { orgId: string; locationId: string }) =>
      withTenant(db, w.orgId, (tx) => videoSettings(tx, w.locationId, storage));
    const notDemo = async (tx: TenantTx) => {
      const org = await tx.selectFrom('organizations').select('is_demo').executeTakeFirst();
      // The made-up demo site never has a video (decision 0089): its nightly
      // wipe keeps no evidence rows to remove.
      if (org?.is_demo) throw new HttpError(403, 'forbidden', 'The demo site has no safety video.');
    };

    // ── Staff ─────────────────────────────────────────────────────────────
    app.get(
      '/api/staff/safety-video',
      { config: keepers, schema: { response: { 200: SafetyVideoSettings } } },
      async (request) => settings(await who(request)),
    );

    // With the bucket on: where to send the MP4.
    app.post(
      '/api/staff/safety-video/uploads',
      {
        config: { ...keepers, ...limit(10) },
        schema: { body: SafetyVideoUploadRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        requireDirect(storage);
        const w = await who(request);
        const body = request.body;
        const pending = await withTenant(db, w.orgId, async (tx) => {
          await notDemo(tx);
          return insertPending(tx, {
            orgId: w.orgId,
            locationId: w.locationId,
            scope: 'video',
            kind: 'safety_video',
            contentType: 'video/mp4',
            size: body.size,
            sha256: null,
            addedBy: w.userId,
          });
        });
        return ticketFor(storage, {
          id: pending.id,
          key: pending.key,
          contentType: 'video/mp4',
          size: body.size,
        });
      },
    );

    // The video itself: `{ uploadId }` once sent to the bucket, or the raw
    // MP4 where there is none. A new version replaces the current one.
    app.post(
      '/api/staff/safety-video',
      {
        config: { ...keepers, ...limit(10) },
        schema: { response: { 200: SafetyVideoSettings } },
      },
      async (request) => {
        const w = await who(request);
        const attach = AttachUploadRequest.safeParse(request.body);
        if (attach.success) {
          requireDirect(storage);
          const [row] = await withTenant(db, w.orgId, (tx) =>
            openPending(tx, [attach.data.uploadId]),
          );
          if (!row || row.scope !== 'video') throw UPLOAD_USED();
          // Outside any transaction: the bucket is never waited on holding one.
          // Its copy and its hash each get time for its size (decision 0089).
          const confirmation = await confirmUpload(
            storage,
            row,
            CONFIRM_BUDGET_MS + 2 * largeObjectBudgetMs(row.size_bytes),
          );
          if (confirmation.result === 'refused') {
            await refuse(db, storage, [row], request.log);
            throw NOT_MP4();
          }
          if (confirmation.result === 'waiting')
            throw new HttpError(
              503,
              'storage_unavailable',
              'We could not save the video yet. Try again in a minute.',
            );
          await withTenant(db, w.orgId, async (tx) => {
            await lockOpenUpload(tx, row.id, row.storage_key);
            const video = await recordVideo(tx, w, {
              sizeBytes: row.size_bytes,
              // The copy the server checked and hashed (decision 0058).
              sha256: confirmation.stored.sha256,
              storageKey: confirmation.stored.key,
            });
            if (!(await markAttached(tx, row.id, { safetyVideoId: video.id }))) throw UPLOAD_USED();
            await retireUploadedObject(tx, row.storage_key);
          });
          return settings(w);
        }
        if (!Buffer.isBuffer(request.body)) throw NOT_MP4();
        const data = request.body;
        if (data.length > videoMaxBytes(storage))
          throw badRequest(
            `The video is larger than ${String(videoMaxBytes(storage) / 1024 / 1024)} MB`,
          );
        if (!isMp4(data.subarray(0, 4096))) throw NOT_MP4();
        await withTenant(db, w.orgId, async (tx) => {
          await notDemo(tx);
          await recordVideo(tx, w, {
            sizeBytes: data.length,
            sha256: createHash('sha256').update(data).digest('hex'),
            data,
          });
        });
        return settings(w);
      },
    );

    app.delete(
      '/api/staff/safety-video',
      { config: keepers, schema: { response: { 200: SafetyVideoSettings } } },
      async (request) => {
        const w = await who(request);
        await withTenant(db, w.orgId, (tx) => removeVideo(tx, w));
        return settings(w);
      },
    );

    app.put(
      '/api/staff/safety-video/at-gate',
      {
        config: keepers,
        schema: { body: SafetyVideoGateUpdate, response: { 200: SafetyVideoSettings } },
      },
      async (request) => {
        const w = await who(request);
        await withTenant(db, w.orgId, (tx) => setAtGate(tx, w, request.body.atGate));
        return settings(w);
      },
    );

    app.put(
      '/api/staff/safety-video/captions/:language',
      {
        config: { ...keepers, ...limit(20) },
        schema: { params: CaptionsParams, response: { 200: SafetyVideoSettings } },
      },
      async (request) => {
        const w = await who(request);
        if (!Buffer.isBuffer(request.body)) throw badRequest('Send a captions file (.vtt)');
        const text = checkCaptions(request.body);
        await withTenant(db, w.orgId, (tx) => setCaptions(tx, w, request.params.language, text));
        return settings(w);
      },
    );

    app.delete(
      '/api/staff/safety-video/captions/:language',
      {
        config: keepers,
        schema: { params: CaptionsParams, response: { 200: SafetyVideoSettings } },
      },
      async (request) => {
        const w = await who(request);
        await withTenant(db, w.orgId, (tx) => setCaptions(tx, w, request.params.language, null));
        return settings(w);
      },
    );

    // The preview staff play in Setup: the same links a visitor gets.
    app.get(
      '/api/staff/safety-video/playback',
      { config: keepers, schema: { response: { 200: SafetyVideoPlayback } } },
      async (request) => {
        const w = await who(request);
        const source = await withTenant(db, w.orgId, (tx) => playbackSource(tx, w.locationId));
        if (!source) throw NO_VIDEO();
        return playbackFor(storage, source, {
          file: '/api/staff/safety-video/file',
          captions: (l) => `/api/staff/safety-video/captions/${l}`,
        });
      },
    );
    app.get(
      '/api/staff/safety-video/file',
      { config: { ...keepers, file: true } },
      async (request, reply) => {
        const w = await who(request);
        return sendInline(request, reply, db, w.orgId, w.locationId);
      },
    );
    app.get(
      '/api/staff/safety-video/captions/:language',
      { config: { ...keepers, file: true }, schema: { params: CaptionsParams } },
      async (request, reply) => {
        const w = await who(request);
        return sendCaptions(reply, db, w.orgId, w.locationId, request.params.language);
      },
    );

    // ── At the gate (the poster's QR code) ────────────────────────────────
    const entryPaths = (token: string) => ({
      file: `/api/entry/${token}/safety-video/file`,
      captions: (l: Language) => `/api/entry/${token}/safety-video/captions/${l}`,
    });
    app.get(
      '/api/entry/:entryToken/safety-video',
      {
        config: { access: 'entry', ...limit(60) },
        schema: { params: EntryParams, response: { 200: SafetyVideoPlayback } },
      },
      async (request) => {
        const entry = entryOf(request);
        const source = await withTenant(db, entry.orgId, (tx) =>
          playbackSource(tx, entry.locationId),
        );
        if (!source || entry.demo) throw NO_VIDEO();
        return playbackFor(storage, source, entryPaths(request.params.entryToken));
      },
    );
    app.get(
      '/api/entry/:entryToken/safety-video/file',
      { config: { access: 'entry', file: true, ...limit(600) }, schema: { params: EntryParams } },
      async (request, reply) => {
        const entry = entryOf(request);
        return sendInline(request, reply, db, entry.orgId, entry.locationId);
      },
    );
    app.get(
      '/api/entry/:entryToken/safety-video/captions/:language',
      {
        config: { access: 'entry', file: true, ...limit(60) },
        schema: { params: EntryCaptionsParams },
      },
      async (request, reply) => {
        const entry = entryOf(request);
        return sendCaptions(reply, db, entry.orgId, entry.locationId, request.params.language);
      },
    );

    // ── Before arriving (the invite link) ─────────────────────────────────
    /** An open invite, and its site. */
    const openInvite = async (token: string) => {
      const found = await resolveInvite(db, token, o.billingEnabled);
      if (!found.open) throw inviteEnded();
      const row = await withTenant(db, found.orgId, (tx) =>
        tx
          .selectFrom('invites')
          .select('location_id')
          .where('id', '=', found.inviteId)
          .executeTakeFirstOrThrow(),
      );
      return { orgId: found.orgId, inviteId: found.inviteId, locationId: row.location_id };
    };
    const invitePaths = (token: string) => ({
      file: `/api/invites/${token}/safety-video/file`,
      captions: (l: Language) => `/api/invites/${token}/safety-video/captions/${l}`,
    });
    app.get(
      '/api/invites/:token/safety-video',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: SafetyVideoPlayback } },
      },
      async (request) => {
        const invite = await openInvite(request.params.token);
        const source = await withTenant(db, invite.orgId, (tx) =>
          playbackSource(tx, invite.locationId),
        );
        if (!source) throw NO_VIDEO();
        return playbackFor(storage, source, invitePaths(request.params.token));
      },
    );
    app.get(
      '/api/invites/:token/safety-video/file',
      { config: { access: 'public', file: true, ...limit(600) }, schema: { params: TokenParams } },
      async (request, reply) => {
        const invite = await openInvite(request.params.token);
        return sendInline(request, reply, db, invite.orgId, invite.locationId);
      },
    );
    app.get(
      '/api/invites/:token/safety-video/captions/:language',
      {
        config: { access: 'public', file: true, ...limit(60) },
        schema: { params: TokenCaptionsParams },
      },
      async (request, reply) => {
        const invite = await openInvite(request.params.token);
        return sendCaptions(reply, db, invite.orgId, invite.locationId, request.params.language);
      },
    );
    // Played to the end without skipping ahead, as the page's player measured it.
    app.post(
      '/api/invites/:token/safety-video/watched',
      {
        config: { access: 'public', ...limit(10) },
        schema: {
          params: TokenParams,
          body: SafetyVideoWatchRequest,
          response: { 200: SafetyVideoWatchResponse },
        },
      },
      async (request) => {
        const invite = await openInvite(request.params.token);
        return withTenant(db, invite.orgId, (tx) =>
          recordInviteWatch(tx, invite, request.body.videoId),
        );
      },
    );

    // ── On the visitor's own phone, from the gate's code ──────────────────
    // Where the site does not show the video at the gate, the gate (a phone
    // or a kiosk) makes a ticket and shows its code and link; it then asks,
    // every few seconds, whether it was watched.
    app.post(
      '/api/entry/:entryToken/safety-video/tickets',
      {
        config: { access: 'entry', ...limit(20) },
        schema: { params: EntryParams, response: { 200: VideoTicket } },
      },
      async (request) => {
        const entry = entryOf(request);
        if (entry.demo) throw NO_VIDEO();
        return withTenant(db, entry.orgId, (tx) => createTicket(tx, entry));
      },
    );
    app.post(
      '/api/entry/:entryToken/safety-video/tickets/status',
      {
        config: { access: 'entry', ...limit(120) },
        schema: {
          params: EntryParams,
          body: VideoTicketStatusRequest,
          response: { 200: VideoTicketStatus },
        },
      },
      async (request) => {
        const entry = entryOf(request);
        return withTenant(db, entry.orgId, (tx) =>
          ticketStatus(tx, entry.locationId, request.body.token),
        );
      },
    );

    /** A ticket's link, opened before the org is known. */
    const ticketOf = async (token: string) => {
      if (!TOKEN.test(token)) throw notFound();
      const { rows } = await sql<{ org_id: string; ticket_id: string; open: boolean }>`
        SELECT * FROM app.resolve_video_ticket(${hashToken(token)})`.execute(db);
      const row = rows[0];
      if (!row) throw notFound();
      await requireLive(db, row.org_id, o.billingEnabled);
      return { orgId: row.org_id, ticketId: row.ticket_id };
    };
    /** An open ticket's site, for its playback links. */
    const openTicket = async (token: string) => {
      const t = await ticketOf(token);
      const locationId = await withTenant(db, t.orgId, (tx) => openTicketLocation(tx, t.ticketId));
      return { ...t, locationId };
    };
    const ticketPaths = (token: string) => ({
      file: `/api/video-tickets/${token}/safety-video/file`,
      captions: (l: Language) => `/api/video-tickets/${token}/safety-video/captions/${l}`,
    });
    app.get(
      '/api/video-tickets/:token',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: VideoTicketPage } },
      },
      async (request) => {
        const t = await ticketOf(request.params.token);
        return withTenant(db, t.orgId, async (tx) =>
          ticketPage(tx, t.ticketId, (await getBranding(tx)).brandColor),
        );
      },
    );
    app.get(
      '/api/video-tickets/:token/safety-video',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: SafetyVideoPlayback } },
      },
      async (request) => {
        const t = await openTicket(request.params.token);
        const source = await withTenant(db, t.orgId, (tx) => playbackSource(tx, t.locationId));
        if (!source) throw NO_VIDEO();
        return playbackFor(storage, source, ticketPaths(request.params.token));
      },
    );
    app.get(
      '/api/video-tickets/:token/safety-video/file',
      { config: { access: 'public', file: true, ...limit(600) }, schema: { params: TokenParams } },
      async (request, reply) => {
        const t = await openTicket(request.params.token);
        return sendInline(request, reply, db, t.orgId, t.locationId);
      },
    );
    app.get(
      '/api/video-tickets/:token/safety-video/captions/:language',
      {
        config: { access: 'public', file: true, ...limit(60) },
        schema: { params: TokenCaptionsParams },
      },
      async (request, reply) => {
        const t = await openTicket(request.params.token);
        return sendCaptions(reply, db, t.orgId, t.locationId, request.params.language);
      },
    );
    // Played to the end without skipping ahead, as the phone's player measured it.
    app.post(
      '/api/video-tickets/:token/watched',
      {
        config: { access: 'public', ...limit(10) },
        schema: {
          params: TokenParams,
          body: SafetyVideoWatchRequest,
          response: { 200: VideoTicketStatus },
        },
      },
      async (request) => {
        const t = await ticketOf(request.params.token);
        return withTenant(db, t.orgId, (tx) =>
          recordTicketWatch(tx, t.ticketId, request.body.videoId),
        );
      },
    );

    done();
  };
