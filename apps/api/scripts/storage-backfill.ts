// Moves files kept in Postgres before decision 0058 into the bucket. Run once,
// by hand, after the deploy:
//
//   pnpm --filter @app/api storage:backfill -- --dry-run      (the default: counts only)
//   pnpm --filter @app/api storage:backfill -- --apply        (02:00-06:00 Denver only)
//   pnpm --filter @app/api storage:backfill -- --pause | --resume
//
// Flags: --batch 5, --sleep-ms 750, --max-minutes 30, --window 02:00-06:00,
// --table documents|booking_files|both. A running --apply checks the pause
// switch between every row. Prints a summary; never a file's contents, a key
// or a credential.
import { z } from 'zod';
import { parseConfig, s3Settings, ServerConfig } from '../src/config.ts';
import { createDatabase } from '../src/db/database.ts';
import { runBackfill, setPaused, type FileTable } from '../src/storage/backfill.ts';
import { createStorage } from '../src/storage/index.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1]?.startsWith('--')
    ? (args[i + 1] ?? fallback)
    : fallback;
};

const Flags = z.object({
  batch: z.coerce.number().int().min(1).max(100),
  sleepMs: z.coerce.number().int().min(0).max(60_000),
  maxMinutes: z.coerce.number().min(1).max(240),
  window: z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/),
  table: z.enum(['documents', 'booking_files', 'both']),
});
const flags = Flags.parse({
  batch: value('batch', '5'),
  sleepMs: value('sleep-ms', '750'),
  maxMinutes: value('max-minutes', '30'),
  window: value('window', '02:00-06:00'),
  table: value('table', 'both'),
});

const config = parseConfig(ServerConfig);
const settings = s3Settings(config);
const db = createDatabase(config.DATABASE_URL, { max: 2 });
const out = (line: object) => {
  process.stdout.write(`${JSON.stringify(line)}\n`);
};

try {
  if (flag('pause') || flag('resume')) {
    await setPaused(db, flag('pause'));
    out({ backfill: flag('pause') ? 'paused' : 'resumed' });
  } else if (!settings) {
    out({ backfill: 'no bucket configured (S3_* unset): nothing to do' });
  } else {
    const storage = createStorage(settings, { info: () => undefined, warn: out });
    const [from = '02:00', to = '06:00'] = flags.window.split('-');
    const tables: FileTable[] =
      flags.table === 'both' ? ['documents', 'booking_files'] : [flags.table];
    const summary = await runBackfill(
      db,
      storage,
      { info: out, warn: out },
      {
        apply: flag('apply') && !flag('dry-run'),
        batch: flags.batch,
        sleepMs: flags.sleepMs,
        maxMinutes: flags.maxMinutes,
        window: { from, to },
        tables,
      },
    );
    if (summary.outsideWindow)
      out({ backfill: `outside the ${flags.window} America/Denver window: nothing done` });
    out({ backfill: 'summary', ...summary });
  }
} finally {
  await db.destroy();
}
