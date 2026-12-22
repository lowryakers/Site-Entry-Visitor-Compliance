// INVARIANT: the demo's tabs stay in the browser (decision 0102 and its
// addendum). Strangers share the demo site, so nothing the tabs load may reach
// the staff app or the server: no staff screen, no staff catalog, no API
// module. Walks every file the tabs import, statically or lazily, from
// apps/web/src/entry/DemoTabs.tsx, so a file added to the demo later is
// checked without anyone listing it. The demo's own files (Demo*.tsx and
// demo-staff/) also never fetch, store anything in the browser, or print.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const web = fileURLToPath(new URL('../../../web/src/', import.meta.url));
const START = resolve(web, 'entry/DemoTabs.tsx');

/** Modules the demo may never load: the staff app, its catalog, every API module. */
const FORBIDDEN: { test: (path: string) => boolean; why: string }[] = [
  { test: (p) => p.startsWith('staff/'), why: 'a staff screen (0102: never the real staff pages)' },
  { test: (p) => /^i18n\/staff[.-]/.test(p), why: 'the staff catalog' },
  { test: (p) => /(^|\/)[\w-]*api\.ts$/.test(p), why: 'an API module' },
];

/** What the demo's own files never do. */
const NEVER: [RegExp, string][] = [
  [/\bfetch\s*\(/, 'fetch'],
  [/XMLHttpRequest|sendBeacon|EventSource|WebSocket/, 'a request'],
  [/localStorage|sessionStorage|indexedDB|document\.cookie|caches\./, 'browser storage'],
  [/window\.print|\bprint\(\)/, 'printing'],
  [/history\.(push|replace)State/, 'the address'],
];
/** DemoTabs writes the outer tab to the address (#front-desk); nothing else may. */
const ADDRESS_OWNER = 'entry/DemoTabs.tsx';

const IMPORT =
  /(?:import|export)\s[^'"]*?from\s+['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g;

/** Every file under src/ the demo's tabs reach, by relative imports. */
function reachable(start: string): string[] {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2];
      if (!spec) continue;
      const target = resolve(dirname(file), spec);
      if (existsSync(target)) walk(target);
    }
  };
  walk(start);
  return [...seen].map((f) => relative(web, f)).sort();
}

const files = reachable(START);
const own = (p: string) => /^entry\/(Demo[\w]*\.tsx|demo-staff\/)/.test(p);

it('finds the demo and its staff-side sample', () => {
  expect(files).toContain('entry/DemoSamples.tsx');
  expect(files).toContain('entry/demo-staff/StaffSample.tsx');
  expect(files).toContain('i18n/demo-en.ts');
});

it('the demo never loads a staff screen, the staff catalog or an API module', () => {
  const bad = files.flatMap((p) => FORBIDDEN.filter((f) => f.test(p)).map((f) => `${p}: ${f.why}`));
  expect(bad).toEqual([]);
});

it("the demo's own files never fetch, store, print or change the address", () => {
  const bad = files.filter(own).flatMap((p) => {
    const text = readFileSync(resolve(web, p), 'utf8')
      // Comments may name what the code never does.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    return NEVER.filter(
      ([re, what]) => re.test(text) && !(what === 'the address' && p === ADDRESS_OWNER),
    ).map(([, what]) => `${p}: ${what}`);
  });
  expect(bad).toEqual([]);
});
