// Setup, Integrations: chat host alerts (decision 0113). Owners and admins
// with every location (decision 0106). Every route answers 404 where the
// server has no CHAT_ALERTS_KEY; Slack's two also where its app is not set up.
import {
  ChatAlertsState,
  ChatConnectPasted,
  ChatConnectResult,
  ChatServiceParam,
  ChatTestRequest,
  SlackStart,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { chatState, connectPasted, disconnect, queueTest } from '../chat/deliveries.ts';
import type { ChatSettings } from '../chat/settings.ts';
import { finishSlack, startSlack, SLACK_CALLBACK_PATH } from '../chat/slack.ts';
import type { Database } from '../db/database.ts';
import { currentLocationScope } from '../db/location-scope.ts';
import { withTenant } from '../db/tenant.ts';
import { EVERY_LOCATION_MESSAGE } from '../http/access.ts';
import { HttpError, notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;

/** A read is scoped by default (the route rule); these are for every location alone. */
const everyLocation = () => {
  if (currentLocationScope()?.locations)
    throw new HttpError(403, 'forbidden', EVERY_LOCATION_MESSAGE);
};

export const chatAlertRoutes =
  (
    db: Database,
    settings: ChatSettings | null,
    publicUrl: string,
    onQueued: () => void,
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const on = () => {
      if (!settings) throw notFound();
      return settings;
    };
    const slackOn = () => {
      const s = on();
      if (!s.slack) throw notFound();
      return s.slack;
    };

    app.get(
      '/api/staff/chat-alerts',
      { config: editors, schema: { response: { 200: ChatAlertsState } } },
      async (request) => {
        const s = on();
        everyLocation();
        return withTenant(db, userOf(request).orgId, (tx) => chatState(tx, s.slack !== null));
      },
    );

    // Teams or Google Chat, by pasted address. Replaces the site's earlier one for that service.
    app.post(
      '/api/staff/chat-alerts',
      {
        config: { ...editors, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { body: ChatConnectPasted, response: { 200: ChatConnectResult } },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return connectPasted(db, on(), { orgId, userId }, request.body.service, request.body.url);
      },
    );

    app.delete(
      '/api/staff/chat-alerts/:service',
      { config: editors, schema: { params: ChatServiceParam, response: { 200: ChatAlertsState } } },
      async (request) => {
        const s = on();
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) =>
          disconnect(tx, s, { orgId, userId }, request.params.service),
        );
      },
    );

    app.post(
      '/api/staff/chat-alerts/:service/test',
      {
        config: { ...editors, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: {
          params: ChatServiceParam,
          body: ChatTestRequest,
          response: { 200: ChatAlertsState },
        },
      },
      async (request) => {
        const s = on();
        const { orgId, userId } = userOf(request);
        const state = await withTenant(db, orgId, async (tx) => {
          if (
            !(await queueTest(tx, { orgId, userId }, request.params.service, request.body.language))
          )
            throw notFound('Not connected');
          return chatState(tx, s.slack !== null);
        });
        onQueued();
        return state;
      },
    );

    app.post(
      '/api/staff/chat-alerts/slack/start',
      {
        config: { ...editors, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { response: { 200: SlackStart } },
      },
      async (request, reply) => {
        const slack = slackOn();
        const { orgId, userId } = userOf(request);
        void reply.header('cache-control', 'no-store');
        const url = await withTenant(db, orgId, (tx) =>
          startSlack(tx, slack.clientId, { orgId, userId }, publicUrl),
        );
        return { url };
      },
    );

    // Slack sends the browser back here. Always answers with a way back to
    // Setup, saying how it went; never shows what Slack sent.
    app.get(
      SLACK_CALLBACK_PATH,
      {
        config: { ...editors, file: true, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: {
          querystring: z.object({
            state: z.string().max(200).optional(),
            code: z.string().max(500).optional(),
            error: z.string().max(200).optional(),
          }),
        },
      },
      async (request, reply) => {
        slackOn();
        everyLocation();
        const { orgId, userId } = userOf(request);
        const outcome = await finishSlack(db, on(), { orgId, userId }, request.query, publicUrl);
        return reply
          .header('cache-control', 'no-store')
          .header('referrer-policy', 'no-referrer')
          .redirect(`/app/setup?chat=${outcome}#integrations`, 302);
      },
    );

    done();
  };
