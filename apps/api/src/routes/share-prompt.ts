// "Tell another plant manager" on On site (decision 0100): owners and admins
// only (staff get 403). Same-origin like every change.
import { SharePromptAnswer, SharePromptState } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  answerSharePrompt,
  sharePromptState,
  type SharePromptDeps,
} from '../domain/share-prompt.ts';
import { userOf } from '../http/user-auth.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;

export const sharePromptRoutes =
  (deps: SharePromptDeps & { db: Database; now?: () => Date }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const now = deps.now ?? (() => new Date());

    app.get(
      '/api/staff/share-prompt',
      { config: editors, schema: { response: { 200: SharePromptState } } },
      async (request) => {
        const { orgId, userId, role, locations } = userOf(request);
        // A site-wide ask, answered for the whole site: not offered to an admin
        // with some of the locations, whose answer would be refused (decision 0106).
        if (locations) return { show: false as const };
        return withTenant(deps.db, orgId, (tx) =>
          sharePromptState(tx, deps, { now: now(), orgId, userId, role }),
        );
      },
    );

    app.post(
      '/api/staff/share-prompt',
      {
        config: { ...editors, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: {
          body: SharePromptAnswer,
          response: { 200: z.object({ recorded: z.boolean() }) },
        },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return withTenant(deps.db, orgId, (tx) =>
          answerSharePrompt(tx, { now: now(), orgId, userId, answer: request.body }),
        );
      },
    );

    done();
  };
