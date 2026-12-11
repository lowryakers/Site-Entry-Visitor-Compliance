// Read-only check of a database restored from a backup (docs/restore-test.md):
//   RESTORE_CHECK_URL='postgres://…' pnpm --filter @app/api restore:check -- --label restored
// Prints PASS / FAIL / INFO lines, then RESULT. Exit 0 when every check
// passes, 1 when one fails, 2 when RESTORE_CHECK_URL is missing or malformed.
// Never prints the URL or a password: the host only.
import pg from 'pg';
import { MIGRATIONS_DIR } from '../src/db/migrate.ts';
import { runRestoreCheck } from '../src/db/restore-check.ts';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const raw = process.env.RESTORE_CHECK_URL;
if (!raw) {
  console.error(
    'RESTORE_CHECK_URL is not set. Give the database superuser URL (Railway: the Postgres service’s DATABASE_URL, used from a service inside the project).',
  );
  process.exit(2);
}
let url: URL;
try {
  url = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('not postgres');
} catch {
  console.error('RESTORE_CHECK_URL is not a postgres:// URL.');
  process.exit(2);
}
const database = arg('--database');
if (database) url.pathname = `/${encodeURIComponent(database)}`;
const label = arg('--label') ?? 'unlabelled';

console.log(
  `Restore check: ${label} · host ${url.hostname} · database ${decodeURIComponent(url.pathname.slice(1)) || '(default)'}`,
);

const client = new pg.Client({ connectionString: url.toString() });
let ok = false;
try {
  await client.connect();
  const result = await runRestoreCheck(client, { migrationsDir: MIGRATIONS_DIR });
  for (const line of result.lines) console.log(`${line.status.padEnd(4)}  ${line.text}`);
  ok = result.ok;
} catch (err) {
  // The driver's message names the host at most; never the URL.
  console.log(`FAIL  could not run the check: ${(err as Error).message}`);
} finally {
  await client.end().catch(() => undefined);
}
console.log(ok ? 'RESULT: OK' : 'RESULT: FAILED');
process.exit(ok ? 0 : 1);
