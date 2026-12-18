// "Visitor sign-in by Entrisa" (decisions 0055 and 0097): the link under the
// check-in and the pass goes through here on the app's own address. Each visit
// adds one to that place's count for the day (UTC), then sends the person on to
// /for-your-site on the public website.
//
// Counts and nothing else. Nothing about the person, their phone, the visit or
// the site is read or kept: the route takes no query, sets no cookie and stores
// only (place, day, count). A count that cannot be written is let go; the
// person is sent on either way.
import { COMPANY } from '@app/shared/legal';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { FOR_YOUR_SITE_PATH } from '../site/registry.ts';

/** Where the link sits: its campaign, and the only thing a count is kept by. */
export const SITE_LINK_PLACES = ['check-in', 'visitor-pass'] as const;
export type SiteLinkPlace = (typeof SITE_LINK_PLACES)[number];

/** The route the visitor link points at, on the app's address. */
export const siteLinkPath = (place: SiteLinkPlace) => `/r/site-link/${place}`;

/** Where it sends the person: the same for everyone; the campaign says only which screen. */
export const siteLinkDestination = (place: SiteLinkPlace) =>
  `${COMPANY.website.replace(/\/+$/, '')}${FOR_YOUR_SITE_PATH}?utm_source=entrisa-app&utm_medium=referral&utm_campaign=${place}`;

const isPlace = (value: string): value is SiteLinkPlace =>
  (SITE_LINK_PLACES as readonly string[]).includes(value);

/** A real person follows the link once; a script that loops is held to this,
 * per address, as the other public pages are (counts are a rough signal). */
export const SITE_LINK_RATE_LIMIT = { max: 20, timeWindow: '1 minute' } as const;

export const siteLinkRoutes =
  (db: Database, now: () => Date = () => new Date()): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/r/site-link/:place',
      {
        schema: { params: z.object({ place: z.string().max(40) }) },
        config: { access: 'public', file: true, rateLimit: SITE_LINK_RATE_LIMIT },
        // Not in the request log (decision 0097): Fastify's own "incoming
        // request" and "request completed" lines carry the caller's address and
        // the path, so this route writes none, so that "we do not record who
        // tapped it" holds.
        logLevel: 'silent',
      },
      async (request, reply) => {
        const { place } = request.params;
        if (!isPlace(place)) {
          reply.callNotFound();
          return reply;
        }
        const day = now().toISOString().slice(0, 10);
        // A HEAD is a link preview or a prefetch, not a person following it.
        if (request.method === 'GET')
          try {
            await db
              .insertInto('growth.site_link_clicks')
              .values({ place, day, count: 1 })
              .onConflict((oc) =>
                oc
                  .columns(['place', 'day'])
                  .doUpdateSet({ count: sql<number>`growth.site_link_clicks.count + 1` }),
              )
              .execute();
          } catch (error) {
            // A rough signal: never worth holding the person up for.
            // The server's logger, not the request's: the error and nothing
            // about who asked.
            app.log.warn({ err: error }, 'site link count not written');
          }
        return reply.header('cache-control', 'no-store').redirect(siteLinkDestination(place), 302);
      },
    );
    done();
  };
