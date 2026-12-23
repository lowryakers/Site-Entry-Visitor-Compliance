// Our own check-in record (decision 0075): the public page /record.
//
// It reads one thing: app.check_in_record, the sums across every site for the
// 30 full days ending yesterday (UTC). It opens no tenant, so no row of any
// site is reachable from here. Read once a day per instance; limited like the
// other public pages that crawlers read more than people do.
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { RECORD_PATH, recordPage, type RecordView } from '../site/record.ts';

/** The last full day (UTC) before `now`. */
export const lastFullDay = (now: Date) =>
  new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);

/** The sums for the 30 days ending `through`, across every site but the demo. */
export async function readRecord(db: Database, through: string): Promise<RecordView> {
  const { rows } = await sql<{
    started: string;
    finished: string;
    errors: string;
    sites: number;
  }>`SELECT * FROM app.check_in_record(${through}::date)`.execute(db);
  const row = rows[0];
  return {
    state: 'read',
    through,
    started: Number(row?.started ?? 0),
    finished: Number(row?.finished ?? 0),
    errors: Number(row?.errors ?? 0),
    sites: row?.sites ?? 0,
  };
}

export const recordRoutes =
  (
    db: Database,
    publicUrl: string,
    options: { demoEnabled?: boolean; schedulingEnabled?: boolean; now?: () => Date } = {},
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const appUrl = publicUrl.replace(/\/+$/, '');
    const now = options.now ?? (() => new Date());
    // One read per day: the page for that day, kept until the day changes.
    let cached: { through: string; page: Promise<string> } | undefined;
    const pageFor = (through: string) => {
      if (cached?.through !== through) {
        const page = readRecord(db, through).then((view) =>
          recordPage(
            view,
            appUrl,
            options.demoEnabled === true,
            options.schedulingEnabled === true,
          ),
        );
        cached = { through, page };
        // A failed read is not kept: the next request tries again.
        page.catch(() => {
          if (cached?.page === page) cached = undefined;
        });
      }
      return cached.page;
    };

    app.get(
      RECORD_PATH,
      {
        config: { access: 'public', file: true, rateLimit: { max: 60, timeWindow: '1 minute' } },
      },
      async (request, reply) => {
        try {
          const body = await pageFor(lastFullDay(now()));
          return await reply
            .header('cache-control', 'public, max-age=3600')
            .type('text/html; charset=utf-8')
            .send(body);
        } catch (err) {
          request.log.error({ err }, 'check-in record could not be read');
          return reply
            .code(503)
            .header('cache-control', 'no-store')
            .type('text/html; charset=utf-8')
            .send(
              recordPage(
                { state: 'unavailable' },
                appUrl,
                options.demoEnabled === true,
                options.schedulingEnabled === true,
              ),
            );
        }
      },
    );

    done();
  };
