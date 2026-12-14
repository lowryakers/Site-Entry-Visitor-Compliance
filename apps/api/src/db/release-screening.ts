// The screening count, printed by `release` (the pre-deploy) before migrations
// until SCREENING_CHECK_UNTIL, so production's deploy log shows it once the
// change ships (PR #98 decides what the scrub does with it, and removes this).
// It never blocks a deploy: a refusal is logged as lines, an error as one line,
// and release carries on to migrations either way.
import pg from 'pg';
import { migrate } from './migrate.ts';
import { runScreeningCheck } from './screening-check.ts';

/** The first day the check is no longer run. Self-expiring, in case #98 never removes it. */
export const SCREENING_CHECK_UNTIL = new Date('2026-12-31T00:00:00Z');

/** An error's reason without any connection string or password in it. */
export function safeReason(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? `${e.code} ` : '';
  const message = typeof e.message === 'string' ? e.message : String(err);
  return (code + message)
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[connection string]')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

export interface ReleaseScreeningOptions {
  url: string;
  log: (line: string) => void;
  now?: Date;
  /** For tests: what runs the check. */
  check?: typeof runScreeningCheck;
}

/** Runs the check if the date allows, logs its lines and a verdict, and never throws. */
export async function releaseScreeningCheck(options: ReleaseScreeningOptions): Promise<void> {
  const { url, log } = options;
  if ((options.now ?? new Date()) >= SCREENING_CHECK_UNTIL) return;
  const check = options.check ?? runScreeningCheck;
  let client: pg.Client | null = null;
  try {
    client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
    await client.connect();
    const result = await check(client);
    for (const line of result.lines) log(`screening check ${line.status.padEnd(4)}  ${line.text}`);
    const verdict =
      result.stored === null ? 'REFUSED' : result.stored === 0 ? 'NONE STORED' : 'STORED';
    log(`SCREENING CHECK: ${verdict}`);
  } catch (err) {
    log(`SCREENING CHECK: ERROR ${safeReason(err)}`);
  } finally {
    await client?.end().catch(() => undefined);
  }
}

/** What release does to the database: the screening count (never throws), then pending migrations. */
export async function releaseDatabase(
  options: ReleaseScreeningOptions & { dir?: string },
): Promise<string[]> {
  await releaseScreeningCheck(options);
  return migrate(options.url, {
    ...(options.dir ? { dir: options.dir } : {}),
    log: options.log,
  });
}
