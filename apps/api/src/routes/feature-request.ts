// "Request a feature" (decision 0101): any signed-in staff member writes what
// would make Entrisa easier, and it goes to Entrisa's inbox as an email. The
// text is kept nowhere else: not in a table, not in the audit log, not in a log
// line. The audit entry says only that one was sent, which is also what the
// day's cap counts.
import { FEATURE_REQUEST_MAX, FeatureRequest, FeatureRequestSent } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { sql } from 'kysely';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

/** Each one emails Entrisa, so a site sends a handful a day at most. */
export const FEATURE_REQUESTS_PER_DAY = 10;
/** Per address, as setup help and the team routes limit theirs. */
export const FEATURE_REQUEST_RATE = { max: 3, timeWindow: '1 minute' } as const;
const ACTION = 'feature_request.sent';

async function sentToday(tx: TenantTx): Promise<number> {
  const { rows } = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM audit_log
     WHERE action = ${ACTION} AND occurred_at > now() - interval '1 day'`.execute(tx);
  return rows[0]?.n ?? 0;
}

/** The page it was sent from, on one line; anything that is not a path is not named. */
const pageOf = (page: string) => {
  const line = page.replace(/[\r\n]+/g, ' ').trim();
  return line.startsWith('/') ? line : 'not given';
};

export const featureRequestRoutes =
  (deps: { db: Database; emailQueued: () => void }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.post(
      '/api/staff/feature-requests',
      {
        // Changes nothing at the site: open to a person with some of the locations (decision 0106).
        config: { access: 'user', locations: 'scoped', rateLimit: FEATURE_REQUEST_RATE },
        schema: { body: FeatureRequest, response: { 200: FeatureRequestSent } },
      },
      async (request) => {
        const { orgId, userId, role } = userOf(request);
        const text = request.body.text.trim();
        if (!text) throw badRequest('Write what would make Entrisa easier, then send it.');
        if (text.length > FEATURE_REQUEST_MAX)
          throw badRequest(
            `That is longer than ${FEATURE_REQUEST_MAX.toLocaleString('en-US')} characters. Shorten it and send it again.`,
          );
        await withTenant(deps.db, orgId, async (tx) => {
          // One at a time per site, so two sent together cannot both pass the cap.
          await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'feature_request:' + orgId}, 0))`.execute(
            tx,
          );
          if ((await sentToday(tx)) >= FEATURE_REQUESTS_PER_DAY)
            throw new HttpError(
              429,
              'rate_limited',
              'Your site has sent as many requests as it can today. Try again tomorrow.',
            );
          const sender = await tx
            .selectFrom('users')
            .select(['name', 'email'])
            .where('id', '=', userId)
            .executeTakeFirstOrThrow();
          const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
          await tx
            .insertInto('outbound_emails')
            .values({
              org_id: orgId,
              to_address: COMPANY.email,
              template: 'feature_request',
              language: 'en',
              data: JSON.stringify({
                organizationName: org.name,
                senderName: sender.name,
                senderEmail: sender.email,
                role,
                page: pageOf(request.body.page),
                text,
              }),
            })
            .execute();
          // No free text in the audit log: who sent one, and when.
          await tx
            .insertInto('audit_log')
            .values({
              org_id: orgId,
              actor_type: 'user',
              actor_id: userId,
              action: ACTION,
              data: JSON.stringify({}),
            })
            .execute();
        });
        deps.emailQueued();
        return { sent: true as const };
      },
    );
    done();
  };
