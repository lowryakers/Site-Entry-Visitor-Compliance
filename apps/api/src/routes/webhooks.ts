// Setup, Integrations (decision 0077): the site's webhook. Owners and admins
// alone. Every route answers 404 where the server has no WEBHOOK_SECRET_KEY.
import { WebhookSave, WebhookSaved, WebhookState } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';
import { removeWebhook, saveWebhook, webhookState } from '../webhooks/deliveries.ts';
import type { WebhookSettings } from '../webhooks/sender.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;

export const webhookRoutes =
  (db: Database, settings: WebhookSettings | null): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const on = () => {
      if (!settings) throw notFound();
      return settings;
    };

    app.get(
      '/api/staff/webhook',
      { config: editors, schema: { response: { 200: WebhookState } } },
      async (request) => {
        on();
        return withTenant(db, userOf(request).orgId, webhookState);
      },
    );

    // A new address, or the same one with a new secret. The secret is in this answer and never again.
    app.post(
      '/api/staff/webhook',
      {
        config: { ...editors, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { body: WebhookSave, response: { 200: WebhookSaved } },
      },
      async (request, reply) => {
        const { orgId, userId } = userOf(request);
        void reply.header('cache-control', 'no-store');
        return saveWebhook(db, on(), { orgId, userId }, request.body.url);
      },
    );

    app.delete(
      '/api/staff/webhook',
      { config: editors, schema: { response: { 200: WebhookState } } },
      async (request) => {
        on();
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) => removeWebhook(tx, { orgId, userId }));
      },
    );

    done();
  };
