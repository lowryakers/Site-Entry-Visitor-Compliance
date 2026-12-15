// Exports of the visit records: a spreadsheet of the log and a PDF audit
// packet. Bulk copies of visitors' personal details leave the system here, so
// only owners and admins may make them, and every export is written to the
// audit log with who made it and for which dates.
import { ExportHistory, ExportQuery, type Language } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { rollCallsCsv, visitsCsv } from '../exports/csv.ts';
import { exportHistory } from '../exports/history.ts';
import { paperSheetPdf } from '../exports/paper-sheet.ts';
import { visitsPdf } from '../exports/pdf.ts';
import { loadExport, TooManyVisits, type ExportRecords } from '../exports/records.ts';
import { apartForPacket } from '../domain/paper-sheets.ts';
import { badRequest } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

const exporters = { access: 'user', roles: ['owner', 'admin'], file: true } as const;

/** The file made; 'roll-calls.csv' is the roll calls' own spreadsheet (decision 0070). */
type Format = 'csv' | 'pdf' | 'roll-calls.csv';

export const exportRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const load = async (
      request: Parameters<typeof userOf>[0],
      query: { from: string; to: string; language: Language },
      format: Format,
    ): Promise<ExportRecords> => {
      const { orgId, userId } = userOf(request);
      try {
        return await withTenant(db, orgId, async (tx) => {
          const records = await loadExport(tx, query, { userId });
          await tx
            .insertInto('audit_log')
            .values({
              org_id: orgId,
              actor_type: 'user',
              actor_id: userId,
              action: 'visits.exported',
              subject_type: 'organization',
              subject_id: orgId,
              data: JSON.stringify({
                format,
                from: query.from,
                to: query.to,
                visits: records.visits.length,
              }),
            })
            .execute();
          return records;
        });
      } catch (e) {
        if (e instanceof TooManyVisits)
          throw badRequest('Too many visits for one export; choose a shorter range');
        throw e;
      }
    };

    const filename = (query: { from: string; to: string }, format: Format) =>
      format === 'roll-calls.csv'
        ? `attachment; filename="roll-calls-${query.from}-to-${query.to}.csv"`
        : `attachment; filename="visits-${query.from}-to-${query.to}.${format}"`;

    // "Download everything now" (decision 0069): the ranges that cover the
    // site's whole history, each then downloaded through the two routes below.
    // The same people who may export, since it lists what they may download.
    app.get(
      '/api/staff/exports/history',
      {
        config: { access: 'user', roles: ['owner', 'admin'] },
        schema: { response: { 200: ExportHistory } },
      },
      async (request) => withTenant(db, userOf(request).orgId, (tx) => exportHistory(tx)),
    );

    app.get(
      '/api/staff/exports/visits.csv',
      { config: exporters, schema: { querystring: ExportQuery } },
      async (request, reply) => {
        const records = await load(request, request.query, 'csv');
        return reply
          .type('text/csv; charset=utf-8')
          .header('content-disposition', filename(request.query, 'csv'))
          .header('cache-control', 'no-store')
          .send(visitsCsv(records, request.query.language));
      },
    );

    // The roll calls held in the range, one row per person on each list.
    app.get(
      '/api/staff/exports/roll-calls.csv',
      { config: exporters, schema: { querystring: ExportQuery } },
      async (request, reply) => {
        const records = await load(request, request.query, 'roll-calls.csv');
        return reply
          .type('text/csv; charset=utf-8')
          .header('content-disposition', filename(request.query, 'roll-calls.csv'))
          .header('cache-control', 'no-store')
          .send(rollCallsCsv(records, request.query.language));
      },
    );

    app.get(
      '/api/staff/exports/visits.pdf',
      { config: exporters, schema: { querystring: ExportQuery } },
      async (request, reply) => {
        const records = await load(request, request.query, 'pdf');
        // The site's previous-system files and paper sheets, each listed in its
        // own section of the packet only (decisions 0060, 0086): never in the
        // spreadsheet.
        const apart = await withTenant(db, userOf(request).orgId, (tx) =>
          apartForPacket(tx, request.query),
        );
        const pdf = await visitsPdf(records, request.query.language, apart);
        return reply
          .type('application/pdf')
          .header('content-disposition', filename(request.query, 'pdf'))
          .header('cache-control', 'no-store')
          .send(pdf);
      },
    );

    // The site's own paper sign-in sheet (decision 0072): no visitor's details
    // on it, so any signed-in member of the site may print one.
    app.get(
      '/api/staff/paper-sheet.pdf',
      { config: { access: 'user', file: true } },
      async (request, reply) => {
        const { orgId } = userOf(request);
        const org = await withTenant(db, orgId, (tx) =>
          tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow(),
        );
        return reply
          .type('application/pdf')
          .header('content-disposition', 'inline; filename="paper-sign-in-sheet.pdf"')
          .header('cache-control', 'no-store')
          .send(Buffer.from(await paperSheetPdf(org.name)));
      },
    );

    done();
  };
