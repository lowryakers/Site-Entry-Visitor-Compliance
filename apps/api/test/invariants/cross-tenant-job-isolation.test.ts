// INVARIANT: a test file that runs a job working across every organization (the
// nightly purge, the storage verifier and deletions, the orphan sweep, the
// email outbox, webhook deliveries, the job runner), or calls one of the
// database's cross-tenant claim or purge functions itself, has a database of
// its own. In the shared test database the job would meet other files' rows,
// changing under it, and fail or pass by timing (the 0021 addendum; the 0058
// December 15 addendum: another file's verifier, with its own bucket, claimed
// this file's upload and put off its check a minute).
//
// The jobs are read from the source: an exported function whose first
// parameter is the whole database, in a file whose SQL claims or purges across
// organizations or works the storage schema. A job added later is covered
// without anyone listing it. A job given an injected fake (the email
// dispatcher's in-memory outbox) touches no database and is not a caller.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = fileURLToPath(new URL('../../src/', import.meta.url));

function filesIn(dir: string, suffix: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesIn(path, suffix);
    return name.endsWith(suffix) ? [path] : [];
  });
}

/** SQL that calls a cross-tenant claim or purge function (not a mention in a list). */
const crossTenantCall = /\b(?:SELECT|FROM)\s[^'"`;]*?\bapp\.(?:claim|purge)_\w+\(/;
const crossTenantSql = new RegExp(`${crossTenantCall.source}|\\bstorage\\.(?:deletions|sweeps)\\b`);

const jobs = filesIn(src, '.ts')
  .filter((f) => !f.endsWith('.gen.ts') && crossTenantSql.test(readFileSync(f, 'utf8')))
  .flatMap((f) =>
    [
      ...readFileSync(f, 'utf8').matchAll(/^export (?:async )?function (\w+)\(\s*db: Database\b/gm),
    ].map((m) => m[1] ?? ''),
  );

describe('cross-tenant job isolation', () => {
  it('finds the jobs it guards', () => {
    expect(jobs).toEqual(
      expect.arrayContaining([
        'verifyPendingUploads',
        'processDeletions',
        'dispatchDueWebhooks',
        'sqlOutbox',
        'startJobs',
      ]),
    );
  });

  it('every test file that runs one uses isolatedDatabase()', () => {
    const runsAJob = new RegExp(`${crossTenantCall.source}|\\b(?:${jobs.join('|')})\\(`);
    const callers = filesIn(root, '.test.ts').filter((f) => runsAJob.test(readFileSync(f, 'utf8')));
    expect(callers.length).toBeGreaterThan(0);
    const shared = callers
      .filter((f) => !/^isolatedDatabase\('[a-z_]+'\);$/m.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f));
    expect(shared, 'files running a cross-tenant job on the shared database').toEqual([]);
  });
});
