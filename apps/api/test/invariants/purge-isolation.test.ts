// INVARIANT: a test file that runs the nightly purge has a database of its own.
// The purge works across every organization: in the shared test database it
// would meet other files' rows, changing under it, and fail or pass by timing
// (the 0021 addendum). Covers files added later without anyone listing them.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return testFiles(path);
    return name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('purge isolation', () => {
  it('every test file that calls the purge uses isolatedDatabase()', () => {
    const callers = testFiles(root).filter((f) =>
      /SELECT\s+app\.purge_expired_records\(/.test(readFileSync(f, 'utf8')),
    );
    expect(callers.length).toBeGreaterThan(0);
    const shared = callers
      .filter((f) => !/^isolatedDatabase\('[a-z_]+'\);$/m.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f));
    expect(shared, 'files running the purge on the shared database').toEqual([]);
  });
});
