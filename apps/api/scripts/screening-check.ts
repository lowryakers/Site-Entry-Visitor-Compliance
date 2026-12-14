// Read-only count of visits that still hold a screening answer
// (docs/screening-scrub.md), run as a one-off Railway job like restore-job:
//   SCREENING_CHECK_URL=… pnpm --filter @app/api screening:check
// SCREENING_CHECK_URL is the Postgres service's superuser URL, set as a Railway
// reference variable. The database name defaults to site_entry
// (SCREENING_CHECK_DATABASE). Prints the host, counts and timestamps only:
// never a URL, a password, an id or an answer.
// Ends with SCREENING CHECK: NONE STORED (exit 0) or STORED (exit 1); exit 2
// when the variable is missing or not a postgres:// URL; FAILED (exit 1) when
// the check could not run.
import pg from 'pg';
import { runScreeningCheck } from '../src/db/screening-check.ts';

const raw = process.env.SCREENING_CHECK_URL;
const database = process.env.SCREENING_CHECK_DATABASE || 'site_entry';
if (!raw) {
  console.error(
    'SCREENING_CHECK_URL is not set. Set it as a reference to the Postgres service’s superuser URL (Railway: ${{Postgres.DATABASE_URL}}).',
  );
  process.exit(2);
}
let url: URL;
try {
  url = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('not postgres');
  url.pathname = `/${encodeURIComponent(database)}`;
} catch {
  console.error('SCREENING_CHECK_URL is not a postgres:// URL.');
  process.exit(2);
}

console.log(`Screening check · host ${url.hostname} · database ${database}`);
const client = new pg.Client({ connectionString: url.toString() });
let verdict = 'FAILED';
try {
  await client.connect();
  const result = await runScreeningCheck(client);
  for (const line of result.lines) console.log(`${line.status.padEnd(4)}  ${line.text}`);
  if (result.stored !== null) verdict = result.stored === 0 ? 'NONE STORED' : 'STORED';
} catch (err) {
  // The driver's message names the host at most; never the URL.
  console.log(`FAIL  could not run the check: ${(err as Error).message}`);
} finally {
  await client.end().catch(() => undefined);
}
console.log(`SCREENING CHECK: ${verdict}`);
process.exit(verdict === 'NONE STORED' ? 0 : 1);
