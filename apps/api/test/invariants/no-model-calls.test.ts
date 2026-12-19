// INVARIANT: no test sends a form, real or made up, to a model provider
// (decisions 0083 and 0108). Every test file runs with
// test/support/no-model-calls.ts, the browser suites run the fake readers, and
// every adapter test hands the SDK its own fetch. Customer files
// (fixtures/private) are never read by a test. And in the app itself, every AI
// call goes through one of the two reviewed clients, inline Messages API only.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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
    const calls = readFileSync(f, 'utf8').match(/anthropic(Ai)?Reader\(\{[^}]*\}/g) ?? [];
    return calls.some((c) => !/\bfetch\b/.test(c));
  });
  expect(offenders).toEqual([]);
});

it('the browser suites run the fake reader, with a stand-in key', () => {
  const config = readFileSync(join(repo, 'apps/web/playwright.config.ts'), 'utf8');
  expect(config).toMatch(/PAPER_FORM_PROVIDER: 'fake'/);
  expect(config).toMatch(/AI_PROVIDER: 'fake'/);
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

describe('the app', () => {
  const src = join(repo, 'apps/api/src');
  const files = filesUnder(src).map((f) => ({
    path: relative(src, f),
    text: readFileSync(f, 'utf8'),
  }));
  const SDK_IMPORT = /from '@anthropic-ai\/sdk/;
  const where = (re: RegExp) =>
    files
      .filter((f) => re.test(f.text))
      .map((f) => f.path)
      .sort();

  it('builds an Anthropic client in the two reviewed adapters alone, and the AI reader in main.ts alone', () => {
    // Paper-form drafts (0083) and the shared client every AI feature uses (0108).
    expect(where(SDK_IMPORT)).toEqual(['ai/anthropic.ts', 'paper-forms/anthropic.ts']);
    expect(where(/new Anthropic\(/)).toEqual(['ai/anthropic.ts', 'paper-forms/anthropic.ts']);
    expect(where(/\banthropicAiReader\(/)).toEqual(['ai/anthropic.ts', 'main.ts']);
    // A feature reads through the service, never a reader of its own.
    expect(where(/\.send\(\s*\{\s*feature/)).toEqual(['ai/service.ts']);
  });

  it('reads with AI only through features whose rules say the file is data and ask for no screening answer', () => {
    // A feature names itself to the service (feature: 'coi_reading', ...). Each
    // such file carries AI_FILE_IS_DATA in its system prompt and tells the model
    // never to return a screening answer (decisions 0021, 0108). Covers a
    // feature added later without anyone remembering this list.
    const features = files.filter(
      (f) => !f.path.startsWith('ai/') && /\bfeature:\s*'[a-z_]+_reading'/.test(f.text),
    );
    expect(features.map((f) => f.path)).toContain('domain/certificate-reading.ts');
    for (const f of features) {
      expect(f.text, f.path).toMatch(/\$\{AI_FILE_IS_DATA\}/);
      expect(f.text, f.path).toMatch(/never return[^`]*screening/i);
    }
  });

  it('uses the inline Messages API only: never the Files API, the Batch API, or a file by reference', () => {
    // The SDK is imported by those two files alone (above), so they are the ones to check.
    const clients = files.filter((f) => SDK_IMPORT.test(f.text));
    expect(clients.length).toBe(2);
    for (const f of clients) {
      expect(f.text, f.path).not.toMatch(/\.files\b|\bbatches\b|file_id|type:\s*'(file|url)'/);
      expect(f.text, f.path).toMatch(/client\.messages\s*\.stream\(/);
    }
  });
});
