// Owners and admins changing what visitors are asked and what they sign.
import {
  AgreementCreate,
  AgreementRevisionCreate,
  AgreementSettings,
  SiteContent,
  SiteSettings,
  VisitorTypeCreate,
  VisitorTypeUpdate,
} from '@app/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import {
  createAgreement,
  createVisitorType,
  loadContent,
  reviseAgreement,
  updateAgreementSettings,
  updateSettings,
  updateVisitorType,
} from '../domain/content.ts';
import { userOf } from '../http/user-auth.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;
const TypeParams = z.object({ visitorTypeId: z.uuid() });
const AgreementParams = z.object({ agreementId: z.uuid() });

export const contentRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    /** Runs work as the signed-in editor's org, with the editor recorded as the actor. */
    const asEditor = <T>(
      request: FastifyRequest,
      work: (tx: TenantTx, actor: { orgId: string; userId: string }) => Promise<T>,
    ) => {
      const { orgId, userId } = userOf(request);
      return withTenant(db, orgId, (tx) => work(tx, { orgId, userId }));
    };

    app.get(
      '/api/staff/content',
      { config: editors, schema: { response: { 200: SiteContent } } },
      async (request) => asEditor(request, (tx) => loadContent(tx)),
    );

    app.put(
      '/api/staff/settings',
      { config: editors, schema: { body: SiteSettings, response: { 200: SiteContent } } },
      async (request) => asEditor(request, (tx, actor) => updateSettings(tx, actor, request.body)),
    );

    app.post(
      '/api/staff/visitor-types',
      { config: editors, schema: { body: VisitorTypeCreate, response: { 200: SiteContent } } },
      async (request) =>
        asEditor(request, (tx, actor) => createVisitorType(tx, actor, request.body)),
    );

    app.put(
      '/api/staff/visitor-types/:visitorTypeId',
      {
        config: editors,
        schema: { params: TypeParams, body: VisitorTypeUpdate, response: { 200: SiteContent } },
      },
      async (request) =>
        asEditor(request, (tx, actor) =>
          updateVisitorType(tx, actor, request.params.visitorTypeId, request.body),
        ),
    );

    app.post(
      '/api/staff/agreements',
      { config: editors, schema: { body: AgreementCreate, response: { 200: SiteContent } } },
      async (request) => asEditor(request, (tx, actor) => createAgreement(tx, actor, request.body)),
    );

    app.post(
      '/api/staff/agreements/:agreementId/revisions',
      {
        config: editors,
        schema: {
          params: AgreementParams,
          body: AgreementRevisionCreate,
          response: { 200: SiteContent },
        },
      },
      async (request) =>
        asEditor(request, (tx, actor) =>
          reviseAgreement(tx, actor, request.params.agreementId, request.body),
        ),
    );

    app.put(
      '/api/staff/agreements/:agreementId',
      {
        config: editors,
        schema: {
          params: AgreementParams,
          body: AgreementSettings,
          response: { 200: SiteContent },
        },
      },
      async (request) =>
        asEditor(request, (tx, actor) =>
          updateAgreementSettings(tx, actor, request.params.agreementId, request.body),
        ),
    );

    done();
  };
