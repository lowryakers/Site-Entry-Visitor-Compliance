// The restore test as a one-off job inside Railway (docs/restore-test.md):
// checks production (the read-only baseline) and the restored copy with the
// same read-only check as restore:check, then compares their row counts.
//   BASELINE_DATABASE_URL=… RESTORED_DATABASE_URL=… pnpm --filter @app/api restore:job
// Both are the Postgres services' superuser URLs, set as Railway reference
// variables. The database name defaults to site_entry (RESTORE_JOB_DATABASE).
// Prints no URL, password or row data: the host, counts and timestamps only.
// Ends with RESTORE JOB: PASS (exit 0) or FAIL (exit 1); exit 2 when a
// variable is missing or not a postgres:// URL.
import pg from 'pg';
import { MIGRATIONS_DIR } from '../src/db/migrate.ts';
import { runRestoreCheck, type RestoreCheckResult } from '../src/db/restore-check.ts';
import { compareRestore } from '../src/db/restore-job.ts';

const TARGETS = [
  { variable: 'BASELINE_DATABASE_URL', label: 'production' },
  { variable: 'RESTORED_DATABASE_URL', label: 'restored' },
] as const;
const database = process.env.RESTORE_JOB_DATABASE || 'site_entry';

// Read and check both variables before connecting to anything. Only their
// names are ever printed.
const urls: URL[] = [];
const problems: string[] = [];
for (const { variable } of TARGETS) {
  const raw = process.env[variable];
  if (!raw) {
    problems.push(`${variable} is not set.`);
    continue;
  }
  try {
    const url = new URL(raw);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('not postgres');
    url.pathname = `/${encodeURIComponent(database)}`;
    urls.push(url);
  } catch {
    problems.push(`${variable} is not a postgres:// URL.`);
  }
}
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  console.error(
    'Set both as references to the Postgres services’ superuser URLs (Railway: ${{Postgres.DATABASE_URL}} and ${{pg-restore-test.DATABASE_URL}}).',
  );
  process.exit(2);
}

/** One target's check, printed exactly as restore:check prints it. */
async function check(label: string, url: URL): Promise<RestoreCheckResult | null> {
  console.log(`Restore check: ${label} · host ${url.hostname} · database ${database}`);
  const client = new pg.Client({ connectionString: url.toString() });
  let result: RestoreCheckResult | null = null;
  try {
    await client.connect();
    result = await runRestoreCheck(client, { migrationsDir: MIGRATIONS_DIR });
    for (const line of result.lines) console.log(`${line.status.padEnd(4)}  ${line.text}`);
  } catch (err) {
    // The driver's message names the host at most; never the URL.
    console.log(`FAIL  could not run the check: ${(err as Error).message}`);
  } finally {
    await client.end().catch(() => undefined);
  }
  console.log(result?.ok ? 'RESULT: OK' : 'RESULT: FAILED');
  console.log('');
  return result;
}

// Both targets, even when the first fails, so one run shows everything.
const results: (RestoreCheckResult | null)[] = [];
for (const [i, { label }] of TARGETS.entries()) {
  const url = urls[i];
  if (url) results.push(await check(label, url));
}
const [baseline, restored] = results;

console.log('COMPARISON (row counts: production baseline vs restored copy)');
for (const line of compareRestore(baseline ?? null, restored ?? null))
  console.log(`${line.status.padEnd(4)}  ${line.text}`);
console.log('');

const pass = results.length === TARGETS.length && results.every((r) => r?.ok === true);
console.log(pass ? 'RESTORE JOB: PASS' : 'RESTORE JOB: FAIL');
process.exit(pass ? 0 : 1);
