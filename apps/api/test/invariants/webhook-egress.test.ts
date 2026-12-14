// INVARIANT: the webhook sender's test-only door stays in the tests (decision
// 0069). `unsafeForTests` lets a delivery reach this machine and trust a
// made-up certificate; set anywhere under src/, it would open the server's
// own network to any site's webhook. Covers files added later without
// anyone listing them.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

describe('webhook egress', () => {
  it('no file under src/ sets unsafeForTests', () => {
    const setters = sourceFiles(src).filter((f) =>
      // A property being given a value: `unsafeForTests:` or `unsafeForTests =`,
      // outside the one interface that declares it (`unsafeForTests?:`).
      /\bunsafeForTests\s*[:=](?!=)/.test(readFileSync(f, 'utf8')),
    );
    expect(setters.map((f) => relative(src, f))).toEqual([]);
  });

  it('only the sender reads it', () => {
    const readers = sourceFiles(src).filter((f) =>
      /\.unsafeForTests\b/.test(readFileSync(f, 'utf8')),
    );
    expect(readers.map((f) => relative(src, f)).sort()).toEqual([
      'webhooks/deliveries.ts',
      'webhooks/sender.ts',
    ]);
  });
});
