// Serves the built web app (apps/web/dist) from the same origin as the API: one
// service, one address, no cross-origin setup. Any path that is not a file is
// the single-page app's own route (/e/<token>, a pass link...) and gets
// index.html. Unknown /api paths still answer as API 404s.
import { existsSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { notFound } from '../http/http-error.ts';

export const DEFAULT_WEB_ROOT = fileURLToPath(new URL('../../../web/dist/', import.meta.url));

export async function webRoutes(app: FastifyInstance, root: string): Promise<void> {
  await app.register(fastifyStatic, { root, serve: false });

  const isFile = (relative: string) => {
    const full = normalize(join(root, relative));
    if (!full.startsWith(normalize(root + sep))) return false;
    return existsSync(full) && statSync(full).isFile();
  };

  app.get('/*', { config: { access: 'public', asset: true } }, async (request, reply) => {
    const path = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/^\/+/, '');
    if (path === 'api' || path.startsWith('api/')) throw notFound();

    if (path && isFile(path)) {
      // Built assets carry a content hash in their name and never change.
      const immutable = path.startsWith('assets/');
      return reply.sendFile(path, {
        maxAge: immutable ? 31_536_000_000 : 0,
        immutable,
      });
    }
    if (!isFile('index.html')) throw notFound('The web app has not been built');
    // The app shell is never cached, so a deploy reaches every phone at once.
    return reply
      .header('cache-control', 'no-cache')
      .sendFile('index.html', { cacheControl: false });
  });
}
