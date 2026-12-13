// The owner's in-app request for a G2 review (decision 0064). The page asks
// whether to show the banner; the server decides, and answers only yes (with
// the listing's URL) or no. With the feature off, the answer is always no and
// recording an answer is a 404.
import { ReviewAskAnswer, ReviewAskState } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { answerReviewAsk, reviewAskState, type ReviewAskSettings } from '../domain/review-ask.ts';
import { notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

// The account owner only: never an admin, staff, a visitor or a carrier.
const owners = { access: 'user', roles: ['owner'] } as const;

export const reviewAskRoutes =
  (deps: {
    db: Database;
    settings: ReviewAskSettings | null;
    billingEnabled: boolean;
    now?: () => Date;
  }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const now = deps.now ?? (() => new Date());

    app.get(
      '/api/review-ask',
      { config: owners, schema: { response: { 200: ReviewAskState } } },
      async (request) => {
        if (!deps.settings) return { show: false as const };
        const { orgId, role } = userOf(request);
        return withTenant(deps.db, orgId, (tx) =>
          reviewAskState(tx, deps.settings, {
            now: now(),
            role,
            billingEnabled: deps.billingEnabled,
          }),
        );
      },
    );

    // "Not now" or "Leave a review". Same-origin like every change (same-origin.ts).
    app.post(
      '/api/review-ask',
      {
        config: { ...owners, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: {
          body: ReviewAskAnswer,
          response: { 200: z.object({ recorded: z.boolean() }) },
        },
      },
      async (request) => {
        const settings = deps.settings;
        if (!settings) throw notFound();
        const { orgId, userId, role } = userOf(request);
        return withTenant(deps.db, orgId, (tx) =>
          answerReviewAsk(tx, settings, {
            now: now(),
            orgId,
            userId,
            role,
            billingEnabled: deps.billingEnabled,
            action: request.body.action,
          }),
        );
      },
    );

    done();
  };
