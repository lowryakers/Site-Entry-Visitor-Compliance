// Reading the names on a paper sheet (decision 0110). Owners and admins, at
// the site's first location, as for the sheets themselves (decisions 0087,
// 0106): staff 403, kiosks and hosts (no session) 401, another site's sheet
// 404.
//
//   POST /api/staff/paper-sheets/:sheetId/reading   read it with AI (404 when AI is off)
//   GET  /api/staff/paper-sheets/:sheetId/scan      what is waiting to be checked, what was confirmed
//   POST /api/staff/paper-sheets/:sheetId/rows      confirm the rows: a new set, never an edit
//   GET  /api/staff/paper-sheets/:sheetId/view      the sheet, to show beside the rows
//   GET  /api/staff/paper-sheets/search?q=          the search inside Paper sheets
import {
  ScannedRowMatches,
  ScannedRowSearch,
  ScannedRowsConfirm,
  SheetReadingResult,
  SheetScan,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AiService } from '../ai/service.ts';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  confirmRows,
  parseSheetReply,
  saveReading,
  searchScannedRows,
  SHEET_READING_INSTRUCTION,
  SHEET_READING_MAX_TOKENS,
  SHEET_READING_SYSTEM,
  sheetFile,
  sheetScan,
} from '../domain/paper-sheet-scan.ts';
import { HttpError, notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';
import type { Storage } from '../storage/index.ts';

// Paper sheets are filed under the first location (decision 0106: 'first').
const keepers = { access: 'user', roles: ['owner', 'admin'], locations: 'first' } as const;
const Params = z.object({ sheetId: z.uuid() });
const MANUAL = { status: 'manual' } as const;

export const paperSheetScanRoutes =
  (deps: { db: Database; storage: Storage; ai: AiService | null }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db, storage, ai } = deps;
    const actor = (request: Parameters<typeof userOf>[0]) => {
      const { orgId, userId } = userOf(request);
      return { orgId, userId };
    };

    app.post(
      '/api/staff/paper-sheets/:sheetId/reading',
      {
        config: { ...keepers, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { params: Params, response: { 200: SheetReadingResult } },
      },
      async (request) => {
        // Off: as if the feature did not exist.
        if (!ai) throw notFound('Not found');
        const who = actor(request);
        const sheet = await withTenant(db, who.orgId, (tx) =>
          sheetFile(tx, request.params.sheetId),
        );
        // Outside any transaction: the bucket and the reader are never waited on holding one.
        let file = sheet.data;
        if (!file && sheet.storage_key) {
          try {
            file = await storage.readRange(sheet.storage_key, 0, sheet.size_bytes - 1);
          } catch {
            return MANUAL;
          }
        }
        if (!file) return MANUAL;
        const closed = new AbortController();
        request.raw.once('close', () => {
          if (!request.raw.complete) closed.abort();
        });
        const covered = { from: sheet.covered_from, to: sheet.covered_to };
        const result = await ai.read(db, {
          orgId: who.orgId,
          locationId: sheet.location_id,
          feature: 'paper_sheet_reading',
          file,
          system: SHEET_READING_SYSTEM,
          instruction: SHEET_READING_INSTRUCTION,
          maxTokens: SHEET_READING_MAX_TOKENS,
          parse: (text) => parseSheetReply(text, covered),
          signal: closed.signal,
        });
        if (result.status !== 'read') return MANUAL;
        const reading = await withTenant(db, who.orgId, (tx) =>
          saveReading(tx, who, sheet, result.value),
        );
        return { status: 'read' as const, reading };
      },
    );

    app.get(
      '/api/staff/paper-sheets/:sheetId/scan',
      { config: keepers, schema: { params: Params, response: { 200: SheetScan } } },
      async (request) =>
        withTenant(db, actor(request).orgId, (tx) => sheetScan(tx, request.params.sheetId)),
    );

    app.post(
      '/api/staff/paper-sheets/:sheetId/rows',
      {
        config: { ...keepers, rateLimit: { max: 30, timeWindow: '1 minute' } },
        schema: { params: Params, body: ScannedRowsConfirm, response: { 200: SheetScan } },
      },
      async (request) => {
        const who = actor(request);
        return withTenant(db, who.orgId, (tx) =>
          confirmRows(tx, who, request.params.sheetId, request.body),
        );
      },
    );

    // The sheet shown beside its rows: inline, never run as a page. From this
    // origin even with the bucket on, so the page's own image policy (img-src
    // 'self') holds: the bytes are read outside any transaction, as for a
    // reading. The download stays a signed GET (decision 0058).
    app.get(
      '/api/staff/paper-sheets/:sheetId/view',
      { config: { ...keepers, file: true }, schema: { params: Params } },
      async (request, reply) => {
        const file = await withTenant(db, actor(request).orgId, (tx) =>
          sheetFile(tx, request.params.sheetId),
        );
        let data = file.data;
        if (!data && file.storage_key) {
          try {
            data = await storage.readRange(file.storage_key, 0, file.size_bytes - 1);
          } catch {
            throw new HttpError(
              503,
              'storage_unavailable',
              'This file is unavailable right now. Try again in a minute.',
            );
          }
        }
        if (!data) throw new HttpError(404, 'not_found', 'No such file');
        return (
          reply
            .type(file.content_type)
            .header('content-disposition', 'inline')
            // An image is shown in an <img>, which no policy here affects. A PDF
            // opens in the browser's own viewer, in a frame of this site's own
            // page alone (a sandbox would stop the viewer).
            .header(
              'content-security-policy',
              file.content_type === 'application/pdf'
                ? "default-src 'none'; frame-ancestors 'self'"
                : "sandbox; default-src 'none'",
            )
            .header(
              'x-frame-options',
              file.content_type === 'application/pdf' ? 'SAMEORIGIN' : 'DENY',
            )
            .header('x-content-type-options', 'nosniff')
            .header('cache-control', 'private, no-store')
            .send(data)
        );
      },
    );

    app.get(
      '/api/staff/paper-sheets/search',
      {
        config: keepers,
        schema: { querystring: ScannedRowSearch, response: { 200: ScannedRowMatches } },
      },
      async (request) =>
        withTenant(db, actor(request).orgId, (tx) => searchScannedRows(tx, request.query.q)),
    );

    done();
  };
