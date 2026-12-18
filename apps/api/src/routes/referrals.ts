// Give a month, get a month (decision 0097): Setup, Refer a plant, for owners
// and admins (staff get 403), and the sign-up page's check of a ?ref= code.
import { ReferralCheck, ReferralSection } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { referralSection, referrerOf } from '../billing/referrals.ts';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { userOf } from '../http/user-auth.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;

export const referralRoutes =
  (db: Database, publicUrl: string): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // The site's link, made the first time it is asked for, and how its referrals went.
    app.get(
      '/api/staff/referrals',
      { config: editors, schema: { response: { 200: ReferralSection } } },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) => referralSection(tx, { orgId, userId }, publicUrl));
      },
    );

    // Whether a code is a site's: the sign-up page's one quiet line. Nothing
    // about the site. Rate limited, so codes cannot be guessed at speed.
    app.get(
      '/api/referrals/check',
      {
        config: { access: 'public', rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: {
          querystring: z.object({ code: z.string().max(32) }),
          response: { 200: ReferralCheck },
        },
      },
      async (request) => ({ valid: (await referrerOf(db, request.query.code)) !== null }),
    );

    done();
  };
