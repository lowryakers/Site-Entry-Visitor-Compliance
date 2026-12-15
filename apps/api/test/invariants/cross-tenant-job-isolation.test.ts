// INVARIANT: a test file that runs a job working across every organization (the
// nightly purge, the storage verifier, deletions, the orphan sweep, the job
// runner) has a database of its own. In the shared test database the job would
// meet other files' rows, changing under it, and fail or pass by timing (the
// 0021 addendum; the 0058 December 15 addendum: another file's verifier, with
// its own bucket, claimed this file's upload and put off its check a minute).
// The storage jobs are read from their source, so a job added later is covered
// without anyone listing it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = fileURLToPath(new URL('../../src/', import.meta.url));

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return testFiles(path);
    return name.endsWith('.test.ts') ? [path] : [];
  });
}

/** Exported functions that take the whole database (not one tenant's transaction). */
function jobsIn(file: string): string[] {
  const text = readFileSync(join(src, file), 'utf8');
  return [...text.matchAll(/^export (?:async )?function (\w+)\(\s*db: Database\b/gm)].map(
    (m) => m[1] ?? '',
  );
}

describe('cross-tenant job isolation', () => {
  const jobs = [...jobsIn('storage/jobs.ts'), ...jobsIn('jobs.ts')];
  const runsAJob = new RegExp(
    `SELECT\\s+app\\.purge_expired_records\\(|\\b(?:${jobs.join('|')})\\(`,
  );

  it('finds the jobs it guards', () => {
    expect(jobs).toEqual(expect.arrayContaining(['verifyPendingUploads', 'startJobs']));
  });

  it('every test file that runs one uses isolatedDatabase()', () => {
    const callers = testFiles(root).filter((f) => runsAJob.test(readFileSync(f, 'utf8')));
    expect(callers.length).toBeGreaterThan(0);
    const shared = callers
      .filter((f) => !/^isolatedDatabase\('[a-z_]+'\);$/m.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f));
    expect(shared, 'files running a cross-tenant job on the shared database').toEqual([]);
  });
});
