// Pre-registration invites (decision 0088): staff send one; the visitor's
// invite page (public, by the emailed link); and the gate's check, from the
// poster's QR code, of an invite the phone holds.
import {
  DOCUMENT_MAX_BYTES,
  EntryUploadRequest,
  InviteCheckRequest,
  InviteCheckResponse,
  InviteCreateRequest,
  InviteList,
  InvitePage,
  InviteSubmitRequest,
  InviteSubmitResponse,
  InviteSummary,
  UploadRetryRequest,
  UploadTicket,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { enforceUploadCap, type CheckedUploads } from '../domain/documents.ts';
import {
  cancelInvite,
  createInvite,
  inviteCover,
  inviteEnded,
  invitePage,
  listInvites,
  resolveInvite,
  submitInvite,
} from '../domain/invites.ts';
import { getLogo } from '../domain/logo.ts';
import {
  confirmAll,
  insertPending,
  openPending,
  refuse,
  requireDirect,
  retryUpload,
  ticketFor,
  UPLOAD_USED,
} from '../domain/uploads.ts';
import { entryOf } from '../http/entry-auth.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';
import type { Storage } from '../storage/index.ts';
import { postgresStorage } from '../storage/postgres.ts';

const TokenParams = z.object({ token: z.string() });
const InviteParams = z.object({ inviteId: z.uuid() });
const EntryParams = z.object({ entryToken: z.string() });
// Details, signatures and a certificate inline (a third larger in base64).
const SUBMIT_BODY_LIMIT = Math.ceil((DOCUMENT_MAX_BYTES * 4) / 3) + 256 * 1024;

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export const inviteRoutes =
  (o: {
    db: Database;
    publicUrl: string;
    billingEnabled: boolean;
    documentsMaxPerDay: number | null;
    emailQueued: () => void;
    storage?: Storage;
  }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db } = o;
    const storage = o.storage ?? postgresStorage();
    const open = async (token: string) => {
      const found = await resolveInvite(db, token, o.billingEnabled);
      return found;
    };
    /** Only an open invite takes details or files. */
    const openOnly = async (token: string) => {
      const found = await open(token);
      if (!found.open) throw inviteEnded();
      return found;
    };

    // ── Staff ─────────────────────────────────────────────────────────────
    app.get(
      '/api/staff/invites',
      { config: { access: 'user', locations: 'first' }, schema: { response: { 200: InviteList } } },
      async (request) => withTenant(db, userOf(request).orgId, listInvites),
    );

    app.post(
      '/api/staff/invites',
      {
        config: { access: 'user', locations: 'first', ...limit(30) },
        schema: { body: InviteCreateRequest, response: { 200: InviteSummary } },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        const created = await withTenant(db, orgId, (tx) =>
          createInvite(
            tx,
            { orgId, userId },
            { ...request.body, language: request.body.language ?? 'en' },
            o.publicUrl,
          ),
        );
        o.emailQueued();
        return created;
      },
    );

    app.post(
      '/api/staff/invites/:inviteId/cancel',
      {
        config: { access: 'user', locations: 'first' },
        schema: { params: InviteParams, response: { 200: InviteSummary } },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) =>
          cancelInvite(tx, { orgId, userId }, request.params.inviteId),
        );
      },
    );

    // ── The visitor's invite page ─────────────────────────────────────────
    app.get(
      '/api/invites/:token',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: InvitePage } },
      },
      async (request) => {
        const found = await open(request.params.token);
        return withTenant(db, found.orgId, (tx) =>
          invitePage(tx, found.inviteId, request.params.token, storage.mode),
        );
      },
    );

    app.get(
      '/api/invites/:token/logo',
      { config: { access: 'public', file: true, ...limit(120) }, schema: { params: TokenParams } },
      async (request, reply) => {
        const found = await open(request.params.token);
        const logo = await withTenant(db, found.orgId, getLogo);
        if (!logo) throw notFound('No logo');
        return reply
          .type(logo.content_type)
          .header('cache-control', 'public, max-age=604800')
          .send(logo.data);
      },
    );

    app.post(
      '/api/invites/:token',
      {
        config: { access: 'public', ...limit(10) },
        bodyLimit: SUBMIT_BODY_LIMIT,
        schema: {
          params: TokenParams,
          body: InviteSubmitRequest,
          response: { 200: InviteSubmitResponse },
        },
      },
      async (request) => {
        const found = await openOnly(request.params.token);
        // Files sent to the bucket are checked there first, before any
        // transaction opens (decision 0058), as at sign-in.
        const uploads: CheckedUploads = new Map();
        const named = request.body.documents.flatMap((d) => ('uploadId' in d ? [d] : []));
        if (named.length) {
          requireDirect(storage);
          const { rows, locationId } = await withTenant(db, found.orgId, async (tx) => ({
            rows: await openPending(
              tx,
              named.map((d) => d.uploadId),
            ),
            locationId: (
              await tx
                .selectFrom('invites')
                .select('location_id')
                .where('id', '=', found.inviteId)
                .executeTakeFirstOrThrow()
            ).location_id,
          }));
          for (const d of named) {
            const row = rows.find((r) => r.id === d.uploadId);
            if (
              !row ||
              row.scope !== 'invite' ||
              row.location_id !== locationId ||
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
          for (const r of rows) {
            const confirmation = checked.get(r.id);
            if (confirmation) uploads.set(r.id, { row: r, confirmation });
          }
        }
        return withTenant(db, found.orgId, (tx) =>
          submitInvite(tx, found.inviteId, request.body, {
            documentsMaxPerDay: o.documentsMaxPerDay,
            uploads,
          }),
        );
      },
    );

    // A certificate's file, sent straight to the bucket (decision 0058): the
    // same rules as at the gate (the type asks for it, the site's daily cap).
    app.post(
      '/api/invites/:token/uploads',
      {
        config: { access: 'public', ...limit(30) },
        schema: { params: TokenParams, body: EntryUploadRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        const found = await openOnly(request.params.token);
        requireDirect(storage);
        const body = request.body;
        const pending = await withTenant(db, found.orgId, async (tx) => {
          const invite = await tx
            .selectFrom('invites as i')
            .innerJoin('visitor_types as t', 't.id', 'i.visitor_type_id')
            .select(['i.location_id', 'i.org_id'])
            .where('i.id', '=', found.inviteId)
            .where(sql<boolean>`${body.kind} = ANY (t.documents)`)
            .executeTakeFirst();
          if (!invite) throw badRequest('That document is not asked for here');
          if (o.documentsMaxPerDay != null)
            await enforceUploadCap(tx, invite.location_id, 1, o.documentsMaxPerDay);
          return insertPending(tx, {
            orgId: invite.org_id,
            locationId: invite.location_id,
            scope: 'invite',
            kind: body.kind,
            contentType: body.contentType,
            size: body.size,
            sha256: body.sha256,
            expiresOn: body.expiresOn,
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
      '/api/invites/:token/uploads/retry',
      {
        config: { access: 'public', ...limit(30) },
        schema: { params: TokenParams, body: UploadRetryRequest, response: { 200: UploadTicket } },
      },
      async (request) => {
        const found = await openOnly(request.params.token);
        const locationId = await withTenant(db, found.orgId, async (tx) => {
          const row = await tx
            .selectFrom('invites')
            .select('location_id')
            .where('id', '=', found.inviteId)
            .executeTakeFirstOrThrow();
          return row.location_id;
        });
        return retryUpload(
          db,
          storage,
          found.orgId,
          request.body.uploadId,
          (row) => row.scope === 'invite' && row.location_id === locationId,
        );
      },
    );

    // ── At the gate ───────────────────────────────────────────────────────
    // A phone holding an invite asks, as "Welcome back" opens, whether it is
    // for this site and what it covers. A POST, so the token never sits in a
    // URL or a log line.
    app.post(
      '/api/entry/:entryToken/invite',
      {
        config: { access: 'entry', ...limit(60) },
        schema: {
          params: EntryParams,
          body: InviteCheckRequest,
          response: { 200: InviteCheckResponse },
        },
      },
      async (request) => {
        const entry = entryOf(request);
        if (entry.demo) return { state: 'ended' as const, covered: [], videoWatched: false };
        return withTenant(db, entry.orgId, (tx) => inviteCover(tx, entry, request.body));
      },
    );

    done();
  };
