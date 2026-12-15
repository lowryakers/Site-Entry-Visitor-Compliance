// Auditor links (decision 0082). Owners and admins make and revoke them; the
// auditor opens one without an account. The auditor's routes are public: the
// token in the path is the only credential, resolved through one reviewed
// definer function (decision 0005), each rate-limited and on the reviewed
// list of public routes. Nothing an auditor calls changes a record.
import {
  AuditorCheck,
  AuditorLinkCreated,
  AuditorLinkRequest,
  AuditorLinks,
  AuditorSearchQuery,
  AuditorView,
  AuditorVisits,
  Language,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import {
  auditorCheck,
  auditorSearch,
  auditorView,
  createAuditorLink,
  listAuditorLinks,
  openLink,
  recordOpening,
  resolveAuditorLink,
  revokeAuditorLink,
  type OpenLink,
} from '../domain/auditor.ts';
import { previousRecordsForPacket } from '../domain/previous-records.ts';
import { translator } from '../exports/labels.ts';
import { visitsPdf } from '../exports/pdf.ts';
import { loadExport, TooManyVisits } from '../exports/records.ts';
import { badRequest } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

const sharers = { access: 'user', roles: ['owner', 'admin'] } as const;
const TokenParams = z.strictObject({ token: z.string().max(100) });

export const auditorRoutes =
  (db: Database, publicUrl: string): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // ── The site's side: make, list and revoke ─────────────────────────────
    app.get(
      '/api/staff/auditor-links',
      { config: sharers, schema: { response: { 200: AuditorLinks } } },
      async (request) =>
        withTenant(db, userOf(request).orgId, async (tx) => ({
          links: await listAuditorLinks(tx),
        })),
    );

    app.post(
      '/api/staff/auditor-links',
      {
        config: sharers,
        schema: { body: AuditorLinkRequest, response: { 200: AuditorLinkCreated } },
      },
      async (request) => {
        const user = userOf(request);
        return withTenant(db, user.orgId, (tx) =>
          createAuditorLink(tx, user, request.body, publicUrl),
        );
      },
    );

    app.post(
      '/api/staff/auditor-links/:id/revoke',
      {
        config: sharers,
        schema: {
          params: z.strictObject({ id: z.uuid() }),
          response: { 200: AuditorLinks },
        },
      },
      async (request) => {
        const user = userOf(request);
        return withTenant(db, user.orgId, async (tx) => {
          await revokeAuditorLink(tx, user, request.params.id);
          return { links: await listAuditorLinks(tx) };
        });
      },
    );

    // ── The auditor's side: read, search, check, download ──────────────────
    /** Runs `work` for a live link's site, under its row-level security. */
    const asAuditor = async <T>(
      token: string,
      work: (tx: TenantTx, link: OpenLink, orgId: string) => Promise<T>,
    ): Promise<T> => {
      const { orgId, linkId } = await resolveAuditorLink(db, token);
      return withTenant(db, orgId, async (tx) => work(tx, await openLink(tx, linkId), orgId));
    };

    app.get(
      '/api/auditor/:token',
      {
        config: { access: 'public', rateLimit: { max: 30, timeWindow: '1 minute' } },
        schema: { params: TokenParams, response: { 200: AuditorView } },
      },
      async (request, reply) => {
        const view = await asAuditor(request.params.token, async (tx, link, orgId) => {
          await recordOpening(tx, orgId, link.id, 'page');
          return auditorView(tx, link);
        });
        return reply.header('cache-control', 'no-store').send(view);
      },
    );

    app.get(
      '/api/auditor/:token/visits',
      {
        config: { access: 'public', rateLimit: { max: 60, timeWindow: '1 minute' } },
        schema: {
          params: TokenParams,
          querystring: AuditorSearchQuery,
          response: { 200: AuditorVisits },
        },
      },
      async (request, reply) => {
        const visits = await asAuditor(request.params.token, (tx, link) =>
          auditorSearch(tx, link, request.query.q),
        );
        return reply.header('cache-control', 'no-store').send(visits);
      },
    );

    app.get(
      '/api/auditor/:token/check',
      {
        config: { access: 'public', rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { params: TokenParams, response: { 200: AuditorCheck } },
      },
      async (request, reply) => {
        const check = await asAuditor(request.params.token, async (tx, link, orgId) => {
          await recordOpening(tx, orgId, link.id, 'check');
          return auditorCheck(tx, link);
        });
        return reply.header('cache-control', 'no-store').send(check);
      },
    );

    // The same packet the site downloads (decisions 0015, 0070), for the link's range.
    app.get(
      '/api/auditor/:token/packet.pdf',
      {
        config: { access: 'public', file: true, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: {
          params: TokenParams,
          querystring: z.strictObject({ language: Language.default('en') }),
        },
      },
      async (request, reply) => {
        const { language } = request.query;
        const t = translator(language);
        const { records, previous } = await asAuditor(
          request.params.token,
          async (tx, link, orgId) => {
            await recordOpening(tx, orgId, link.id, 'packet');
            try {
              return {
                records: await loadExport(tx, link, {
                  name: t('generatedByAuditor', { name: link.createdBy }),
                }),
                previous: await previousRecordsForPacket(tx, link),
              };
            } catch (e) {
              if (e instanceof TooManyVisits)
                throw badRequest(
                  'Too many visits for one packet; ask the site for a shorter range',
                );
              throw e;
            }
          },
        );
        const pdf = await visitsPdf(records, language, previous);
        return reply
          .type('application/pdf')
          .header(
            'content-disposition',
            `attachment; filename="visits-${records.from}-to-${records.to}.pdf"`,
          )
          .header('cache-control', 'no-store')
          .send(pdf);
      },
    );

    done();
  };
