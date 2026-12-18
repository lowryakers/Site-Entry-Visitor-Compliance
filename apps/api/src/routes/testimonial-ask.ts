// The owner's testimonial prompt (decision 0103). The page asks whether to
// show it; the server decides, and answers no, or yes with the owner's name
// and the site's name to pre-fill. On whatever the G2 banner's settings: they
// are read only so the two never show together.
import { TestimonialAnswer, TestimonialAskState } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import type { ReviewAskSettings } from '../domain/review-ask.ts';
import { answerTestimonialAsk, testimonialAskState } from '../domain/testimonial-ask.ts';
import { userOf } from '../http/user-auth.ts';

// The account owner only: never an admin, staff, a visitor or a carrier.
const owners = { access: 'user', roles: ['owner'] } as const;

export const testimonialAskRoutes =
  (deps: {
    db: Database;
    /** The G2 banner's settings (decision 0064); null when it is off. */
    g2: ReviewAskSettings | null;
    billingEnabled: boolean;
    emailQueued: () => void;
    now?: () => Date;
  }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const now = deps.now ?? (() => new Date());

    app.get(
      '/api/testimonial-ask',
      { config: owners, schema: { response: { 200: TestimonialAskState } } },
      async (request) => {
        const { orgId, userId, role } = userOf(request);
        return withTenant(deps.db, orgId, (tx) =>
          testimonialAskState(tx, deps.g2, {
            now: now(),
            userId,
            role,
            billingEnabled: deps.billingEnabled,
          }),
        );
      },
    );

    // "Not now" or a send. Same-origin like every change (same-origin.ts).
    app.post(
      '/api/testimonial-ask',
      {
        config: { ...owners, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: {
          body: TestimonialAnswer,
          response: { 200: z.object({ recorded: z.boolean() }) },
        },
      },
      async (request) => {
        const { orgId, userId, role } = userOf(request);
        const result = await withTenant(deps.db, orgId, (tx) =>
          answerTestimonialAsk(tx, deps.g2, {
            now: now(),
            orgId,
            userId,
            role,
            billingEnabled: deps.billingEnabled,
            answer: request.body,
          }),
        );
        if (result.emailQueued) deps.emailQueued();
        return { recorded: result.recorded };
      },
    );

    done();
  };
