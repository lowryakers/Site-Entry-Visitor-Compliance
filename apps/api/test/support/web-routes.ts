// The web app's top-level routes, read from its source: App.tsx, then every
// router it renders outside a `nest` route (whose routes are relative to it).
// Shared by the checks that must cover every page the router has.
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../../../web/src/', import.meta.url));

/** The file a component name in `file` comes from: a lazy import or a plain one. */
function source(text: string, name: string, file: string): string | undefined {
  const lazy = new RegExp(`const ${name} = lazy\\(\\s*\\(\\) =>\\s*import\\('([^']+)'\\)`).exec(
    text,
  );
  const plain = new RegExp(`import (?:${name}|\\{[^}]*\\b${name}\\b[^}]*\\}) from '([^']+)'`).exec(
    text,
  );
  const spec = lazy?.[1] ?? plain?.[1];
  return spec?.startsWith('.') ? resolve(dirname(file), spec) : undefined;
}

/** Every `<Route path>` reached from `file` without passing through a `nest` route. */
export function topLevel(
  file: string,
  seen = new Set<string>(),
): { file: string; pattern: string }[] {
  seen.add(file);
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/<Route\b((?:=>|[^>])*?)(?:\/>|>([\s\S]*?)<\/Route>)/g)].flatMap(
    ([, attrs = '', body = '']) => {
      const pattern = /path="([^"]+)"/.exec(attrs)?.[1];
      const own = pattern ? [{ file: relative(web, file), pattern }] : [];
      if (/\bnest\b/.test(attrs)) return own;
      const routers = [...`${attrs} ${body}`.matchAll(/\b([A-Z]\w*)\b/g)]
        .map(([, name = '']) => source(text, name, file))
        .filter(
          (f): f is string => !!f && !seen.has(f) && readFileSync(f, 'utf8').includes('<Route'),
        );
      return [...own, ...[...new Set(routers)].flatMap((f) => topLevel(f, seen))];
    },
  );
}

/** Every top-level `<Route path>` of the web app, with the file it is in. */
export const webAppRoutes = () => topLevel(join(web, 'App.tsx'));
