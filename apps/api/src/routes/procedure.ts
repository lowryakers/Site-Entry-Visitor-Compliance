// The visitor-entry procedure (decision 0031): the data behind the screen, and
// the Word file. Owners and admins only, like Setup. Nothing personal is in
// either, so neither is written to the audit log.
import { ProcedureInfo } from '@app/shared';
import { mergeProcedure } from '@app/shared/procedure';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { userOf } from '../http/user-auth.ts';
import { procedureData } from '../procedure/data.ts';
import { procedureDocx } from '../procedure/docx.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;

export const procedureRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/api/staff/procedure',
      { config: editors, schema: { response: { 200: ProcedureInfo } } },
      async (request) => withTenant(db, userOf(request).orgId, (tx) => procedureData(tx)),
    );

    app.get(
      '/api/staff/procedure.docx',
      { config: { ...editors, file: true } },
      async (request, reply) => {
        const data = await withTenant(db, userOf(request).orgId, (tx) => procedureData(tx));
        return reply
          .type('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
          .header(
            'content-disposition',
            'attachment; filename="visitor-and-contractor-entry-procedure.docx"',
          )
          .header('cache-control', 'no-store')
          .send(Buffer.from(procedureDocx(mergeProcedure(data))));
      },
    );
    done();
  };
