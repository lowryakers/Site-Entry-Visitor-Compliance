// INVARIANT: no test sends a form, real or made up, to a model provider
// (decision 0080). Every test file runs with test/support/no-model-calls.ts,
// the browser suites run the fake reader, and the one adapter test hands the
// SDK its own fetch. Customer files (fixtures/private) are never read by a test.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Not imported from the guard: importing it would install it, and this test
// must see whether vitest.config.ts installs it for every file.
const MODEL_HOSTS = ['api.anthropic.com'];

const repo = fileURLToPath(new URL('../../../../', import.meta.url));

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) filesUnder(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

it('a request to a model provider fails inside every test', async () => {
  const config = readFileSync(join(repo, 'apps/api/vitest.config.ts'), 'utf8');
  expect(config).toMatch(/setupFiles: \['test\/support\/no-model-calls\.ts'\]/);
  for (const host of MODEL_HOSTS)
    await expect(fetch(`https://${host}/v1/messages`, { method: 'POST' })).rejects.toThrow(
      /use the fake reader/,
    );
});

it('every Anthropic reader a test builds is handed its own fetch', () => {
  const tests = [join(repo, 'apps/api/test'), join(repo, 'apps/web/e2e')].flatMap((d) =>
    filesUnder(d),
  );
  const offenders = tests.filter((f) => {
    const calls = readFileSync(f, 'utf8').match(/anthropicReader\(\{[^}]*\}/g) ?? [];
    return calls.some((c) => !/\bfetch\b/.test(c));
  });
  expect(offenders).toEqual([]);
});

it('the browser suites run the fake reader, with a stand-in key', () => {
  const config = readFileSync(join(repo, 'apps/web/playwright.config.ts'), 'utf8');
  expect(config).toMatch(/PAPER_FORM_PROVIDER: 'fake'/);
  // The key only switches the feature on there; any value given is a stand-in.
  const keys = [...config.matchAll(/ANTHROPIC_API_KEY:\s*'([^']*)'/g)].map((m) => m[1]);
  expect(keys.length).toBeGreaterThan(0);
  expect(keys.every((k) => k?.startsWith('fake-'))).toBe(true);
  expect(config.match(/ANTHROPIC_API_KEY/g)?.length).toBe(keys.length);
});

it('no test reads a customer file', () => {
  const tests = [join(repo, 'apps/api/test'), join(repo, 'apps/web/e2e')].flatMap((d) =>
    filesUnder(d),
  );
  const offenders = tests.filter(
    (f) =>
      !f.endsWith('no-model-calls.test.ts') && readFileSync(f, 'utf8').includes('fixtures/private'),
  );
  expect(offenders).toEqual([]);
});
