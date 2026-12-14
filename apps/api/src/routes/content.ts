// Owners and admins changing what visitors are asked and what they sign.
import {
  AgreementCreate,
  AgreementRevisionCreate,
  AgreementSettings,
  FieldLabels,
  HostInput,
  PeopleList,
  PeopleListRequest,
  SiteContent,
  SiteSettings,
  VisitorTypeCreate,
  VisitorTypeDuplicated,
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
  duplicateVisitorType,
  loadContent,
  reviseAgreement,
  updateAgreementSettings,
  updateFieldLabels,
  updateSettings,
  updateVisitorType,
} from '../domain/content.ts';
import { addHost, addHostList, removeHost, updateHost } from '../domain/hosts.ts';
import { userOf } from '../http/user-auth.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;
const TypeParams = z.object({ visitorTypeId: z.uuid() });
const HostParams = z.object({ hostId: z.uuid() });
const HostList = z.object({ list: PeopleList, content: SiteContent });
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

    // The people visitors can ask for. Each change returns the whole content.
    app.post(
      '/api/staff/hosts',
      { config: editors, schema: { body: HostInput, response: { 200: SiteContent } } },
      async (request) =>
        asEditor(request, async (tx, actor) => {
          await addHost(tx, actor, request.body);
          return loadContent(tx);
        }),
    );

    // "Add a list" (decision 0074): a preview with each bad row named, or,
    // with `add`, every good row added in one go.
    app.post(
      '/api/staff/hosts/list',
      {
        config: { ...editors, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: { body: PeopleListRequest, response: { 200: HostList } },
      },
      async (request) =>
        asEditor(request, async (tx, actor) => ({
          list: await addHostList(tx, actor, request.body),
          content: await loadContent(tx),
        })),
    );

    app.put(
      '/api/staff/hosts/:hostId',
      {
        config: editors,
        schema: { params: HostParams, body: HostInput, response: { 200: SiteContent } },
      },
      async (request) =>
        asEditor(request, async (tx, actor) => {
          await updateHost(tx, actor, request.params.hostId, request.body);
          return loadContent(tx);
        }),
    );

    app.delete(
      '/api/staff/hosts/:hostId',
      { config: editors, schema: { params: HostParams, response: { 200: SiteContent } } },
      async (request) =>
        asEditor(request, async (tx, actor) => {
          await removeHost(tx, actor, request.params.hostId);
          return loadContent(tx);
        }),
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

    // A copy of a type to change, not yet offered to visitors (decision 0078).
    app.post(
      '/api/staff/visitor-types/:visitorTypeId/duplicate',
      {
        config: editors,
        schema: { params: TypeParams, response: { 200: VisitorTypeDuplicated } },
      },
      async (request) =>
        asEditor(request, (tx, actor) =>
          duplicateVisitorType(tx, actor, request.params.visitorTypeId),
        ),
    );

    // The site's own words for the visitor's company and host fields (decision 0078).
    app.put(
      '/api/staff/field-labels',
      { config: editors, schema: { body: FieldLabels, response: { 200: SiteContent } } },
      async (request) =>
        asEditor(request, (tx, actor) => updateFieldLabels(tx, actor, request.body)),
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
