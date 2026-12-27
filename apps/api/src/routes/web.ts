// Serves the built web app (apps/web/dist) from the same origin as the API: one
// service, one address, no cross-origin setup. Any path that is not a file is
// the single-page app's own route (/e/<token>, a pass link...) and gets
// index.html; any other address is the public site's 404 page. Unknown /api
// paths still answer as API 404s.
import { existsSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { notFound } from '../http/http-error.ts';
import { sendMediaFile, VERSIONED_MP4, VERSIONED_VTT } from '../http/media-file.ts';
import { notFoundPage } from '../site/pages.ts';

export const DEFAULT_WEB_ROOT = fileURLToPath(new URL('../../../web/dist/', import.meta.url));

// The app's own pages. Opened at another address the service answers to (the
// root domain, the host's default address), they move to the app's address, so
// sign-in cookies and same-origin checks always see one origin.
// /packs/<id>/preview is sign-up's "See what visitors will see" (decision 0078).
// /auditor/<token>: a link a site shares with its auditor (decision 0082).
// /i/<token>: an invite link (decision 0088).
// /w/<token>: the safety video on the visitor's own phone, from the gate's code (decision 0089).
// /c/<token>: a contractor's link to upload a new certificate (decision 0099).
const APP_PATHS = /^\/(app|signup|login|auth|e|packs|auditor|i|w|c)(\/|$)/;
// The booking pages (decision 0047), the app's own only while scheduling is on:
// off, they are the public site's 404 like any address it does not have.
const BOOKING_PATHS = /^\/(book|bookings)(\/|$)/;

export async function webRoutes(
  app: FastifyInstance,
  root: string,
  publicUrl: string,
  {
    schedulingEnabled = false,
    demoEnabled = false,
  }: { schedulingEnabled?: boolean; demoEnabled?: boolean } = {},
): Promise<void> {
  const appPath = (path: string) =>
    APP_PATHS.test(path) || (schedulingEnabled && BOOKING_PATHS.test(path));
  const appOrigin = new URL(publicUrl);
  const notFoundHtml = notFoundPage(publicUrl.replace(/\/+$/, ''), demoEnabled, schedulingEnabled);
  await app.register(fastifyStatic, { root, serve: false });

  const isFile = (relative: string) => {
    const full = normalize(join(root, relative));
    if (!full.startsWith(normalize(root + sep))) return false;
    return existsSync(full) && statSync(full).isFile();
  };

  app.get('/*', { config: { access: 'public', file: true } }, async (request, reply) => {
    const path = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/^\/+/, '');
    if (path === 'api' || path.startsWith('api/')) throw notFound();
    if (request.host !== appOrigin.host && appPath(`/${path}`)) {
      return reply.redirect(new URL(request.url, appOrigin).toString(), 308);
    }

    // The video files: a strong ETag and their own range handling, for
    // Safari's If-Range requests (see http/media-file.ts).
    if (path && (VERSIONED_MP4.test(path) || VERSIONED_VTT.test(path)) && isFile(path)) {
      return sendMediaFile(request, reply, normalize(join(root, path)));
    }
    if (path && isFile(path)) {
      // Built assets carry a content hash in their name; font files, the
      // public site's scripts, the video's files and the free tools' files a
      // version (decisions 0028, 0030, 0050, 0053). None ever changes under the same name, so browsers may
      // keep them for a year.
      const immutable =
        path.startsWith('assets/') ||
        /^brand\/fonts\/[^/]+\.woff2$/.test(path) ||
        // Brand artwork with a version in its name (the footer's panorama and QR).
        /^brand\/[^/]+-v\d+\.(webp|svg|png)$/.test(path) ||
        /^site\/[^/]+-v\d+\.js$/.test(path) ||
        /^media\/[^/]+-v\d+\.(mp4|vtt|jpg|webp)$/.test(path) ||
        // The free tools' files and previews (decision 0053).
        /^tools\/[^/]+-v\d+\.(pdf|docx|png)$/.test(path);
      // The guides' screenshots are replaced in place when the product
      // changes, so they keep their names: a day's cache, never a year's.
      const guideImage = /^guides\/[^/]+\.png$/.test(path);
      return reply.sendFile(path, {
        maxAge: immutable ? 31_536_000_000 : guideImage ? 86_400_000 : 0,
        immutable,
      });
    }
    // Not one of the app's own pages: the public site has no such page. A real
    // 404, in the site's layout, so search engines and people both know it.
    if (!appPath(`/${path}`)) {
      return reply
        .code(404)
        .header('cache-control', 'no-cache')
        .type('text/html; charset=utf-8')
        .send(notFoundHtml);
    }
    if (!isFile('index.html')) throw notFound('The web app has not been built');
    // The app shell is never cached, so a deploy reaches every phone at once.
    // Sign-in, sign-up and the visitor pages stay out of search results; they
    // are not blocked in robots.txt, so crawlers can read this (decision 0043).
    return reply
      .header('cache-control', 'no-cache')
      .header('x-robots-tag', 'noindex')
      .sendFile('index.html', { cacheControl: false });
  });
}
