// Reading a contractor's certificate of insurance (decision 0109). Every route
// here is a 404 while AI reading is off (decision 0108), so its buttons and
// fields never show.
//
//   The person uploading reads the file while they fill in the date, then
//   confirms what they checked:
//     POST /api/entry/:entryToken/certificate-readings              (contractor, sign-in)
//     POST /api/entry/:entryToken/certificate-readings/:readingId   (their confirmation)
//     POST /api/certificate-links/:token/readings                   (contractor, reminder link)
//     POST /api/certificate-links/:token/readings/:readingId        (their confirmation)
//     POST /api/staff/visits/:visitId/documents/:kind/reading       (staff adding a late file)
//   Staff, from the visit:
//     GET  /api/staff/documents/:documentId/reading                 (any staff, like the file)
//     POST /api/staff/documents/:documentId/reading                 (owners and admins)
import {
  CertificateDetailsInput,
  CertificateDetailsSaved,
  CertificateReadingRequest,
  CertificateReadingResponse,
  CertificateReview,
  DocumentKind,
  DOCUMENT_MAX_BYTES,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AiService } from '../ai/service.ts';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  certificateReview,
  confirmAsStaff,
  confirmAsUploader,
  readCertificate,
} from '../domain/certificate-reading.ts';
import { openUploadLink } from '../domain/certificate-links.ts';
import { lateDocumentVisit } from '../domain/documents.ts';
import { entryOf } from '../http/entry-auth.ts';
import { notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

// The file, base64-encoded (a third larger), and a little room.
const READING_BODY_LIMIT = Math.ceil((DOCUMENT_MAX_BYTES * 4) / 3) + 16 * 1024;
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

const EntryParams = z.object({ entryToken: z.string() });
const EntryReadingParams = EntryParams.extend({ readingId: z.uuid() });
const LinkParams = z.object({ token: z.string().max(120) });
const LinkReadingParams = LinkParams.extend({ readingId: z.uuid() });
const LateParams = z.object({ visitId: z.uuid(), kind: DocumentKind });
const DocumentParams = z.object({ documentId: z.uuid() });

const SAVED = { saved: true } as const;

export const certificateReadingRoutes =
  (o: { db: Database; ai: AiService | null; billingEnabled: boolean }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db } = o;
    /** The service, or the same 404 as a route that does not exist. */
    const aiOn = (): AiService => {
      if (!o.ai) throw notFound();
      return o.ai;
    };
    const file = (data: string) => Buffer.from(data, 'base64');

    // ── The contractor at sign-in ─────────────────────────────────────────
    app.post(
      '/api/entry/:entryToken/certificate-readings',
      {
        config: { access: 'entry', ...limit(10) },
        bodyLimit: READING_BODY_LIMIT,
        schema: {
          params: EntryParams,
          body: CertificateReadingRequest,
          response: { 200: CertificateReadingResponse },
        },
      },
      async (request) => {
        const ai = aiOn();
        const entry = entryOf(request);
        // The demo takes no files (decision 0049): nothing to read.
        if (entry.demo) return { reading: null };
        const reading = await readCertificate(
          db,
          ai,
          { orgId: entry.orgId, locationId: entry.locationId },
          file(request.body.data),
        );
        return { reading };
      },
    );

    app.post(
      '/api/entry/:entryToken/certificate-readings/:readingId',
      {
        config: { access: 'entry', ...limit(30) },
        schema: {
          params: EntryReadingParams,
          body: CertificateDetailsInput,
          response: { 200: CertificateDetailsSaved },
        },
      },
      async (request) => {
        aiOn();
        const entry = entryOf(request);
        await withTenant(db, entry.orgId, (tx) =>
          confirmAsUploader(tx, entry.orgId, request.params.readingId, request.body),
        );
        return SAVED;
      },
    );

    // ── The contractor, through the reminder email's link (decision 0099) ──
    app.post(
      '/api/certificate-links/:token/readings',
      {
        config: { access: 'public', ...limit(10) },
        bodyLimit: READING_BODY_LIMIT,
        schema: {
          params: LinkParams,
          body: CertificateReadingRequest,
          response: { 200: CertificateReadingResponse },
        },
      },
      async (request) => {
        const ai = aiOn();
        const found = await openUploadLink(db, request.params.token, o.billingEnabled);
        const link = await withTenant(db, found.orgId, (tx) =>
          tx
            .selectFrom('certificate_links')
            .select('location_id')
            .where('id', '=', found.linkId)
            .executeTakeFirstOrThrow(),
        );
        const reading = await readCertificate(
          db,
          ai,
          { orgId: found.orgId, locationId: link.location_id },
          file(request.body.data),
        );
        return { reading };
      },
    );

    app.post(
      '/api/certificate-links/:token/readings/:readingId',
      {
        config: { access: 'public', ...limit(30) },
        schema: {
          params: LinkReadingParams,
          body: CertificateDetailsInput,
          response: { 200: CertificateDetailsSaved },
        },
      },
      async (request) => {
        aiOn();
        const found = await openUploadLink(db, request.params.token, o.billingEnabled);
        await withTenant(db, found.orgId, (tx) =>
          confirmAsUploader(tx, found.orgId, request.params.readingId, request.body),
        );
        return SAVED;
      },
    );

    // ── Staff adding a late file (decision 0045) ──────────────────────────
    app.post(
      '/api/staff/visits/:visitId/documents/:kind/reading',
      {
        config: {
          access: 'user',
          roles: ['owner', 'admin'],
          locations: 'scoped',
          ...limit(20),
        },
        bodyLimit: READING_BODY_LIMIT,
        schema: {
          params: LateParams,
          body: CertificateReadingRequest,
          response: { 200: CertificateReadingResponse },
        },
      },
      async (request) => {
        const ai = aiOn();
        const { orgId } = userOf(request);
        // The same visit a late file may be added to, at one of the person's locations.
        const visit = await withTenant(db, orgId, (tx) =>
          lateDocumentVisit(tx, request.params.visitId, request.params.kind),
        );
        const reading = await readCertificate(
          db,
          ai,
          { orgId, locationId: visit.location_id },
          file(request.body.data),
        );
        return { reading };
      },
    );

    // ── Staff checking a certificate from the visit ───────────────────────
    app.get(
      '/api/staff/documents/:documentId/reading',
      {
        config: { access: 'user' },
        schema: { params: DocumentParams, response: { 200: CertificateReview } },
      },
      async (request) => {
        aiOn();
        return withTenant(db, userOf(request).orgId, (tx) =>
          certificateReview(tx, request.params.documentId),
        );
      },
    );

    app.post(
      '/api/staff/documents/:documentId/reading',
      {
        config: { access: 'user', roles: ['owner', 'admin'], locations: 'scoped' },
        schema: {
          params: DocumentParams,
          body: CertificateDetailsInput,
          response: { 200: CertificateReview },
        },
      },
      async (request) => {
        aiOn();
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) =>
          confirmAsStaff(tx, { orgId, userId }, request.params.documentId, request.body),
        );
      },
    );

    done();
  };
